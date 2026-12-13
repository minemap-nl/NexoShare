import { Server as TusServer, type ServerOptions } from '@tus/server';
import { FileStore } from '@tus/file-store';
import jwt from 'jsonwebtoken';
import path from 'path';
import { promises as fs } from 'fs';
import crypto from 'crypto';
import type { IncomingMessage, ServerResponse } from 'http';
import { extractShareToken, verifyShareToken } from './shareTokens';
import { enqueueUploadPostProcess, type PostProcessPool } from './uploadPostProcess';
import { isResolvedPathInsideDir, safeUploadBaseName } from './uploadPathPolicy';

export const TUS_PATH = '/api/uploads/tus';

/** Server-controlled metadata keys. Any client-supplied value for these is discarded. */
const META_SHARE_ID = 'nexoShareId';
const META_RECIPIENT = 'nexoRecipient';
const META_OWNER_ID = 'nexoOwnerId';
const RESERVED_META = [META_SHARE_ID, META_RECIPIENT, META_OWNER_ID];

/** Response header carrying the DB file id once an upload is stored (share-bound uploads only). */
export const TUS_FILE_ID_HEADER = 'X-NexoShare-File-Id';

export type TusDeps = {
    pool: PostProcessPool;
    jwtSecret: string;
    uploadDir: string;
    tusDir: string;
    allowedOrigins: string[];
    /** Maximum allowed upload size in bytes (admin config). */
    getMaxUploadBytes: () => Promise<number>;
    sanitizeFilename: (name: string) => string;
};

type Principal =
    | { kind: 'share'; shareId: string }
    | { kind: 'owner'; userId: string };

type TusReq = Parameters<NonNullable<ServerOptions['onIncomingRequest']>>[0];

const reject = (status_code: number, body: string) => ({ status_code, body: `${body}\n` });

function readCookie(header: string | null, name: string): string | undefined {
    if (!header) return undefined;
    for (const part of header.split(';')) {
        const [k, ...rest] = part.split('=');
        if (k?.trim() === name) {
            try {
                return decodeURIComponent(rest.join('=').trim());
            } catch {
                return undefined;
            }
        }
    }
    return undefined;
}

function getBearer(authorization: string | null): string | undefined {
    const m = /^Bearer\s+(\S+)$/i.exec(authorization?.trim() || '');
    return m?.[1];
}

export function createTusServer(deps: TusDeps): TusServer {
    const { pool, jwtSecret, uploadDir, tusDir } = deps;

    const authenticate = (req: TusReq): Principal | null => {
        const shareToken = verifyShareToken(extractShareToken(req.headers), jwtSecret);
        if (shareToken) {
            // Only upload-scoped tokens may create/continue uploads.
            return shareToken.scope === 'upload' ? { kind: 'share', shareId: shareToken.shareId } : null;
        }
        // Owner uploads: session JWT via Authorization: Bearer or the httpOnly `token` cookie.
        const jwtToken = getBearer(req.headers.get('authorization')) || readCookie(req.headers.get('cookie'), 'token');
        if (jwtToken) {
            try {
                const decoded: any = jwt.verify(jwtToken, jwtSecret);
                if (decoded?.id !== undefined) return { kind: 'owner', userId: String(decoded.id) };
            } catch {
                /* fall through */
            }
        }
        return null;
    };

    const server: TusServer = new TusServer({
        path: TUS_PATH,
        datastore: new FileStore({
            directory: tusDir,
            expirationPeriodInMilliseconds: 24 * 60 * 60 * 1000,
        }),
        respectForwardedHeaders: true,
        allowedCredentials: true,
        allowedOrigins: (origin) => deps.allowedOrigins.includes(origin),
        exposedHeaders: [TUS_FILE_ID_HEADER],
        allowedHeaders: ['X-Share-Token'],
        maxSize: async () => deps.getMaxUploadBytes(),

        // Runs for POST (id = freshly generated), HEAD, PATCH, DELETE: authentication + ownership binding.
        onIncomingRequest: async (req, uploadId) => {
            const principal = authenticate(req);
            if (!principal) throw reject(401, 'Unauthorized');
            if (req.method === 'POST' || req.method === 'OPTIONS') return;

            let metadata: Record<string, string | null> | undefined;
            try {
                metadata = (await server.datastore.getUpload(uploadId)).metadata;
            } catch {
                return; // unknown upload: let tus answer 404
            }
            const bound = principal.kind === 'share'
                ? metadata?.[META_SHARE_ID] === principal.shareId && metadata?.[META_RECIPIENT] === 'true'
                : metadata?.[META_OWNER_ID] === principal.userId;
            if (!bound) throw reject(403, 'Forbidden');
        },

        // Creation: validate and bind the upload to its owner / share. Client cannot spoof binding keys.
        onUploadCreate: async (req, upload) => {
            const principal = authenticate(req);
            if (!principal) throw reject(401, 'Unauthorized');

            const metadata: Record<string, string | null> = { ...(upload.metadata || {}) };
            for (const key of RESERVED_META) delete metadata[key];

            if (typeof upload.size !== 'number' || !Number.isFinite(upload.size) || upload.size < 0) {
                throw reject(400, 'Upload-Length is required');
            }
            if (!metadata.filename || !safeUploadBaseName(deps.sanitizeFilename(metadata.filename))) {
                throw reject(400, 'filename metadata is required');
            }

            if (principal.kind === 'share') {
                const shareRes = await pool.query(
                    `SELECT id, allow_recipient_uploads, expires_at, recipient_max_file_size, recipient_max_total
                     FROM shares WHERE id = $1`,
                    [principal.shareId]
                );
                const share = shareRes.rows[0];
                if (!share || share.allow_recipient_uploads !== true) throw reject(403, 'Forbidden');
                if (share.expires_at && new Date() > new Date(share.expires_at)) throw reject(410, 'Share has expired');

                // Light quota checks (final enforcement happens again at finish/finalize in later phases).
                const maxFile = share.recipient_max_file_size != null ? Number(share.recipient_max_file_size) : null;
                if (maxFile !== null && upload.size > maxFile) throw reject(413, 'File too large');
                if (share.recipient_max_total != null) {
                    const usedRes = await pool.query(
                        `SELECT COALESCE(SUM(size), 0) AS used FROM files WHERE share_id = $1 AND uploaded_by_recipient = TRUE`,
                        [principal.shareId]
                    );
                    if (Number(usedRes.rows[0]?.used || 0) + upload.size > Number(share.recipient_max_total)) {
                        throw reject(413, 'Share upload quota exceeded');
                    }
                }
                metadata[META_SHARE_ID] = principal.shareId;
                metadata[META_RECIPIENT] = 'true';
            } else {
                metadata[META_OWNER_ID] = principal.userId;
                const requestedShare = metadata.shareId;
                delete metadata.shareId;
                if (requestedShare) {
                    const own = await pool.query(`SELECT 1 FROM shares WHERE id = $1 AND user_id = $2`, [requestedShare, Number(principal.userId)]);
                    if (own.rows.length === 0) throw reject(403, 'Forbidden');
                    metadata[META_SHARE_ID] = requestedShare;
                }
                // Owner uploads without shareId stay staged; claim via POST /shares/:id/claim-tus.
            }
            return { metadata };
        },

        // Must be fast: no ClamAV here, only DB insert + enqueue.
        onUploadFinish: async (_req, upload) => {
            const shareId = upload.metadata?.[META_SHARE_ID];
            if (!shareId) {
                // Staged for later claim — keep tus bytes + .json metadata.
                const headers: Record<string, string | number> = { 'X-NexoShare-Tus-Id': upload.id };
                return { status_code: 204, headers };
            }

            const source = path.join(tusDir, upload.id);
            const safeName = safeUploadBaseName(deps.sanitizeFilename(upload.metadata?.filename || ''));
            if (!safeName) throw reject(400, 'Invalid filename');
            const storedName = crypto.randomBytes(8).toString('hex') + path.extname(safeName);
            const shareDir = path.join(uploadDir, shareId);
            const finalPath = path.join(shareDir, storedName);
            if (!isResolvedPathInsideDir(path.resolve(uploadDir), finalPath) || !isResolvedPathInsideDir(tusDir, source)) {
                throw reject(400, 'Invalid storage path');
            }
            const isRecipient = upload.metadata?.[META_RECIPIENT] === 'true';
            const displayName = deps.sanitizeFilename(
                (upload.metadata?.relativePath || upload.metadata?.filename || '').replace(/\\/g, '/')
            ) || safeName;

            // Row first (so orphan cleanup never sees an unknown file), then move the bytes.
            const ins = await pool.query(
                `INSERT INTO files (share_id, filename, original_name, size, mime_type, storage_path, scan_status, scan_updated_at, uploaded_by_recipient)
                 VALUES ($1, $2, $3, $4, $5, $6, 'pending', NOW(), $7) RETURNING id`,
                [
                    shareId,
                    storedName,
                    displayName.slice(0, 255),
                    upload.size ?? 0,
                    (upload.metadata?.filetype || 'application/octet-stream').slice(0, 100),
                    finalPath,
                    isRecipient,
                ]
            );
            const fileId = String(ins.rows[0].id);
            try {
                await fs.mkdir(shareDir, { recursive: true });
                try {
                    await fs.rename(source, finalPath);
                } catch (e: any) {
                    if (e.code !== 'EXDEV') throw e;
                    await fs.copyFile(source, finalPath);
                    await fs.unlink(source);
                }
                await fs.rm(`${source}.json`, { force: true });
            } catch (e) {
                await pool.query(`DELETE FROM files WHERE id = $1`, [fileId]).catch(() => { });
                throw e;
            }

            enqueueUploadPostProcess(fileId);
            const headers: Record<string, string | number> = { [TUS_FILE_ID_HEADER]: fileId };
            return { status_code: 204, headers };
        },
    });

    return server;
}

/** True if the (un-mounted) request URL targets the TUS endpoint. */
export function isTusRequestUrl(url: string | undefined): boolean {
    if (!url) return false;
    const p = url.split('?')[0];
    return p === TUS_PATH || p.startsWith(`${TUS_PATH}/`);
}

/** Plain middleware (not app.use(path, ...)) so req.url keeps the full path tus matches against. */
export function tusMiddleware(server: TusServer) {
    return (req: IncomingMessage, res: ServerResponse, next: (err?: any) => void) => {
        if (!isTusRequestUrl(req.url)) return next();
        server.handle(req, res).catch(next);
    };
}
