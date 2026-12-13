import { promises as fs } from 'fs';
import { stripExifIfNeeded, isStrippableMime } from './exifStrip';
import { generateThumbnailWithMeta, getThumbnailPath, isThumbnailableFile } from './thumbnails';
import type { PostProcessFile, PostProcessPool, UploadPostProcessor } from './uploadPostProcess';

export type MediaFileInput = {
    id: number | string;
    shareId: string;
    storagePath: string;
    mimeType: string | null;
    originalName?: string | null;
};

/** EXIF strip (optional) + thumbnail + persisted aspect dimensions for one image. Never throws. */
export async function processImageMedia(
    pool: PostProcessPool,
    uploadDir: string,
    file: MediaFileInput,
    opts: { stripExif: boolean; thumbnail?: boolean }
): Promise<{ stripped: boolean; thumbnail: boolean; width?: number; height?: number }> {
    let stripped = false;
    let width: number | undefined;
    let height: number | undefined;

    if (opts.stripExif && isStrippableMime(file.mimeType, file.originalName)) {
        try {
            const res = await stripExifIfNeeded(file.storagePath, file.mimeType, file.originalName);
            stripped = res.processed;
            if (res.width && res.height) {
                width = res.width;
                height = res.height;
            }
            if (stripped) {
                const st = await fs.stat(file.storagePath).catch(() => null);
                if (st) await pool.query(`UPDATE files SET size = $1 WHERE id = $2`, [st.size, file.id]).catch(() => { });
            }
        } catch (e: any) {
            console.warn(`EXIF strip failed for file ${file.id}:`, e?.message || e);
        }
    }
    let thumbnail = false;
    if (opts.thumbnail !== false && isThumbnailableFile(file.mimeType, file.originalName)) {
        const thumbRes = await generateThumbnailWithMeta(file.storagePath, getThumbnailPath(uploadDir, file.shareId, file.id));
        thumbnail = thumbRes.ok;
        if (thumbRes.ok && (!width || !height)) {
            width = thumbRes.width;
            height = thumbRes.height;
        }
    }
    if (width && height) {
        await pool.query(
            `UPDATE files SET media_width = $1, media_height = $2 WHERE id = $3`,
            [width, height, file.id]
        ).catch(() => { });
    }
    return { stripped, thumbnail, width, height };
}

export type ScanFn = (args: { filePath: string; displayName: string; fileSizeBytes: number; recipient: boolean }) => Promise<void>;

export type MediaProcessorDeps = {
    pool: PostProcessPool;
    uploadDir: string;
    /** Throws on infection / enforced scan failure; no-op when scanning is not required. */
    scan?: ScanFn;
};

/**
 * Real upload post-processor:
 *  1. ClamAV (fail-closed for recipient uploads via `scan`, optional for owner uploads)
 *  2. EXIF strip when shares.strip_exif is set
 *  3. WebP thumbnail for raster images
 */
export function createMediaPostProcessor(deps: MediaProcessorDeps): UploadPostProcessor {
    return async (file: PostProcessFile) => {
        const res = await deps.pool.query(
            `SELECT f.share_id, f.original_name, f.uploaded_by_recipient, COALESCE(s.strip_exif, FALSE) AS strip_exif
             FROM files f LEFT JOIN shares s ON s.id = f.share_id
             WHERE f.id = $1`,
            [file.id]
        );
        const row = res.rows[0];
        if (!row || !file.storage_path) return 'failed';

        if (deps.scan) {
            try {
                await deps.scan({
                    filePath: file.storage_path,
                    displayName: row.original_name || String(file.id),
                    fileSizeBytes: Number(file.size) || 0,
                    recipient: row.uploaded_by_recipient === true,
                });
            } catch (e: any) {
                const msg = String(e?.message || e);
                console.warn(`Scan rejected file ${file.id}: ${msg}`);
                return /virus detected|virus in /i.test(msg) ? 'infected' : 'failed';
            }
        }

        if (row.share_id) {
            await processImageMedia(
                deps.pool,
                deps.uploadDir,
                {
                    id: file.id,
                    shareId: row.share_id,
                    storagePath: file.storage_path,
                    mimeType: file.mime_type,
                    originalName: row.original_name ?? null,
                },
                { stripExif: row.strip_exif === true }
            );
        }
        return 'clean';
    };
}
