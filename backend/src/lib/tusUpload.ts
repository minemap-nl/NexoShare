import { EVENTS, Server as TusServer, type ServerOptions } from '@tus/server';
import { FileStore } from '@tus/file-store';
import jwt from 'jsonwebtoken';
import path from 'path';
import { promises as fs } from 'fs';
import crypto from 'crypto';
import type { IncomingMessage, ServerResponse } from 'http';
import { extractShareToken, verifyShareToken } from './shareTokens';
import { enqueueUploadPostProcess, type PostProcessPool } from './uploadPostProcess';
import { isResolvedPathInsideDir, safeUploadBaseName } from './uploadPathPolicy';
import { splitPathSegments } from './shareFolders';
import { getBlockedFilenameReason, type UploadAudience } from './uploadValidation';

export const TUS_PATH = '/api/uploads/tus';

/** Server-controlled metadata keys. Any client-supplied value for these is discarded. */
const META_SHARE_ID = 'nexoShareId';
const META_RECIPIENT = 'nexoRecipient';
const META_OWNER_ID = 'nexoOwnerId';
const META_UPLOADER_JTI = 'nexoUploaderJti';
const RESERVED_META = [META_SHARE_ID, META_RECIPIENT, META_OWNER_ID, META_UPLOADER_JTI];

/** Response header carrying the DB file id once an upload is stored (share-bound uploads only). */
export const TUS_FILE_ID_HEADER = 'X-NexoShare-File-Id';

export type TusShareFileCommitted = {
    shareId: string;
    fileId: string;
    isRecipient: boolean;
};

export type TusDeps = {
    pool: PostProcessPool;
    jwtSecret: string;
    uploadDir: string;
    tusDir: string;
    allowedOrigins: string[];
    /** Maximum allowed upload size in bytes (admin config). */
    getMaxUploadBytes: () => Promise<number>;
    sanitizeFilename: (name: string) => string;
    /** Extension blocklist for the given audience (guest for reverse uploads, user for owner). */
    getUploadBlocklist: (audience: UploadAudience) => Promise<string[]> | string[];
    /** Optional expiration for incomplete TUS uploads (default 24h; shortened in DEMO_MODE). */
    expirationPeriodMs?: number;
    /** When true (DEMO_MODE), enforce cumulative share total <= getMaxUploadBytes() for owner uploads too. */
    enforceOwnerShareQuota?: boolean;
    /**
     * Fired after a share-bound upload is committed to disk + DB.
     * Used for ZIP debounce, live audit, and recipient-upload notifications.
     */
    onShareFileCommitted?: (info: TusShareFileCommitted) => void | Promise<void>;
};

type Principal =
    | { kind: 'share'; shareId: string; jti: string }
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

async function assertFilenameAllowed(
    deps: TusDeps,
    audience: UploadAudience,
    ...names: Array<string | null | undefined>
): Promise<void> {
    const blocklist = await deps.getUploadBlocklist(audience);
    if (!blocklist.length) return;
    for (const raw of names) {
        if (!raw) continue;
        const reason = getBlockedFilenameReason(raw, blocklist);
        if (reason) throw reject(415, reason);
    }
}

export function createTusServer(deps: TusDeps): TusServer {
    const { pool, jwtSecret, uploadDir, tusDir, onShareFileCommitted } = deps;
    // Track POST-completed uploads (0-byte / creation-with-upload) whose tus source
    // files are removed on EVENTS.POST_FINISH after PostHandler reads store.getUpload.
    const pendingPostFinishCleanup = new Set<string>();

    const authenticate = (req: TusReq): Principal | null => {
        const shareToken = verifyShareToken(extractShareToken(req.headers), jwtSecret);
        if (shareToken) {
            // Only upload-scoped tokens with a jti may create/continue uploads.
            if (shareToken.scope !== 'upload' || !shareToken.jti) return null;
            return { kind: 'share', shareId: shareToken.shareId, jti: shareToken.jti };
        }
        // Owner uploads: session JWT via Authorization: Bearer or the httpOnly `token` cookie.
        const jwtToken = getBearer(req.headers.get('authorization')) || readCookie(req.headers.get('cookie'), 'token');
        if (jwtToken) {
            try {
                const decoded: any = jwt.verify(jwtToken, jwtSecret);
                if (typeof decoded?.id === 'number' && Number.isFinite(decoded.id)) {
                    return { kind: 'owner', userId: String(decoded.id) };
                }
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
            expirationPeriodInMilliseconds: deps.expirationPeriodMs ?? 24 * 60 * 60 * 1000,
        }),
        // Relative Location avoids X-Forwarded-Host / Forwarded poisoning (absolute
        // Location would send tus-js-client — and guest share tokens — to an attacker host).
        relativeLocation: true,
        respectForwardedHeaders: false,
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
            if (pendingPostFinishCleanup.has(uploadId)) throw reject(404, 'Upload not found');

            let metadata: Record<string, string | null> | undefined;
            try {
                metadata = (await server.datastore.getUpload(uploadId)).metadata;
            } catch {
                return; // unknown upload: let tus answer 404
            }
            const bound = principal.kind === 'share'
                ? metadata?.[META_SHARE_ID] === principal.shareId
                    && metadata?.[META_RECIPIENT] === 'true'
                    && metadata?.[META_UPLOADER_JTI] === principal.jti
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
            const createSafeName = safeUploadBaseName(deps.sanitizeFilename(metadata.filename || ''));
            if (!metadata.filename || !createSafeName) {
                throw reject(400, 'filename metadata is required');
            }
            const createRelBase = metadata.relativePath
                ? splitPathSegments(deps.sanitizeFilename(metadata.relativePath.replace(/\\/g, '/'))).base
                : undefined;

            if (createSafeName.length > 255 || (createRelBase && createRelBase.length > 255)) {
                throw reject(400, 'Filename is too long (max 255 characters)');
            }
            if (metadata.relativePath && metadata.relativePath.length > 1024) {
                throw reject(400, 'relativePath is too long');
            }
            if (metadata.relativePath && splitPathSegments(metadata.relativePath.replace(/\\/g, '/')).dirs.length > 20) {
                throw reject(400, 'Folder nesting depth exceeds limit (max 20)');
            }

            if (principal.kind === 'share') {
                await assertFilenameAllowed(
                    deps,
                    'guest',
                    metadata.filename,
                    metadata.relativePath,
                    createSafeName,
                    createRelBase
                );

                const shareRes = await pool.query(
                    `SELECT id, allow_recipient_uploads, expires_at, recipient_max_file_size, recipient_max_total
                     FROM shares WHERE id = $1`,
                    [principal.shareId]
                );
                const share = shareRes.rows[0];
                if (!share || share.allow_recipient_uploads !== true) throw reject(403, 'Forbidden');
                if (share.expires_at && new Date() > new Date(share.expires_at)) throw reject(410, 'Share has expired');

                const maxFile = share.recipient_max_file_size != null ? Number(share.recipient_max_file_size) : null;
                if (maxFile !== null && upload.size > maxFile) throw reject(413, 'File too large');
                if (share.recipient_max_total != null) {
                    const usedRes = await pool.query(
                        `SELECT COALESCE(SUM(size), 0) AS used FROM files
                         WHERE share_id = $1 AND uploaded_by_recipient = TRUE
                           AND COALESCE(scan_status, 'clean') NOT IN ('infected', 'failed')`,
                        [principal.shareId]
                    );
                    if (Number(usedRes.rows[0]?.used || 0) + upload.size > Number(share.recipient_max_total)) {
                        throw reject(413, 'Share upload quota exceeded');
                    }
                }
                metadata[META_SHARE_ID] = principal.shareId;
                metadata[META_RECIPIENT] = 'true';
                metadata[META_UPLOADER_JTI] = principal.jti;
            } else {
                await assertFilenameAllowed(
                    deps,
                    'user',
                    metadata.filename,
                    metadata.relativePath,
                    createSafeName,
                    createRelBase
                );

                metadata[META_OWNER_ID] = principal.userId;
                const requestedShare = metadata.shareId;
                delete metadata.shareId;
                if (!requestedShare) {
                    throw reject(400, 'shareId metadata is required');
                }
                const own = await pool.query(`SELECT 1 FROM shares WHERE id = $1 AND user_id = $2`, [requestedShare, Number(principal.userId)]);
                if (own.rows.length === 0) throw reject(403, 'Forbidden');
                if (deps.enforceOwnerShareQuota) {
                    const maxTotal = await deps.getMaxUploadBytes();
                    const usedRes = await pool.query(
                        `SELECT COALESCE(SUM(size), 0) AS used FROM files
                         WHERE share_id = $1 AND COALESCE(scan_status, 'clean') NOT IN ('infected', 'failed')`,
                        [requestedShare]
                    );
                    if (Number(usedRes.rows[0]?.used || 0) + upload.size > maxTotal) {
                        throw reject(413, 'Share upload quota exceeded');
                    }
                }
                metadata[META_SHARE_ID] = requestedShare;
            }
            return { metadata };
        },

        // Must be fast: no ClamAV here, only DB insert + enqueue.
        onUploadFinish: async (req, upload) => {
            const isPostFinish = req.method === 'POST';
            const source = path.join(tusDir, upload.id);
            const cleanupTusSource = async () => {
                if (isResolvedPathInsideDir(tusDir, source)) {
                    await fs.rm(source, { force: true }).catch(() => { });
                    await fs.rm(`${source}.json`, { force: true }).catch(() => { });
                }
            };
            const rejectAndClean = async (status: number, msg: string): Promise<never> => {
                await cleanupTusSource();
                throw reject(status, msg);
            };

            const shareId = upload.metadata?.[META_SHARE_ID];
            if (!shareId) {
                return rejectAndClean(400, 'shareId metadata is required');
            }

            const isRecipient = upload.metadata?.[META_RECIPIENT] === 'true';
            const uploaderJti = upload.metadata?.[META_UPLOADER_JTI] || null;

            // Re-validate share policy at finish (create-time checks can go stale).
            if (isRecipient) {
                const shareRes = await pool.query(
                    `SELECT id, allow_recipient_uploads, expires_at, recipient_max_file_size, recipient_max_total
                     FROM shares WHERE id = $1`,
                    [shareId]
                );
                const share = shareRes.rows[0];
                if (!share || share.allow_recipient_uploads !== true) return rejectAndClean(403, 'Forbidden');
                if (share.expires_at && new Date() > new Date(share.expires_at)) return rejectAndClean(410, 'Share has expired');

                const maxFile = share.recipient_max_file_size != null ? Number(share.recipient_max_file_size) : null;
                if (maxFile !== null && (upload.size ?? 0) > maxFile) return rejectAndClean(413, 'File too large');
                if (share.recipient_max_total != null) {
                    const usedRes = await pool.query(
                        `SELECT COALESCE(SUM(size), 0) AS used FROM files
                         WHERE share_id = $1 AND uploaded_by_recipient = TRUE
                           AND COALESCE(scan_status, 'clean') NOT IN ('infected', 'failed')`,
                        [shareId]
                    );
                    if (Number(usedRes.rows[0]?.used || 0) + (upload.size ?? 0) > Number(share.recipient_max_total)) {
                        return rejectAndClean(413, 'Share upload quota exceeded');
                    }
                }
            } else {
                const ownerId = upload.metadata?.[META_OWNER_ID];
                const shareRes = await pool.query(
                    `SELECT id, expires_at FROM shares WHERE id = $1 AND user_id = $2`,
                    [shareId, Number(ownerId)]
                );
                const share = shareRes.rows[0];
                if (!share) return rejectAndClean(404, 'Share not found');
                if (share.expires_at && new Date() > new Date(share.expires_at)) return rejectAndClean(410, 'Share has expired');
            }

            const safeName = safeUploadBaseName(deps.sanitizeFilename(upload.metadata?.filename || ''));
            if (!safeName) return rejectAndClean(400, 'Invalid filename');
            const displayName = deps.sanitizeFilename(
                (upload.metadata?.relativePath || upload.metadata?.filename || '').replace(/\\/g, '/')
            ) || safeName;
            const { dirs: rawDirs, base } = splitPathSegments(displayName);
            if (safeName.length > 255 || (base && base.length > 255)) {
                return rejectAndClean(400, 'Filename is too long (max 255 characters)');
            }

            try {
                await assertFilenameAllowed(
                    deps,
                    isRecipient ? 'guest' : 'user',
                    upload.metadata?.filename,
                    upload.metadata?.relativePath,
                    safeName,
                    base || displayName
                );
            } catch (err) {
                await cleanupTusSource();
                throw err;
            }

            const storedName = crypto.randomBytes(8).toString('hex') + path.extname(safeName);
            const shareDir = path.join(uploadDir, shareId);
            const finalPath = path.join(shareDir, storedName);
            if (!isResolvedPathInsideDir(path.resolve(uploadDir), finalPath) || !isResolvedPathInsideDir(tusDir, source)) {
                return rejectAndClean(400, 'Invalid storage path');
            }

            // Ensure share_folders hierarchy exists when a relative folder path was uploaded.
            const dirs = rawDirs.slice(0, 20);
            let folderId: string | null = null;
            let storedOriginalName = displayName.slice(0, 255);
            if (dirs.length > 0 && base) {
                try {
                    let parentId: string | null = null;
                    for (const seg of dirs) {
                        const segName = seg.slice(0, 255);
                        const existing = await pool.query(
                            `SELECT id FROM share_folders
                             WHERE share_id = $1 AND lower(name) = lower($3) AND parent_folder_id IS NOT DISTINCT FROM $2::uuid`,
                            [shareId, parentId, segName]
                        );
                        if (existing.rows.length > 0) {
                            parentId = existing.rows[0].id;
                        } else {
                            try {
                                const created = await pool.query(
                                    `INSERT INTO share_folders (share_id, parent_folder_id, name) VALUES ($1, $2, $3) RETURNING id`,
                                    [shareId, parentId, segName]
                                );
                                parentId = created.rows[0].id;
                            } catch (raceErr: any) {
                                // Parallel chunk finishes creating the same folder concurrently: re-read.
                                if (raceErr?.code === '23505') {
                                    const again = await pool.query(
                                        `SELECT id FROM share_folders
                                         WHERE share_id = $1 AND lower(name) = lower($3) AND parent_folder_id IS NOT DISTINCT FROM $2::uuid`,
                                        [shareId, parentId, segName]
                                    );
                                    if (again.rows.length > 0) {
                                        parentId = again.rows[0].id;
                                        continue;
                                    }
                                }
                                throw raceErr;
                            }
                        }
                    }
                    if (parentId) {
                        folderId = parentId;
                        storedOriginalName = base.slice(0, 255);
                    }
                } catch {
                    // Fallback: keep full virtual path in original_name so folders are still preserved.
                    folderId = null;
                    storedOriginalName = displayName.slice(0, 255);
                }
            }

            // Re-validate the final persisted original_name after any folder fallback / length cap
            // so truncation can never expose a blocked extension.
            try {
                await assertFilenameAllowed(
                    deps,
                    isRecipient ? 'guest' : 'user',
                    storedOriginalName
                );
            } catch (err) {
                await cleanupTusSource();
                throw err;
            }

            // Row first (so orphan cleanup never sees an unknown file), then move the bytes.
            const ins = await pool.query(
                folderId
                    ? `INSERT INTO files (share_id, filename, original_name, size, mime_type, storage_path, scan_status, scan_updated_at, uploaded_by_recipient, folder_id, upload_token_jti)
                       VALUES ($1, $2, $3, $4, $5, $6, 'pending', NOW(), $7, $8, $9) RETURNING id`
                    : `INSERT INTO files (share_id, filename, original_name, size, mime_type, storage_path, scan_status, scan_updated_at, uploaded_by_recipient, upload_token_jti)
                       VALUES ($1, $2, $3, $4, $5, $6, 'pending', NOW(), $7, $8) RETURNING id`,
                folderId
                    ? [
                          shareId,
                          storedName,
                          storedOriginalName,
                          upload.size ?? 0,
                          (upload.metadata?.filetype || 'application/octet-stream').slice(0, 100),
                          finalPath,
                          isRecipient,
                          folderId,
                          isRecipient ? uploaderJti : null,
                      ]
                    : [
                          shareId,
                          storedName,
                          storedOriginalName,
                          upload.size ?? 0,
                          (upload.metadata?.filetype || 'application/octet-stream').slice(0, 100),
                          finalPath,
                          isRecipient,
                          isRecipient ? uploaderJti : null,
                      ]
            );
            const fileId = String(ins.rows[0].id);
            try {
                await fs.mkdir(shareDir, { recursive: true });
                if (isPostFinish) {
                    // PostHandler reads the TUS store entry immediately after onUploadFinish to
                    // check Upload-Expires; copy here and remove source + .json on POST_FINISH.
                    await fs.copyFile(source, finalPath);
                    pendingPostFinishCleanup.add(upload.id);
                } else {
                    try {
                        await fs.rename(source, finalPath);
                    } catch (e: any) {
                        if (e.code !== 'EXDEV') throw e;
                        await fs.copyFile(source, finalPath);
                        await fs.unlink(source);
                    }
                    await fs.rm(`${source}.json`, { force: true });
                }
            } catch (e) {
                pendingPostFinishCleanup.delete(upload.id);
                await pool.query(`DELETE FROM files WHERE id = $1`, [fileId]).catch(() => { });
                await fs.unlink(finalPath).catch(() => { });
                throw e;
            }

            // Post-insert quota enforcement closes the create-time TOCTOU race.
            if (isRecipient) {
                const shareRes = await pool.query(
                    `SELECT recipient_max_total FROM shares WHERE id = $1`,
                    [shareId]
                );
                const maxTotal = shareRes.rows[0]?.recipient_max_total;
                if (maxTotal != null) {
                    const usedRes = await pool.query(
                        `SELECT COALESCE(SUM(size), 0) AS used FROM files
                         WHERE share_id = $1 AND uploaded_by_recipient = TRUE
                           AND COALESCE(scan_status, 'clean') NOT IN ('infected', 'failed')`,
                        [shareId]
                    );
                    if (Number(usedRes.rows[0]?.used || 0) > Number(maxTotal)) {
                        pendingPostFinishCleanup.delete(upload.id);
                        await pool.query(`DELETE FROM files WHERE id = $1`, [fileId]).catch(() => { });
                        await fs.unlink(finalPath).catch(() => { });
                        await cleanupTusSource();
                        throw reject(413, 'Share upload quota exceeded');
                    }
                }
            } else if (deps.enforceOwnerShareQuota) {
                const maxTotal = await deps.getMaxUploadBytes();
                const usedRes = await pool.query(
                    `SELECT COALESCE(SUM(size), 0) AS used FROM files
                     WHERE share_id = $1 AND COALESCE(scan_status, 'clean') NOT IN ('infected', 'failed')`,
                    [shareId]
                );
                if (Number(usedRes.rows[0]?.used || 0) > maxTotal) {
                    pendingPostFinishCleanup.delete(upload.id);
                    await pool.query(`DELETE FROM files WHERE id = $1`, [fileId]).catch(() => { });
                    await fs.unlink(finalPath).catch(() => { });
                    await cleanupTusSource();
                    throw reject(413, 'Share upload quota exceeded');
                }
            }

            enqueueUploadPostProcess(fileId);
            if (onShareFileCommitted) {
                void Promise.resolve(
                    onShareFileCommitted({ shareId, fileId, isRecipient })
                ).catch((e) => console.error('onShareFileCommitted failed:', e));
            }
            const headers: Record<string, string | number> = { [TUS_FILE_ID_HEADER]: fileId };
            // Omit status_code so POST (0-byte / creation-with-upload) keeps 201 + Location
            // and PATCH keeps 204.
            return { headers };
        },
    });

    server.on(EVENTS.POST_FINISH, (_req, _res, upload) => {
        const id = upload?.id;
        if (!id || !pendingPostFinishCleanup.has(id)) return;
        const source = path.join(tusDir, id);
        if (!isResolvedPathInsideDir(tusDir, source)) {
            pendingPostFinishCleanup.delete(id);
            return;
        }
        void Promise.all([
            fs.rm(source, { force: true }).catch(() => { }),
            fs.rm(`${source}.json`, { force: true }).catch(() => { }),
        ]).finally(() => {
            pendingPostFinishCleanup.delete(id);
        });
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
