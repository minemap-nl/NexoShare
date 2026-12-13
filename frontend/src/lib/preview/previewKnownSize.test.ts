import { describe, expect, it } from 'vitest';
import { resolvePreviewItemSize, resolvePreviewKnownSize } from './previewKnownSize';

describe('resolvePreviewKnownSize', () => {
    it('prefers items[index].sizeBytes (list/gallery)', () => {
        expect(
            resolvePreviewKnownSize('https://app/file', {
                items: [
                    { file: 'a', name: 'a.xlsx', sizeBytes: 100 },
                    { file: 'b', name: 'b.xlsx', sizeBytes: 25 * 1024 * 1024 },
                ],
                index: 1,
                sizeBytes: 1,
            })
        ).toBe(25 * 1024 * 1024);
    });

    it('falls back to options.sizeBytes when items lack size', () => {
        expect(
            resolvePreviewKnownSize('https://app/file', {
                items: [{ file: 'a', name: 'a.xlsx' }],
                index: 0,
                sizeBytes: 12_345,
            })
        ).toBe(12_345);
    });

    it('falls back to Blob.size (UIContext local file)', () => {
        const blob = new Blob([new Uint8Array(99)]);
        expect(resolvePreviewKnownSize(blob, {})).toBe(99);
    });

    it('returns undefined when unknown (must HEAD/stream)', () => {
        expect(resolvePreviewKnownSize('https://app/file')).toBeUndefined();
    });
});

describe('resolvePreviewItemSize', () => {
    it('uses sizeBytes then Blob.size', () => {
        expect(resolvePreviewItemSize({ file: 'x', name: 'x', sizeBytes: 7 })).toBe(7);
        const blob = new Blob([new Uint8Array(3)]);
        expect(resolvePreviewItemSize({ file: blob, name: 'y' })).toBe(3);
    });
});
