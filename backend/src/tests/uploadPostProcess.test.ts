import { describe, expect, test } from 'bun:test';
import {
    enqueueUploadPostProcess,
    initUploadPostProcess,
    requeueStaleScans,
    setUploadScanCompleteHandler,
    waitForPostProcessIdle,
    type PostProcessPool,
    type UploadScanCompleteInfo,
} from '../lib/uploadPostProcess';

type Row = {
    id: number;
    scan_status: string;
    storage_path: string;
    mime_type: string;
    size: number;
    share_id?: string | null;
    uploaded_by_recipient?: boolean;
    stale?: boolean;
};

function fakePool(rows: Row[]): PostProcessPool & { rows: Row[] } {
    return {
        rows,
        async query(text: string, params: any[] = []) {
            if (text.startsWith('UPDATE files SET scan_status')) {
                const row = rows.find((r) => String(r.id) === String(params[1]));
                if (row) row.scan_status = params[0];
                return { rows: [] };
            }
            if (text.startsWith('UPDATE files SET size = 0')) {
                const row = rows.find((r) => String(r.id) === String(params[0]));
                if (row) row.size = 0;
                return { rows: [] };
            }
            if (text.includes('FROM files WHERE id = $1')) {
                return { rows: rows.filter((r) => String(r.id) === String(params[0])) };
            }
            if (text.includes("scan_status IN ('pending', 'scanning')")) {
                return { rows: rows.filter((r) => r.stale && ['pending', 'scanning'].includes(r.scan_status)).map((r) => ({ id: r.id })) };
            }
            throw new Error(`unexpected query: ${text}`);
        },
    };
}

const row = (id: number, scan_status = 'pending', stale = false): Row => ({
    id,
    scan_status,
    stale,
    storage_path: `/tmp/${id}`,
    mime_type: 'text/plain',
    size: 42,
    share_id: 'share-1',
    uploaded_by_recipient: true,
});

describe('uploadPostProcess', () => {
    test('stub processor marks pending files clean', async () => {
        const pool = fakePool([row(1)]);
        initUploadPostProcess(pool);
        enqueueUploadPostProcess(1);
        await waitForPostProcessIdle();
        expect(pool.rows[0].scan_status).toBe('clean');
    });

    test('processor errors mark the file failed', async () => {
        const pool = fakePool([row(2)]);
        initUploadPostProcess(pool, async () => { throw new Error('boom'); });
        const origErr = console.error;
        console.error = () => { };
        try {
            enqueueUploadPostProcess(2);
            await waitForPostProcessIdle();
        } finally {
            console.error = origErr;
        }
        expect(pool.rows[0].scan_status).toBe('failed');
    });

    test('requeueStaleScans re-queues only stale pending/scanning rows', async () => {
        const pool = fakePool([row(3, 'scanning', true), row(4, 'pending', false), row(5, 'clean', true), row(6, 'pending', true)]);
        initUploadPostProcess(pool, async () => 'clean');
        const n = await requeueStaleScans(pool, 1000);
        expect(n).toBe(2);
        await waitForPostProcessIdle();
        expect(pool.rows.map((r) => r.scan_status)).toEqual(['clean', 'pending', 'clean', 'clean']);
    });

    test('zeros size on infected and fires scan-complete only for terminal status', async () => {
        const pool = fakePool([row(7)]);
        const events: UploadScanCompleteInfo[] = [];
        initUploadPostProcess(pool, async () => 'infected');
        setUploadScanCompleteHandler((info) => { events.push(info); });
        try {
            enqueueUploadPostProcess(7);
            await waitForPostProcessIdle();
        } finally {
            setUploadScanCompleteHandler(null);
        }
        expect(pool.rows[0].scan_status).toBe('infected');
        expect(pool.rows[0].size).toBe(0);
        expect(events).toEqual([
            { fileId: '7', status: 'infected', shareId: 'share-1', isRecipient: true },
        ]);
    });

    test('fires scan-complete with clean for accepted recipient uploads', async () => {
        const pool = fakePool([row(8)]);
        const events: UploadScanCompleteInfo[] = [];
        initUploadPostProcess(pool, async () => 'clean');
        setUploadScanCompleteHandler((info) => { events.push(info); });
        try {
            enqueueUploadPostProcess(8);
            await waitForPostProcessIdle();
        } finally {
            setUploadScanCompleteHandler(null);
        }
        expect(pool.rows[0].size).toBe(42);
        expect(events[0]?.status).toBe('clean');
        expect(events[0]?.isRecipient).toBe(true);
    });
});
