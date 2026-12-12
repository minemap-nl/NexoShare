import { describe, expect, it, vi, afterEach } from 'vitest';
import { fetchPreviewBytes } from './fetchPreviewBytes';
import { PreviewCapError, PreviewFetchError } from './types';

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('fetchPreviewBytes', () => {
    it('rejects Blob over cap before reading', async () => {
        const blob = new Blob([new Uint8Array(100)]);
        await expect(
            fetchPreviewBytes({ source: blob, maxBytes: 50 })
        ).rejects.toBeInstanceOf(PreviewCapError);
    });

    it('rejects when knownSizeBytes exceeds cap without fetching', async () => {
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
        await expect(
            fetchPreviewBytes({
                source: '/api/shares/x/files/1',
                maxBytes: 100,
                knownSizeBytes: 101,
            })
        ).rejects.toBeInstanceOf(PreviewCapError);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('enforces 20 MB word known-size cap before fetch', async () => {
        const { PREVIEW_MAX_BYTES } = await import('./caps');
        expect(PREVIEW_MAX_BYTES.word).toBe(20 * 1024 * 1024);
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
        await expect(
            fetchPreviewBytes({
                source: '/api/shares/x/files/1',
                maxBytes: PREVIEW_MAX_BYTES.word,
                knownSizeBytes: PREVIEW_MAX_BYTES.word + 1,
            })
        ).rejects.toBeInstanceOf(PreviewCapError);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('HEAD-rejects oversized remote before GET', async () => {
        const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
            if (init?.method === 'HEAD') {
                return new Response(null, {
                    status: 200,
                    headers: { 'content-length': '9999' },
                });
            }
            throw new Error('GET should not run');
        });
        vi.stubGlobal('fetch', fetchMock);
        await expect(
            fetchPreviewBytes({ source: '/api/file', maxBytes: 100 })
        ).rejects.toBeInstanceOf(PreviewCapError);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('loads small remote body', async () => {
        const payload = new Uint8Array([1, 2, 3, 4]);
        vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
            if (init?.method === 'HEAD') {
                return new Response(null, {
                    status: 200,
                    headers: { 'content-length': '4' },
                });
            }
            return new Response(payload, {
                status: 200,
                headers: { 'content-length': '4' },
            });
        });
        const buf = await fetchPreviewBytes({ source: '/api/file', maxBytes: 100 });
        expect(new Uint8Array(buf)).toEqual(payload);
    });

    it('maps 403 to PreviewFetchError', async () => {
        vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
            if (init?.method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-length': '1' } });
            return new Response('nope', { status: 403 });
        });
        await expect(fetchPreviewBytes({ source: '/api/file', maxBytes: 100 })).rejects.toBeInstanceOf(
            PreviewFetchError
        );
    });
});
