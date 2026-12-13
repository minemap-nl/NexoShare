import { Upload } from 'tus-js-client';
import { API_URL } from '../api/constants';

const TUS_ENDPOINT = `${API_URL}/uploads/tus`;

/** Keep each PATCH under typical reverse-proxy body limits (Cloudflare/Nginx ~100MB). */
export function resolveTusChunkSize(configChunkBytes: number): number {
    const fallback = 20 * 1024 * 1024;
    const raw = Number.isFinite(configChunkBytes) && configChunkBytes > 0 ? configChunkBytes : fallback;
    return Math.min(Math.max(raw, 1024 * 1024), 50 * 1024 * 1024);
}

export type TusUploadFileParams = {
    file: File;
    shareId: string;
    /** Virtual path within the share (Folder/file.txt). */
    relativePath: string;
    chunkSize: number;
    signal?: AbortSignal;
    onProgress?: (bytesSent: number, bytesTotal: number) => void;
};

/**
 * Upload one file into an existing draft share via TUS (owner JWT cookie).
 * Returns the DB file id from X-NexoShare-File-Id when the server commits the file.
 */
export function uploadFileViaTus(params: TusUploadFileParams): Promise<{ fileId: string | null; tusId: string }> {
    const { file, shareId, relativePath, chunkSize, signal, onProgress } = params;

    return new Promise((resolve, reject) => {
        let settled = false;
        let fileId: string | null = null;
        let tusId = '';

        const finish = (result: { fileId: string | null; tusId: string }) => {
            if (settled) return;
            settled = true;
            resolve(result);
        };
        const fail = (err: unknown) => {
            if (settled) return;
            settled = true;
            reject(err);
        };

        const upload = new Upload(file, {
            endpoint: TUS_ENDPOINT,
            chunkSize,
            retryDelays: [0, 1000, 3000, 5000, 10000],
            metadata: {
                filename: file.name,
                filetype: file.type || 'application/octet-stream',
                shareId,
                relativePath: relativePath.replace(/\\/g, '/'),
            },
            storeFingerprintForResuming: true,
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
            const onAbort = () => {
                void upload.abort(true).catch(() => { /* noop */ });
                fail(new DOMException('Upload cancelled', 'AbortError'));
            };
            if (signal.aborted) {
                onAbort();
                return;
            }
            signal.addEventListener('abort', onAbort, { once: true });
        }

        upload.findPreviousUploads().then((previous) => {
            if (previous.length > 0) upload.resumeFromPreviousUpload(previous[0]);
            upload.start();
            tusId = upload.url?.split('/').pop() || '';
        }).catch(fail);
    });
}
