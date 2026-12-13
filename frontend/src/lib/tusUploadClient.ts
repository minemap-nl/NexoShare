import { Upload } from 'tus-js-client';
import { API_URL } from '../api/constants';

const TUS_PATH = `${API_URL}/uploads/tus`;

/**
 * Absolute TUS endpoint for the browser.
 * Server uses relativeLocation; tus-js-client does `new URL(location, endpoint)` and requires a
 * scheme-bearing base (relative `/api/...` throws Invalid base URL).
 */
export function resolveTusEndpoint(
    apiPath: string = TUS_PATH,
    origin: string = typeof window !== 'undefined' ? window.location.origin : ''
): string {
    if (/^https?:\/\//i.test(apiPath)) return apiPath;
    if (origin) return `${origin.replace(/\/$/, '')}${apiPath.startsWith('/') ? '' : '/'}${apiPath}`;
    return apiPath;
}

/** Keep each PATCH under typical reverse-proxy body limits (Cloudflare/Nginx ~100MB). */
export function resolveTusChunkSize(configChunkBytes: number): number {
    const fallback = 20 * 1024 * 1024;
    const raw = Number.isFinite(configChunkBytes) && configChunkBytes > 0 ? configChunkBytes : fallback;
    return Math.min(Math.max(raw, 1024 * 1024), 50 * 1024 * 1024);
}

export type TusUploadAuth = {
    /** Session JWT or scoped share upload token (`nst1.…`). */
    bearer?: string;
    /** Preferred for guest/embed uploads (also accepted as Bearer when nst1-prefixed). */
    shareToken?: string;
};

export type TusUploadFileParams = {
    file: File;
    shareId: string;
    /** Virtual path within the share (Folder/file.txt). */
    relativePath: string;
    chunkSize: number;
    signal?: AbortSignal;
    onProgress?: (bytesSent: number, bytesTotal: number) => void;
    auth?: TusUploadAuth;
};

/**
 * Upload one file into an existing share via TUS.
 * - Owner: omit `auth` (httpOnly `token` cookie) or pass session Bearer.
 * - Guest: pass `auth.shareToken` / `auth.bearer` from `/public/shares/:id/upload-token`.
 * Returns the DB file id from X-NexoShare-File-Id when the server commits the file.
 */
export function uploadFileViaTus(params: TusUploadFileParams): Promise<{ fileId: string | null; tusId: string }> {
    const { file, shareId, relativePath, chunkSize, signal, onProgress, auth } = params;

    return new Promise((resolve, reject) => {
        let settled = false;
        let fileId: string | null = null;
        let tusId = '';

        let onAbort: (() => void) | null = null;
        const cleanup = () => {
            if (signal && onAbort) {
                signal.removeEventListener('abort', onAbort);
                onAbort = null;
            }
        };

        const finish = (result: { fileId: string | null; tusId: string }) => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(result);
        };
        const fail = (err: unknown) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(err);
        };

        const headers: Record<string, string> = {};
        if (auth?.shareToken) headers['X-Share-Token'] = auth.shareToken;
        if (auth?.bearer) headers.Authorization = `Bearer ${auth.bearer}`;

        // Guest share tokens bind TUS sessions to a one-shot jti. Fingerprint resume across
        // a freshly minted token would 403 — only resume for stable owner sessions.
        const canResumeAcrossReloads = !auth?.shareToken;
        const normalizedRelPath = relativePath.replace(/\\/g, '/');

        const upload = new Upload(file, {
            endpoint: resolveTusEndpoint(),
            chunkSize,
            retryDelays: [0, 1000, 3000, 5000, 10000],
            headers,
            metadata: {
                filename: file.name,
                filetype: file.type || 'application/octet-stream',
                shareId,
                relativePath: normalizedRelPath,
            },
            fingerprint: async (f, opts) => {
                const fObj = f as File;
                return [
                    'tus-br',
                    shareId,
                    normalizedRelPath,
                    fObj.name,
                    fObj.type,
                    fObj.size,
                    fObj.lastModified,
                    opts.endpoint,
                ].join('-');
            },
            storeFingerprintForResuming: canResumeAcrossReloads,
            removeFingerprintOnSuccess: true,
            onError: (err) => fail(err),
            onProgress: (sent, total) => onProgress?.(sent, total),
            onAfterResponse: (_req, res) => {
                const id = res.getHeader('X-NexoShare-File-Id');
                if (id) fileId = id;
            },
            onSuccess: () => {
                finish({
                    fileId,
                    tusId: tusId || upload.url?.split('/').pop() || '',
                });
            },
        });

        if (signal) {
            onAbort = () => {
                void upload.abort(true).catch(() => { /* noop */ });
                fail(new DOMException('Upload cancelled', 'AbortError'));
            };
            if (signal.aborted) {
                onAbort();
                return;
            }
            signal.addEventListener('abort', onAbort, { once: true });
        }

        const startFresh = () => {
            upload.start();
            tusId = upload.url?.split('/').pop() || '';
        };

        if (!canResumeAcrossReloads) {
            startFresh();
            return;
        }

        upload.findPreviousUploads().then((previous) => {
            if (settled || signal?.aborted) return;
            if (previous.length > 0) upload.resumeFromPreviousUpload(previous[0]);
            startFresh();
        }).catch(fail);
    });
}
