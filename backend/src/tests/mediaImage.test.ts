import { describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile, stat } from 'fs/promises';
import os from 'os';
import path from 'path';
import { stripExifIfNeeded, isStrippableMime } from '../lib/exifStrip';
import {
    THUMBNAIL_LARGE_MAX_EDGE,
    THUMBNAIL_MAX_EDGE,
    generateThumbnail,
    generateThumbnailWithMeta,
    getAllThumbnailPaths,
    getThumbnailPath,
    isThumbnailableFile,
    isThumbnailableMime,
    parseThumbnailSize,
} from '../lib/thumbnails';

let sharp: any = null;
try {
    sharp = require('sharp');
    sharp.cache(false);
} catch {
    sharp = null;
}
const sharpTest = sharp ? test : test.skip;

describe('image helpers (pure)', () => {
    test('mime gates', () => {
        expect(isStrippableMime('image/jpeg')).toBe(true);
        expect(isStrippableMime('image/gif')).toBe(false);
        expect(isStrippableMime('image/svg+xml')).toBe(false);
        expect(isThumbnailableMime('image/gif')).toBe(true);
        expect(isThumbnailableMime('image/svg+xml')).toBe(false);
        expect(isThumbnailableMime('application/pdf')).toBe(false);
    });
    test('isThumbnailableFile falls back to raster extensions when MIME is generic/missing and blocks SVG', () => {
        expect(isThumbnailableFile('image/jpeg', 'x.bin')).toBe(true);
        expect(isThumbnailableFile('application/octet-stream', 'photo.JPG')).toBe(true);
        expect(isThumbnailableFile('', 'photo.webp')).toBe(true);
        expect(isThumbnailableFile(null, 'photo.png')).toBe(true);
        expect(isThumbnailableFile('image/svg+xml', 'evil.jpg')).toBe(false);
        expect(isThumbnailableFile('application/octet-stream', 'vector.svg')).toBe(false);
        expect(isThumbnailableFile('application/pdf', 'doc.pdf')).toBe(false);
    });
    test('thumbnail path is under share/thumbs and sanitised for both md and lg tiers', () => {
        const p = getThumbnailPath('/up', 'abc', '12');
        expect(p.replace(/\\/g, '/')).toBe('/up/abc/thumbs/12.webp');
        expect(getThumbnailPath('/up', 'abc', '12', 'lg').replace(/\\/g, '/')).toBe('/up/abc/thumbs/12.lg.webp');
        expect(getThumbnailPath('/up', 'abc', '../../x').replace(/\\/g, '/')).toBe('/up/abc/thumbs/x.webp');
        expect(getAllThumbnailPaths('/up', 'abc', '12').map((x) => x.replace(/\\/g, '/'))).toEqual([
            '/up/abc/thumbs/12.webp',
            '/up/abc/thumbs/12.lg.webp',
        ]);
        expect(parseThumbnailSize('lg')).toBe('lg');
        expect(parseThumbnailSize('md')).toBe('md');
        expect(parseThumbnailSize('../../../etc')).toBe('md');
    });
});

describe('sharp pipeline', () => {
    sharpTest('strips EXIF but keeps pixels, and builds a high-quality bounded WebP thumbnail with dimensions', async () => {
        const dir = await mkdtemp(path.join(os.tmpdir(), 'nexo-img-'));
        try {
            const src = path.join(dir, 'in.jpg');
            const buf = await sharp({ create: { width: 1200, height: 900, channels: 3, background: { r: 200, g: 30, b: 30 } } })
                .jpeg()
                .withExif({ IFD0: { Copyright: 'secret-owner' } })
                .toBuffer();
            await writeFile(src, buf);
            expect((await sharp(src).metadata()).exif).toBeDefined();

            const res = await stripExifIfNeeded(src, 'image/jpeg');
            expect(res.processed).toBe(true);
            expect(res.width).toBe(1200);
            expect((await sharp(src).metadata()).exif).toBeUndefined();
            expect((await readFile(src)).includes(Buffer.from('secret-owner'))).toBe(false);

            const thumb = getThumbnailPath(dir, 'share1', '7');
            const built = await generateThumbnailWithMeta(src, thumb);
            expect(built.ok).toBe(true);
            if (built.ok) {
                expect(built.width).toBe(THUMBNAIL_MAX_EDGE);
                expect(built.height).toBe(Math.round((900 / 1200) * THUMBNAIL_MAX_EDGE));
            }
            const tm = await sharp(thumb).metadata();
            expect(tm.format).toBe('webp');
            expect(tm.width).toBe(THUMBNAIL_MAX_EDGE);
            expect((await stat(thumb)).size).toBeGreaterThan(0);

            // High-res 'lg' tier for larger gallery tiles (does not upscale beyond original 1200px).
            const bigSrc = path.join(dir, 'big.jpg');
            await writeFile(
                bigSrc,
                await sharp({ create: { width: 2000, height: 1200, channels: 3, background: { r: 20, g: 120, b: 180 } } })
                    .jpeg()
                    .toBuffer()
            );
            const lgThumb = getThumbnailPath(dir, 'share1', '7', 'lg');
            const lgBuilt = await generateThumbnailWithMeta(bigSrc, lgThumb, 'lg');
            expect(lgBuilt.ok).toBe(true);
            if (lgBuilt.ok) {
                expect(lgBuilt.width).toBe(THUMBNAIL_LARGE_MAX_EDGE);
            }
            const lgtm = await sharp(lgThumb).metadata();
            expect(lgtm.format).toBe('webp');
            expect(lgtm.width).toBe(THUMBNAIL_LARGE_MAX_EDGE);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    sharpTest('caps tall portrait images on height too and deduplicates concurrent generation', async () => {
        const dir = await mkdtemp(path.join(os.tmpdir(), 'nexo-img-tall-'));
        try {
            const src = path.join(dir, 'tall.png');
            const buf = await sharp({ create: { width: 600, height: 2400, channels: 3, background: { r: 20, g: 140, b: 130 } } })
                .png()
                .toBuffer();
            await writeFile(src, buf);

            const thumb = getThumbnailPath(dir, 'share1', '8');
            const [r1, r2] = await Promise.all([
                generateThumbnailWithMeta(src, thumb),
                generateThumbnailWithMeta(src, thumb),
            ]);
            expect(r1.ok).toBe(true);
            expect(r2.ok).toBe(true);
            if (r1.ok) {
                expect(r1.height).toBe(THUMBNAIL_MAX_EDGE);
                expect(r1.width).toBeLessThanOrEqual(THUMBNAIL_MAX_EDGE);
            }
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    sharpTest('unsupported / corrupt input does not throw', async () => {
        const dir = await mkdtemp(path.join(os.tmpdir(), 'nexo-img-'));
        try {
            const bad = path.join(dir, 'bad.jpg');
            await writeFile(bad, Buffer.from('not an image'));
            expect((await stripExifIfNeeded(bad, 'image/jpeg')).processed).toBe(false);
            expect(await generateThumbnail(bad, path.join(dir, 't', 'x.webp'))).toBe(false);
            expect((await stripExifIfNeeded(bad, 'application/pdf')).processed).toBe(false);
            expect((await readFile(bad)).toString()).toBe('not an image');
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});
