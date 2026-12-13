import { describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile, stat } from 'fs/promises';
import os from 'os';
import path from 'path';
import { stripExifIfNeeded, isStrippableMime } from '../lib/exifStrip';
import { generateThumbnail, getThumbnailPath, isThumbnailableMime } from '../lib/thumbnails';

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
    test('thumbnail path is under share/thumbs and sanitised', () => {
        const p = getThumbnailPath('/up', 'abc', '12');
        expect(p.replace(/\\/g, '/')).toBe('/up/abc/thumbs/12.webp');
        expect(getThumbnailPath('/up', 'abc', '../../x').replace(/\\/g, '/')).toBe('/up/abc/thumbs/x.webp');
    });
});

describe('sharp pipeline', () => {
    sharpTest('strips EXIF but keeps pixels, and builds a thumbnail', async () => {
        const dir = await mkdtemp(path.join(os.tmpdir(), 'nexo-img-'));
        try {
            const src = path.join(dir, 'in.jpg');
            const buf = await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 200, g: 30, b: 30 } } })
                .jpeg()
                .withExif({ IFD0: { Copyright: 'secret-owner' } })
                .toBuffer();
            await writeFile(src, buf);
            expect((await sharp(src).metadata()).exif).toBeDefined();

            const res = await stripExifIfNeeded(src, 'image/jpeg');
            expect(res.processed).toBe(true);
            expect(res.width).toBe(800);
            expect((await sharp(src).metadata()).exif).toBeUndefined();
            expect((await readFile(src)).includes(Buffer.from('secret-owner'))).toBe(false);

            const thumb = getThumbnailPath(dir, 'share1', '7');
            expect(await generateThumbnail(src, thumb)).toBe(true);
            const tm = await sharp(thumb).metadata();
            expect(tm.format).toBe('webp');
            expect(tm.width).toBe(400);
            expect((await stat(thumb)).size).toBeGreaterThan(0);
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
