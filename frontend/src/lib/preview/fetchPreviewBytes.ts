import { PreviewCapError, PreviewFetchError } from './types';

export type FetchPreviewBytesOptions = {
    source: File | Blob | string;
    maxBytes: number;
    /** Known size from share listing — preferred over HEAD. */
    knownSizeBytes?: number;
    signal?: AbortSignal;
    credentials?: RequestCredentials;
    onProgress?: (loaded: number, total: number | undefined) => void;
};

function assertWithinCap(size: number, maxBytes: number): void {
    if (size > maxBytes) {
        throw new PreviewCapError(
            `File is too large for preview (max ${Math.round(maxBytes / (1024 * 1024))} MB).`,
            maxBytes,
            size
        );
    }
}

async function headContentLength(url: string, signal?: AbortSignal, credentials?: RequestCredentials): Promise<number | null> {
    try {
        const res = await fetch(url, { method: 'HEAD', credentials: credentials ?? 'include', signal, cache: 'no-store' });
        if (!res.ok) return null;
        const raw = res.headers.get('content-length');
        if (!raw) return null;
        const n = Number(raw);
        return Number.isFinite(n) && n >= 0 ? n : null;
    } catch {
        return null;
    }
}

async function readBodyWithCap(
    res: Response,
    maxBytes: number,
    onProgress?: (loaded: number, total: number | undefined) => void
): Promise<ArrayBuffer> {
    const cl = res.headers.get('content-length');
    const total = cl && Number.isFinite(Number(cl)) ? Number(cl) : undefined;
    if (total !== undefined) assertWithinCap(total, maxBytes);

    if (!res.body) {
        const buf = await res.arrayBuffer();
        assertWithinCap(buf.byteLength, maxBytes);
        onProgress?.(buf.byteLength, total ?? buf.byteLength);
        return buf;
    }

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        loaded += value.byteLength;
        if (loaded > maxBytes) {
            try {
                await reader.cancel();
            } catch {
                /* ignore */
            }
            throw new PreviewCapError(
                `File is too large for preview (max ${Math.round(maxBytes / (1024 * 1024))} MB).`,
                maxBytes,
                loaded
            );
        }
        chunks.push(value);
        onProgress?.(loaded, total);
    }

    const out = new Uint8Array(loaded);
    let offset = 0;
    for (const c of chunks) {
        out.set(c, offset);
        offset += c.byteLength;
    }
    return out.buffer;
}

/**
 * Load preview bytes only after size is known to be within the per-type cap.
 * Prefer `knownSizeBytes` (from gallery/API listing) so oversized remotes are never downloaded.
 */
export async function fetchPreviewBytes(opts: FetchPreviewBytesOptions): Promise<ArrayBuffer> {
    const { source, maxBytes, knownSizeBytes, signal, onProgress } = opts;
    const credentials = opts.credentials ?? 'include';

    if (typeof knownSizeBytes === 'number' && Number.isFinite(knownSizeBytes)) {
        assertWithinCap(knownSizeBytes, maxBytes);
    }

    if (typeof source !== 'string') {
        assertWithinCap(source.size, maxBytes);
        if (source.size === 0) {
            onProgress?.(0, 0);
            return new ArrayBuffer(0);
        }
        // Prefer streaming when available so huge Blobs abort mid-read.
        if (typeof source.stream === 'function') {
            const res = new Response(source.stream());
            return readBodyWithCap(res, maxBytes, onProgress);
        }
        const buf = await source.arrayBuffer();
        assertWithinCap(buf.byteLength, maxBytes);
        onProgress?.(buf.byteLength, buf.byteLength);
        return buf;
    }

    if (knownSizeBytes === undefined) {
        const headLen = await headContentLength(source, signal, credentials);
        if (headLen !== null) assertWithinCap(headLen, maxBytes);
    }

    const res = await fetch(source, {
        method: 'GET',
        credentials,
        signal,
        cache: 'no-store',
    });
    if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
            throw new PreviewFetchError("Access denied: you don't have permission to view this file.", res.status);
        }
        throw new PreviewFetchError(`Failed to load file (${res.status}).`, res.status);
    }
    return readBodyWithCap(res, maxBytes, onProgress);
}
