import { promises as fs } from 'fs';

/** 50 megapixels cap; guards against PNG/WebP RGBA decompression bombs (~200 MB peak). */
export const MAX_INPUT_PIXELS = 50_000_000;

/** Formats we re-encode to drop EXIF/XMP/IPTC. HEIC/HEIF is skipped: prebuilt sharp has no HEVC encoder. */
const STRIPPABLE_MIME = new Set(['image/jpeg', 'image/jpg', 'image/pjpeg', 'image/png', 'image/webp', 'image/tiff']);
const STRIPPABLE_EXT_RE = /\.(?:jpe?g|png|webp|tiff?)$/i;

export function isStrippableMime(mimeType: string | null | undefined, originalName?: string | null): boolean {
    if (mimeType) {
        const bare = mimeType.split(';')[0].trim().toLowerCase();
        if (STRIPPABLE_MIME.has(bare)) return true;
    }
    if (originalName && STRIPPABLE_EXT_RE.test(originalName.trim())) {
        return true;
    }
    return false;
}

export type ExifStripResult = { processed: boolean; width?: number; height?: number };

let sharpModule: any | null | undefined;

async function loadSharp(): Promise<any | null> {
    if (sharpModule !== undefined) return sharpModule;
    try {
        sharpModule = (await import('sharp')).default as any;
        // No libvips file cache: avoids held file handles (rename-over-input on Windows) and keeps memory flat.
        sharpModule.cache(false);
        return sharpModule;
    } catch (e: any) {
        sharpModule = null;
        console.warn('sharp unavailable, skipping image processing:', e?.message || e);
        return null;
    }
}

export { loadSharp };

/**
 * Re-encodes an image in place without metadata: auto-rotate (bakes EXIF orientation into pixels),
 * keep the ICC colour profile, drop everything else (EXIF/GPS/XMP/IPTC).
 * Never throws: on failure the original file is left untouched and `processed` is false.
 */
export async function stripExifIfNeeded(
    filePath: string,
    mimeType: string | null | undefined,
    originalName?: string | null
): Promise<ExifStripResult> {
    if (!isStrippableMime(mimeType, originalName)) return { processed: false };
    const sharp: any = await loadSharp();
    if (!sharp) return { processed: false };

    const tmpPath = `${filePath}.strip-${process.pid}-${Date.now()}.tmp`;
    try {
        const input = () => sharp(filePath, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' });
        const meta = await input().metadata();
        // Animated images would be flattened to one frame; leave them alone.
        if ((meta.pages ?? 1) > 1) return { processed: false };
        const format = meta.format as string | undefined;
        if (!format || !['jpeg', 'png', 'webp', 'tiff'].includes(format)) return { processed: false };

        // rotate() first (uses EXIF orientation), keepIccProfile() so colours survive,
        // sharp drops all other metadata by default when writing.
        let pipeline = input().rotate().keepIccProfile();
        if (format === 'jpeg') pipeline = pipeline.jpeg({ quality: 92, mozjpeg: false });
        else if (format === 'png') pipeline = pipeline.png({ compressionLevel: 9 });
        else if (format === 'webp') pipeline = pipeline.webp({ quality: 92 });
        else pipeline = pipeline.tiff();

        const info = await pipeline.toFile(tmpPath);
        await fs.rename(tmpPath, filePath);
        return { processed: true, width: info.width, height: info.height };
    } catch (e: any) {
        console.warn(`EXIF strip skipped for ${filePath}:`, e?.message || e);
        await fs.unlink(tmpPath).catch(() => { });
        return { processed: false };
    }
}
