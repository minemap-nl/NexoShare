import type { JSZipObject } from 'jszip';

export class ZipInflateLimitError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ZipInflateLimitError';
    }
}

type StreamHelper = {
    on: (event: string, cb: (...args: any[]) => void) => StreamHelper;
    pause: () => StreamHelper;
    resume: () => StreamHelper;
};

type JSZipObjectWithStream = JSZipObject & {
    internalStream?: (type: 'uint8array') => StreamHelper;
};

/**
 * Stream-decompresses a JSZip entry with a hard uncompressed byte cap.
 * Protects against spoofed ZIP headers / zip bombs before allocating a huge Blob or string.
 */
export async function readZipEntryBytesBounded(
    entry: JSZipObject,
    maxBytes: number
): Promise<Uint8Array> {
    const streamable = entry as JSZipObjectWithStream;
    if (typeof streamable.internalStream !== 'function') {
        const bytes = await entry.async('uint8array');
        if (bytes.byteLength > maxBytes) {
            throw new ZipInflateLimitError(`File exceeds safe uncompressed size limit (${maxBytes} bytes)`);
        }
        return bytes;
    }

    return new Promise((resolve, reject) => {
        const chunks: Uint8Array[] = [];
        let total = 0;
        let settled = false;

        const stream = streamable.internalStream!('uint8array');

        const fail = (err: Error) => {
            if (settled) return;
            settled = true;
            try {
                stream.pause();
            } catch {
                /* ignore */
            }
            reject(err);
        };

        stream.on('data', (chunk: Uint8Array) => {
            if (settled) return;
            total += chunk.byteLength;
            if (total > maxBytes) {
                fail(new ZipInflateLimitError(`File exceeds safe uncompressed size limit (${maxBytes} bytes)`));
                return;
            }
            chunks.push(chunk);
        });

        stream.on('error', (err: unknown) => {
            fail(err instanceof Error ? err : new Error(String(err)));
        });

        stream.on('end', () => {
            if (settled) return;
            settled = true;
            const out = new Uint8Array(total);
            let offset = 0;
            for (const c of chunks) {
                out.set(c, offset);
                offset += c.byteLength;
            }
            resolve(out);
        });

        stream.resume();
    });
}

export async function readZipEntryStringBounded(
    entry: JSZipObject,
    maxBytes: number
): Promise<string> {
    const bytes = await readZipEntryBytesBounded(entry, maxBytes);
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}
