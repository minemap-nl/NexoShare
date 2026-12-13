import { promises as fs } from 'fs';
import path from 'path';
import { MAX_INPUT_PIXELS, loadSharp } from './exifStrip';

export type ThumbnailSize = 'md' | 'lg';

/** Standard grid/list thumbnail (px) — fast for compact tiles & list rows. */
export const THUMBNAIL_MAX_EDGE = 768;
/** High-res gallery thumbnail (px) — 1:1 retina-sharp for hero/bento/large gallery tiles. */
export const THUMBNAIL_LARGE_MAX_EDGE = 1440;
/** Backwards-compatible alias kept for callers/tests referencing THUMBNAIL_WIDTH. */
export const THUMBNAIL_WIDTH = THUMBNAIL_MAX_EDGE;
export const THUMBNAIL_QUALITY = 84;
export const THUMBNAIL_LARGE_QUALITY = 86;

export function parseThumbnailSize(raw: unknown): ThumbnailSize {
    return raw === 'lg' ? 'lg' : 'md';
}

/** Raster formats sharp can decode and we want thumbnails for (SVG deliberately excluded). */
const THUMBNAIL_MIME = new Set([
    'image/jpeg', 'image/jpg', 'image/pjpeg', 'image/png', 'image/webp', 'image/gif', 'image/tiff', 'image/avif',
]);

/** Safe raster extension fallback when uploads arrive with missing or generic application/octet-stream MIME. */
const THUMBNAIL_EXT = new Set([
    '.jpg', '.jpeg', '.png', '.webp', '.gif', '.tif', '.tiff', '.avif',
]);

export function isThumbnailableMime(mimeType: string | null | undefined): boolean {
    if (!mimeType) return false;
    return THUMBNAIL_MIME.has(mimeType.split(';')[0].trim().toLowerCase());
}

/**
 * Checks whether a file should receive a raster WebP thumbnail.
 * Never allows SVG/HTML/XML even if misnamed; falls back to filename extension when MIME is missing or octet-stream.
 */
const THUMBNAIL_BLOCKED_EXT = new Set(['.svg', '.svgz', '.html', '.htm', '.xml', '.xhtml']);
const THUMBNAIL_ALLOWED_SHARP_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'tiff', 'avif']);

export function isThumbnailableFile(
    mimeType: string | null | undefined,
    fileName?: string | null
): boolean {
    const cleanMime = mimeType ? mimeType.split(';')[0].trim().toLowerCase() : '';
    if (cleanMime === 'image/svg+xml' || cleanMime.endsWith('+xml') || cleanMime === 'text/html') {
        return false;
    }
    if (fileName && THUMBNAIL_BLOCKED_EXT.has(path.extname(fileName.trim()).toLowerCase())) {
        return false;
    }
    if (cleanMime && THUMBNAIL_MIME.has(cleanMime)) return true;
    if (fileName && (!cleanMime || cleanMime === 'application/octet-stream')) {
        return THUMBNAIL_EXT.has(path.extname(fileName.trim()).toLowerCase());
    }
    return false;
}

/**
 * UPLOAD_DIR/<shareId>/thumbs/<fileId>.webp (md) or <fileId>.lg.webp (lg).
 * Derived, no DB column. Never mounted statically: served only through the authorised thumbnail route.
 */
export function getThumbnailPath(
    uploadDir: string,
    shareId: string,
    fileId: string | number,
    size: ThumbnailSize = 'md'
): string {
    const safeFile = String(fileId).replace(/[^a-zA-Z0-9_-]/g, '');
    const suffix = size === 'lg' ? '.lg.webp' : '.webp';
    return path.join(uploadDir, shareId, 'thumbs', `${safeFile}${suffix}`);
}

/** Returns all derived thumbnail variant paths for a file so deletions clean up every tier. */
export function getAllThumbnailPaths(
    uploadDir: string,
    shareId: string,
    fileId: string | number
): string[] {
    return [
        getThumbnailPath(uploadDir, shareId, fileId, 'md'),
        getThumbnailPath(uploadDir, shareId, fileId, 'lg'),
    ];
}

export type ThumbnailResult =
    | { ok: true; width: number; height: number }
    | { ok: false };

/** In-flight dedupe map so concurrent lazy thumbnail requests for the same file+tier only run sharp once. */
const inFlightThumbs = new Map<string, Promise<ThumbnailResult>>();

async function generateThumbnailImpl(
    storagePath: string,
    thumbPath: string,
    size: ThumbnailSize
): Promise<ThumbnailResult> {
    const sharp: any = await loadSharp();
    if (!sharp) return { ok: false };
    const maxEdge = size === 'lg' ? THUMBNAIL_LARGE_MAX_EDGE : THUMBNAIL_MAX_EDGE;
    const quality = size === 'lg' ? THUMBNAIL_LARGE_QUALITY : THUMBNAIL_QUALITY;
    const tmpPath = `${thumbPath}.${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.tmp`;
    try {
        const meta = await sharp(storagePath, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' }).metadata();
        if (!meta?.format || !THUMBNAIL_ALLOWED_SHARP_FORMATS.has(String(meta.format).toLowerCase())) {
            return { ok: false };
        }
        await fs.mkdir(path.dirname(thumbPath), { recursive: true });
        const info = await sharp(storagePath, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' })
            .rotate()
            .keepIccProfile()
            .resize({
                width: maxEdge,
                height: maxEdge,
                fit: 'inside',
                withoutEnlargement: true,
            })
            .webp({ quality, effort: 4, smartSubsample: true })
            .toFile(tmpPath);
        await fs.rename(tmpPath, thumbPath);
        return { ok: true, width: info.width, height: info.height };
    } catch (e: any) {
        console.warn(`Thumbnail generation failed for ${storagePath}:`, e?.message || e);
        await fs.unlink(tmpPath).catch(() => { });
        return { ok: false };
    }
}

/**
 * Generates an EXIF-rotated, ICC-preserved, metadata-free WebP thumbnail for the requested size tier
 * (`md` = 768px q84, `lg` = 1440px q86 with smartSubsample) and returns its output dimensions.
 * Deduplicates concurrent calls for the same output path. Never throws.
 */
export async function generateThumbnailWithMeta(
    storagePath: string,
    thumbPath: string,
    size: ThumbnailSize = 'md'
): Promise<ThumbnailResult> {
    const existing = inFlightThumbs.get(thumbPath);
    if (existing) return existing;
    const job = generateThumbnailImpl(storagePath, thumbPath, size).finally(() => {
        inFlightThumbs.delete(thumbPath);
    });
    inFlightThumbs.set(thumbPath, job);
    return job;
}

/** Convenience boolean wrapper around generateThumbnailWithMeta. Never throws. */
export async function generateThumbnail(
    storagePath: string,
    thumbPath: string,
    size: ThumbnailSize = 'md'
): Promise<boolean> {
    const res = await generateThumbnailWithMeta(storagePath, thumbPath, size);
    return res.ok;
}

/** Reads dimensions (width/height) from an existing thumbnail on disk without failing. */
export async function readImageDimensions(filePath: string): Promise<{ width: number; height: number } | null> {
    const sharp: any = await loadSharp();
    if (!sharp) return null;
    try {
        const meta = await sharp(filePath, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
        if (meta?.width && meta?.height) {
            return { width: meta.width, height: meta.height };
        }
        return null;
    } catch {
        return null;
    }
}
