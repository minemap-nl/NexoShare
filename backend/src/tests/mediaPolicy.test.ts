import { describe, expect, test } from 'bun:test';
import {
    computeAutoViewMode,
    getInlineContentType,
    isInlineSafeMime,
    isRangeStreamableMime,
    resolveEffectiveViewMode,
} from '../lib/mediaPolicy';

const mk = (...mimes: string[]) => mimes.map((mime_type) => ({ mime_type }));

describe('computeAutoViewMode', () => {
    test('empty share is a list', () => {
        expect(computeAutoViewMode([])).toBe('list');
    });
    test('>80% media → gallery', () => {
        expect(computeAutoViewMode(mk('image/png', 'image/jpeg', 'video/mp4', 'image/webp', 'image/gif', 'application/pdf'))).toBe('gallery'); // 5/6 = 83%
    });
    test('exactly 80% stays list, above becomes gallery', () => {
        expect(computeAutoViewMode(mk('image/png', 'image/png', 'image/png', 'image/png', 'text/plain'))).toBe('list');
        expect(
            computeAutoViewMode(mk(...Array(9).fill('image/png'), 'text/plain'))
        ).toBe('gallery');
    });
    test('missing mime counts as non-media', () => {
        expect(computeAutoViewMode([{ mime_type: null }, { mime_type: undefined }])).toBe('list');
    });
    test('resolveEffectiveViewMode honours explicit modes', () => {
        const docs = mk('application/pdf');
        const imgs = mk('image/png');
        expect(resolveEffectiveViewMode('gallery', docs)).toBe('gallery');
        expect(resolveEffectiveViewMode('list', imgs)).toBe('list');
        expect(resolveEffectiveViewMode('auto', imgs)).toBe('gallery');
        expect(resolveEffectiveViewMode(undefined, docs)).toBe('list');
    });
});

describe('inline allowlist', () => {
    test('allowlisted types', () => {
        for (const m of ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf', 'video/mp4', 'video/webm', 'audio/mpeg', 'audio/ogg']) {
            expect(isInlineSafeMime(m)).toBe(true);
        }
    });
    test('SVG / HTML / XML never inline', () => {
        for (const m of ['image/svg+xml', 'text/html', 'application/xhtml+xml', 'application/xml', 'text/xml', 'application/atom+xml', 'image/bmp', 'video/x-matroska']) {
            expect(isInlineSafeMime(m)).toBe(false);
        }
    });
    test('extension mapping', () => {
        expect(getInlineContentType('a.JPG')).toBe('image/jpeg');
        expect(getInlineContentType('movie.mp4')).toBe('video/mp4');
        expect(getInlineContentType('song.mp3')).toBe('audio/mpeg');
        expect(getInlineContentType('x.svg')).toBeNull();
        expect(getInlineContentType('x.html')).toBeNull();
        expect(getInlineContentType('x.xml')).toBeNull();
        expect(getInlineContentType('x.mov')).toBeNull();
        expect(getInlineContentType('noext')).toBeNull();
    });
    test('range streaming only for media', () => {
        expect(isRangeStreamableMime('video/mp4')).toBe(true);
        expect(isRangeStreamableMime('audio/mpeg')).toBe(true);
        expect(isRangeStreamableMime('application/pdf')).toBe(false);
        expect(isRangeStreamableMime(null)).toBe(false);
    });
});
