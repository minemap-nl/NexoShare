import { createHash } from 'crypto';
import { createReadStream, createWriteStream } from 'fs';
import { promises as fs } from 'fs';
import path from 'path';
import { ZipArchive } from 'archiver';
import type { Response } from 'express';
import type { Pool } from 'pg';
import {
    resolveVirtualFilePath,
    sanitizeZipEntryPath,
    uniqueZipEntryName,
    type FolderRow,
} from './shareFolders';

export type PrezipType = 'share' | 'reverse';

export function getShareZipsDir(uploadDir: string): string {
    return path.resolve(process.env.SHARE_ZIPS_DIR || path.join(uploadDir, 'share_zips'));
}

export function getZipPath(zipsDir: string, type: PrezipType, id: string): string {
    return path.join(zipsDir, `${type}_${id}.zip`);
}

export function getZipTempPath(zipsDir: string, type: PrezipType, id: string, uniqueToken?: string): string {
    const suffix = uniqueToken ? `.${uniqueToken}` : '';
    return path.join(zipsDir, `${type}_${id}${suffix}.zip.tmp`);
}

export function computeManifest(
    files: { id: number; size: number | string; storage_path: string; original_name?: string | null; folder_id?: string | null }[]
): string {
    const sorted = [...files].sort((a, b) => a.id - b.id);
    const payload = sorted
        .map((f) => `${f.id}:${f.size}:${f.storage_path}:${f.folder_id ?? ''}:${f.original_name ?? ''}`)
        .join('|');
    return createHash('sha256').update(payload).digest('hex').slice(0, 64);
}

class PrezipQueue {
    private running = 0;
    private queue: Array<(value: unknown) => void> = [];

    constructor(private maxConcurrent: number) {}

    async wait(): Promise<void> {
        if (this.running >= this.maxConcurrent) {
            await new Promise((resolve) => this.queue.push(resolve));
        }
        this.running++;
    }

    release(): void {
        this.running--;
        if (this.queue.length > 0) {
            const next = this.queue.shift();
            if (next) next(null);
        }
    }
}

const prezipQueue = new PrezipQueue(3);

function tableForType(type: PrezipType): string {
    return type === 'share' ? 'shares' : 'reverse_shares';
}

async function queryFiles(pool: Pool, type: PrezipType, id: string) {
    if (type === 'share') {
        return pool.query(
            `SELECT id, size, storage_path, original_name, mime_type, folder_id
             FROM files
             WHERE share_id = $1 AND (scan_status IS NULL OR scan_status = 'clean')
             ORDER BY id`,
            [id]
        );
    }
    return pool.query(
        `SELECT id, size, storage_path, original_name, mime_type, folder_id
         FROM files
         WHERE reverse_share_id = $1 AND (scan_status IS NULL OR scan_status = 'clean')
         ORDER BY id`,
        [id]
    );
}

async function queryShareFolders(pool: Pool, type: PrezipType, id: string): Promise<FolderRow[]> {
    if (type !== 'share') return [];
    try {
        const res = await pool.query(
            'SELECT id, parent_folder_id, name FROM share_folders WHERE share_id = $1',
            [id]
        );
        return res.rows;
    } catch {
        return [];
    }
}

export async function invalidatePrezip(pool: Pool, zipsDir: string, type: PrezipType, id: string): Promise<void> {
    const zipPath = getZipPath(zipsDir, type, id);
    await fs.unlink(zipPath).catch(() => {});
    // Note: do not unlink per-build unique .zip.tmp files here; active builds clean up their own tmpPath.
    await pool.query(
        `UPDATE ${tableForType(type)} SET prezip_status = NULL, prezip_manifest = NULL, prezip_size = NULL WHERE id = $1`,
        [id]
    );
}

export async function buildPrezip(
    pool: Pool,
    zipsDir: string,
    type: PrezipType,
    id: string,
    zipOptions: { zipLevel?: number; zipNoMedia?: boolean }
): Promise<void> {
    const table = tableForType(type);
    let zipVersionAtStart = 0;
    if (type === 'share') {
        const meta = await pool
            .query('SELECT allow_recipient_uploads, zip_version FROM shares WHERE id = $1', [id])
            .catch(() => ({ rows: [] as any[] }));
        if (meta.rows.length === 0) return;
        // Blind-drop shares are never prezipped (owner download streams on the fly).
        if (meta.rows[0].allow_recipient_uploads === true) return;
        zipVersionAtStart = Number(meta.rows[0].zip_version) || 0;
    }
    const filesRes = await queryFiles(pool, type, id);
    const files = filesRes.rows;
    if (files.length === 0) {
        await invalidatePrezip(pool, zipsDir, type, id);
        return;
    }

    const manifest = computeManifest(files);
    await pool.query(`UPDATE ${table} SET prezip_status = $1, prezip_manifest = $2 WHERE id = $3`, [
        'pending',
        manifest,
        id,
    ]);

    await prezipQueue.wait();
    const tmpToken = `${zipVersionAtStart}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const tmpPath = getZipTempPath(zipsDir, type, id, tmpToken);
    try {
        const check = await pool.query(`SELECT prezip_manifest FROM ${table} WHERE id = $1`, [id]);
        if (check.rows[0]?.prezip_manifest !== manifest) {
            return;
        }

        await fs.mkdir(zipsDir, { recursive: true });
        const zipPath = getZipPath(zipsDir, type, id);
        await fs.unlink(tmpPath).catch(() => {});

        const totalSize = files.reduce((acc: number, f: { size: number | string }) => acc + parseInt(String(f.size), 10), 0);
        const useCompression = totalSize < 100 * 1024 * 1024;
        const folders = await queryShareFolders(pool, type, id);

        const accessibleFiles: typeof files = [];
        for (const f of files) {
            try {
                await fs.access(f.storage_path);
                accessibleFiles.push(f);
            } catch {
                // Skip missing files on disk rather than permanently failing prezip.
            }
        }
        if (accessibleFiles.length === 0) {
            await invalidatePrezip(pool, zipsDir, type, id);
            return;
        }

        await new Promise<void>((resolve, reject) => {
            const output = createWriteStream(tmpPath);
            const archive = new ZipArchive({
                zlib: { level: useCompression ? (zipOptions.zipLevel ?? 5) : 0 },
                store: !useCompression,
            });

            output.on('close', () => resolve());
            output.on('error', reject);
            archive.on('error', reject);
            archive.pipe(output);

            const usedNames = new Set<string>();
            for (const f of accessibleFiles) {
                const isMedia =
                    zipOptions.zipNoMedia &&
                    (f.mime_type?.startsWith('image') ||
                        f.mime_type?.startsWith('video') ||
                        f.mime_type?.startsWith('audio'));
                const shouldStore = !useCompression || isMedia;
                const desired = sanitizeZipEntryPath(
                    resolveVirtualFilePath(folders, f.folder_id, f.original_name)
                ) || 'file';
                const entryName = uniqueZipEntryName(usedNames, desired);
                archive.file(f.storage_path, { name: entryName, store: shouldStore } as Parameters<ZipArchive['file']>[1]);
            }
            archive.finalize();
        });

        const stat = await fs.stat(tmpPath);
        if (type === 'share') {
            const verCheck = await pool
                .query('SELECT zip_version, prezip_manifest FROM shares WHERE id = $1', [id])
                .catch(() => ({ rows: [] as any[] }));
            if (
                verCheck.rows.length === 0 ||
                Number(verCheck.rows[0].zip_version) !== zipVersionAtStart ||
                verCheck.rows[0].prezip_manifest !== manifest
            ) {
                await fs.unlink(tmpPath).catch(() => {});
                return;
            }
        }
        await fs.rename(tmpPath, zipPath);
        if (type === 'share') {
            await pool.query(
                `UPDATE shares
                 SET prezip_status = $1, prezip_manifest = $2, prezip_size = $3, zip_status = 'ready'
                 WHERE id = $4 AND zip_version = $5`,
                ['ready', manifest, stat.size, id, zipVersionAtStart]
            );
        } else {
            await pool.query(
                `UPDATE ${table} SET prezip_status = $1, prezip_manifest = $2, prezip_size = $3 WHERE id = $4`,
                ['ready', manifest, stat.size, id]
            );
        }
    } catch (e) {
        console.error(`Prezip build failed (${type}/${id}):`, e);
        // Only mark failed if no newer build superseded this manifest.
        await pool.query(
            `UPDATE ${table} SET prezip_status = $1 WHERE id = $2 AND prezip_manifest = $3`,
            ['failed', id, manifest]
        ).catch(() => {});
        await fs.unlink(tmpPath).catch(() => {});
    } finally {
        prezipQueue.release();
    }
}

export function schedulePrezip(
    pool: Pool,
    zipsDir: string,
    type: PrezipType,
    id: string,
    zipOptions: { zipLevel?: number; zipNoMedia?: boolean }
): void {
    void buildPrezip(pool, zipsDir, type, id, zipOptions);
}

export async function tryStreamPrezip(
    res: Response,
    pool: Pool,
    zipsDir: string,
    type: PrezipType,
    id: string,
    manifest: string,
    attachmentName: string
): Promise<boolean> {
    const table = tableForType(type);
    const row = await pool.query(
        `SELECT prezip_status, prezip_manifest, prezip_size FROM ${table} WHERE id = $1`,
        [id]
    );
    if (row.rows.length === 0) return false;
    const { prezip_status, prezip_manifest, prezip_size } = row.rows[0];
    if (prezip_status !== 'ready' || prezip_manifest !== manifest || !prezip_size) {
        return false;
    }

    const zipPath = getZipPath(zipsDir, type, id);
    try {
        await fs.access(zipPath);
    } catch {
        return false;
    }

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Length', Number(prezip_size));
    res.attachment(attachmentName);

    return new Promise((resolve) => {
        const stream = createReadStream(zipPath);
        stream.on('error', () => resolve(false));
        stream.pipe(res);
        stream.on('end', () => resolve(true));
    });
}

const STALE_TMP_MAX_AGE_MS = 60 * 60 * 1000;

export async function cleanupOrphanedShareZips(
    pool: Pool,
    zipsDir: string,
    staleTmpMaxAgeMs = STALE_TMP_MAX_AGE_MS
): Promise<void> {
    try {
        await fs.mkdir(zipsDir, { recursive: true });
        const entries = await fs.readdir(zipsDir);
        for (const name of entries) {
            if (!name.endsWith('.zip') && !name.endsWith('.zip.tmp')) continue;
            const fullPath = path.join(zipsDir, name);
            if (name.endsWith('.zip.tmp')) {
                // Active builds write to `${type}_${id}.${uniqueToken}.zip.tmp` and unlink their own
                // temp file on completion; only reap stale leftovers older than the grace window.
                const st = await fs.stat(fullPath).catch(() => null);
                if (st && Date.now() - st.mtimeMs > staleTmpMaxAgeMs) {
                    await fs.unlink(fullPath).catch(() => {});
                }
                continue;
            }
            const base = name.replace(/\.zip$/, '');
            const match = base.match(/^(share|reverse)_(.+)$/);
            if (!match) {
                await fs.unlink(fullPath).catch(() => {});
                continue;
            }
            const [, type, id] = match as [string, PrezipType, string];
            const table = tableForType(type);
            const exists = await pool.query(`SELECT id FROM ${table} WHERE id = $1`, [id]);
            if (exists.rows.length === 0) {
                await fs.unlink(fullPath).catch(() => {});
                continue;
            }
            const filesRes = await queryFiles(pool, type, id);
            if (filesRes.rows.length === 0) {
                await invalidatePrezip(pool, zipsDir, type, id);
                continue;
            }
            const manifest = computeManifest(filesRes.rows);
            const status = await pool.query(`SELECT prezip_manifest FROM ${table} WHERE id = $1`, [id]);
            if (status.rows[0]?.prezip_manifest !== manifest) {
                await invalidatePrezip(pool, zipsDir, type, id);
            }
        }
    } catch (e) {
        console.error('Orphan share_zips cleanup error:', e);
    }
}
