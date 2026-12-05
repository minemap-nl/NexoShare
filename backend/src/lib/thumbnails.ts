import { promises as fs } from 'fs';
import path from 'path';
import { MAX_INPUT_PIXELS, loadSharp } from './exifStrip';

export const THUMBNAIL_WIDTH = 400;

/** Raster formats sharp can decode and we want thumbnails for (SVG deliberately excluded). */
const THUMBNAIL_MIME = new Set([
    'image/jpeg', 'image/jpg', 'image/pjpeg', 'image/png', 'image/webp', 'image/gif', 'image/tiff', 'image/avif',
]);

export function isThumbnailableMime(mimeType: string | null | undefined): boolean {
    if (!mimeType) return false;
    return THUMBNAIL_MIME.has(mimeType.split(';')[0].trim().toLowerCase());
}

/**
 * UPLOAD_DIR/<shareId>/thumbs/<fileId>.webp — derived, no DB column. Never mounted statically:
 * served only through the authorised thumbnail route.
 */
export function getThumbnailPath(uploadDir: string, shareId: string, fileId: string | number): string {
    const safeFile = String(fileId).replace(/[^a-zA-Z0-9_-]/g, '');
    return path.join(uploadDir, shareId, 'thumbs', `${safeFile}.webp`);
}

/** ~400px wide WebP thumbnail (EXIF-rotated, metadata-free). Never throws. */
export async function generateThumbnail(storagePath: string, thumbPath: string): Promise<boolean> {
    const sharp: any = await loadSharp();
    if (!sharp) return false;
    const tmpPath = `${thumbPath}.${process.pid}-${Date.now()}.tmp`;
    try {
        await fs.mkdir(path.dirname(thumbPath), { recursive: true });
        await sharp(storagePath, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' })
            .rotate()
            .resize({ width: THUMBNAIL_WIDTH, withoutEnlargement: true })
            .webp({ quality: 75 })
            .toFile(tmpPath);
        await fs.rename(tmpPath, thumbPath);
        return true;
    } catch (e: any) {
        console.warn(`Thumbnail generation failed for ${storagePath}:`, e?.message || e);
        await fs.unlink(tmpPath).catch(() => { });
        return false;
    }
}
