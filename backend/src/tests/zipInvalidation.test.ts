import { describe, expect, test } from 'bun:test';
import os from 'os';
import path from 'path';
import { promises as fs } from 'fs';
import {
    PREZIP_DEBOUNCE_MS,
    cancelScheduledZipRebuild,
    hasScheduledZipRebuild,
    markShareZipStale,
    scheduleDebouncedZipRebuild,
} from '../lib/zipInvalidation';
import { cleanupOrphanedShareZips, getZipTempPath } from '../lib/sharePrezip';

function fakePool(row: Record<string, unknown> | null) {
    const calls: { sql: string; params: unknown[] }[] = [];
    const pool = {
        query: async (sql: string, params: unknown[] = []) => {
            calls.push({ sql, params });
            if (/^\s*SELECT/i.test(sql)) return { rows: row ? [row] : [] };
            return { rows: [], rowCount: 1 };
        },
    };
    return { pool: pool as any, calls };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('markShareZipStale', () => {
    test('debounce constant is 7s', () => {
        expect(PREZIP_DEBOUNCE_MS).toBe(7000);
    });

    test('blind drop: status none, prezip cleared, skipped, no version bump', async () => {
        const { pool, calls } = fakePool({ allow_recipient_uploads: true, zip_version: 3 });
        const res = await markShareZipStale(pool, 'rev1');
        expect(res).toEqual({ skipped: true });
        const update = calls.find((c) => /^\s*UPDATE/i.test(c.sql))!;
        expect(update.sql).toContain("zip_status = 'none'");
        expect(update.sql).toContain('prezip_status = NULL');
        expect(update.sql).not.toContain('zip_version');
    });

    test('blind drop cancels any pending rebuild timer', async () => {
        const { pool } = fakePool({ allow_recipient_uploads: true, zip_version: 0 });
        scheduleDebouncedZipRebuild('rev2', () => {}, 50);
        expect(hasScheduledZipRebuild('rev2')).toBe(true);
        await markShareZipStale(pool, 'rev2');
        expect(hasScheduledZipRebuild('rev2')).toBe(false);
    });

    test('forward share: stale + zip_version bump + prezip cleared', async () => {
        const { pool, calls } = fakePool({ allow_recipient_uploads: false, zip_version: 4 });
        const res = await markShareZipStale(pool, 'fwd1');
        expect(res).toEqual({ skipped: false, zipVersion: 5 });
        const update = calls.find((c) => /^\s*UPDATE/i.test(c.sql))!;
        expect(update.sql).toContain("zip_status = 'stale'");
        expect(update.sql).toContain('zip_version = zip_version + 1');
        expect(update.sql).toContain('prezip_manifest = NULL');
        expect(update.params).toEqual(['fwd1']);
    });

    test('unknown share: skipped, no writes', async () => {
        const { pool, calls } = fakePool(null);
        expect(await markShareZipStale(pool, 'nope')).toEqual({ skipped: true });
        expect(calls.some((c) => /^\s*UPDATE/i.test(c.sql))).toBe(false);
    });
});

describe('scheduleDebouncedZipRebuild', () => {
    test('rapid mutations collapse into one rebuild', async () => {
        let runs = 0;
        const fn = () => { runs++; };
        scheduleDebouncedZipRebuild('deb1', fn, 40);
        await sleep(15);
        scheduleDebouncedZipRebuild('deb1', fn, 40);
        await sleep(15);
        scheduleDebouncedZipRebuild('deb1', fn, 40);
        expect(runs).toBe(0);
        await sleep(90);
        expect(runs).toBe(1);
        expect(hasScheduledZipRebuild('deb1')).toBe(false);
    });

    test('passes the share id and keeps shares independent', async () => {
        const seen: string[] = [];
        scheduleDebouncedZipRebuild('a', (id) => { seen.push(id); }, 20);
        scheduleDebouncedZipRebuild('b', (id) => { seen.push(id); }, 20);
        await sleep(60);
        expect(seen.sort()).toEqual(['a', 'b']);
    });

    test('cancel prevents the rebuild', async () => {
        let runs = 0;
        scheduleDebouncedZipRebuild('c', () => { runs++; }, 20);
        expect(cancelScheduledZipRebuild('c')).toBe(true);
        expect(cancelScheduledZipRebuild('c')).toBe(false);
        await sleep(50);
        expect(runs).toBe(0);
    });

    test('a throwing rebuild does not crash the process', async () => {
        scheduleDebouncedZipRebuild('boom', () => { throw new Error('x'); }, 10);
        await sleep(40);
        expect(hasScheduledZipRebuild('boom')).toBe(false);
    });
});

describe('cleanupOrphanedShareZips', () => {
    test('preserves active tokenized .zip.tmp files and removes stale (>1h) .zip.tmp files', async () => {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nexo-prezip-'));
        try {
            const freshTmp = getZipTempPath(dir, 'share', 'active1', 'deadbeef');
            const staleTmp = getZipTempPath(dir, 'share', 'crashed1', 'cafebabe');
            const orphanZip = path.join(dir, 'share_deleted99.zip');
            await fs.writeFile(freshTmp, 'in-progress');
            await fs.writeFile(staleTmp, 'old-crash');
            await fs.writeFile(orphanZip, 'orphan');

            const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
            await fs.utimes(staleTmp, twoHoursAgo, twoHoursAgo);

            const { pool } = fakePool(null);
            await cleanupOrphanedShareZips(pool, dir);

            const remaining = await fs.readdir(dir);
            expect(remaining).toEqual([path.basename(freshTmp)]);
        } finally {
            await fs.rm(dir, { recursive: true, force: true });
        }
    });
});
