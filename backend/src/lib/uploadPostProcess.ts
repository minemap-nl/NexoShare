/** Mirrors @nexoshare/shared ScanStatus — local to avoid tsc rootDir crossing into ../shared. */
export type ScanStatus = 'pending' | 'scanning' | 'clean' | 'infected' | 'failed';

/** Minimal pg surface so tests can pass a fake. */
export type PostProcessPool = {
    query: (text: string, params?: any[]) => Promise<{ rows: any[]; rowCount?: number | null }>;
};

export type PostProcessFile = {
    id: number | string;
    storage_path: string | null;
    mime_type: string | null;
    size: number | string | null;
};

/**
 * A post-processor inspects a stored file and returns its final scan status.
 * Fase 3/4 plug ClamAV / sharp in here via `setUploadPostProcessor`.
 * Throwing is treated as `failed`.
 */
export type UploadPostProcessor = (file: PostProcessFile) => Promise<Extract<ScanStatus, 'clean' | 'infected' | 'failed'>>;

/** Stub: accept everything after one tick. */
export const stubPostProcessor: UploadPostProcessor = async () => {
    await new Promise<void>((resolve) => setImmediate(resolve));
    return 'clean';
};

const CONCURRENCY = 2;
export const DEFAULT_STALE_SCAN_MS = 5 * 60 * 1000;

export type UploadScanCompleteInfo = {
    fileId: string;
    status: Extract<ScanStatus, 'clean' | 'infected' | 'failed'>;
    shareId: string | null;
    isRecipient: boolean;
};

export type UploadScanCompleteHandler = (info: UploadScanCompleteInfo) => void | Promise<void>;

let configuredPool: PostProcessPool | null = null;
let processor: UploadPostProcessor = stubPostProcessor;
let scanCompleteHandler: UploadScanCompleteHandler | null = null;

const queued: string[] = [];
const inFlight = new Set<string>();
let active = 0;
let idleWaiters: Array<() => void> = [];

/** Must be called once at startup (after the pg pool exists). */
export function initUploadPostProcess(pool: PostProcessPool, customProcessor?: UploadPostProcessor): void {
    configuredPool = pool;
    if (customProcessor) processor = customProcessor;
}

export function setUploadPostProcessor(fn: UploadPostProcessor): void {
    processor = fn;
}

/** Fired after a file reaches a terminal scan status (clean/infected/failed). */
export function setUploadScanCompleteHandler(fn: UploadScanCompleteHandler | null): void {
    scanCompleteHandler = fn;
}

async function setScanStatus(pool: PostProcessPool, fileId: string, status: ScanStatus): Promise<void> {
    await pool.query(`UPDATE files SET scan_status = $1, scan_updated_at = NOW() WHERE id = $2`, [status, fileId]);
}

async function processOne(pool: PostProcessPool, fileId: string): Promise<void> {
    let shareId: string | null = null;
    let isRecipient = false;
    let terminal: Extract<ScanStatus, 'clean' | 'infected' | 'failed'> | null = null;
    try {
        await setScanStatus(pool, fileId, 'scanning');
        const res = await pool.query(
            `SELECT id, storage_path, mime_type, size, share_id, uploaded_by_recipient FROM files WHERE id = $1`,
            [fileId]
        );
        const row = res.rows[0] as (PostProcessFile & {
            share_id?: string | null;
            uploaded_by_recipient?: boolean | null;
        }) | undefined;
        if (!row) return; // file deleted meanwhile
        shareId = row.share_id != null ? String(row.share_id) : null;
        isRecipient = row.uploaded_by_recipient === true;
        const status = await processor(row);
        terminal = status;
        await setScanStatus(pool, fileId, status);
        // Rejected scans must not keep consuming recipient_max_total (disk may already be gone).
        if (status === 'infected' || status === 'failed') {
            await pool.query(`UPDATE files SET size = 0 WHERE id = $1`, [fileId]).catch(() => { });
        }
    } catch (e: any) {
        console.error(`Upload post-process failed for file ${fileId}:`, e?.message || e);
        terminal = 'failed';
        try {
            await setScanStatus(pool, fileId, 'failed');
            await pool.query(`UPDATE files SET size = 0 WHERE id = $1`, [fileId]).catch(() => { });
        } catch (inner: any) {
            console.error(`Could not mark file ${fileId} as failed:`, inner?.message || inner);
        }
    }
    if (terminal && scanCompleteHandler) {
        try {
            await scanCompleteHandler({ fileId, status: terminal, shareId, isRecipient });
        } catch (e: any) {
            console.error(`Upload scan-complete handler failed for file ${fileId}:`, e?.message || e);
        }
    }
}

function notifyIdle(): void {
    if (active === 0 && queued.length === 0) {
        const waiters = idleWaiters;
        idleWaiters = [];
        for (const w of waiters) w();
    }
}

function drain(): void {
    const pool = configuredPool;
    if (!pool) return;
    while (active < CONCURRENCY && queued.length > 0) {
        const fileId = queued.shift()!;
        active++;
        void processOne(pool, fileId).finally(() => {
            active--;
            inFlight.delete(fileId);
            drain();
            notifyIdle();
        });
    }
}

/**
 * Queue a file for async post-processing (returns immediately; never awaits the scan).
 * Idempotent per fileId while it is queued/running.
 */
export function enqueueUploadPostProcess(fileId: number | string): void {
    const id = String(fileId);
    if (!configuredPool) {
        console.warn(`Upload post-process not initialised; file ${id} stays pending until requeueStaleScans runs.`);
        return;
    }
    if (inFlight.has(id)) return;
    inFlight.add(id);
    queued.push(id);
    // Defer so callers (e.g. TUS onUploadFinish) respond first.
    setImmediate(drain);
}

/** Resolves when the in-memory queue is empty (tests / graceful shutdown). */
export function waitForPostProcessIdle(): Promise<void> {
    if (active === 0 && queued.length === 0) return Promise.resolve();
    return new Promise((resolve) => idleWaiters.push(resolve));
}

/**
 * Re-enqueue files stuck in 'pending'/'scanning' (e.g. process crashed mid-scan).
 * Uses scan_updated_at, falling back to created_at for rows that never got one.
 * Call on startup and from the hourly cron. Returns number of files re-queued.
 */
export async function requeueStaleScans(
    pool: PostProcessPool = configuredPool as PostProcessPool,
    olderThanMs: number = DEFAULT_STALE_SCAN_MS
): Promise<number> {
    if (!pool) return 0;
    const res = await pool.query(
        `SELECT id FROM files
         WHERE scan_status IN ('pending', 'scanning')
           AND COALESCE(scan_updated_at, created_at) < NOW() - ($1::bigint * INTERVAL '1 millisecond')
         ORDER BY id
         LIMIT 500`,
        [Math.max(0, Math.floor(olderThanMs))]
    );
    let count = 0;
    for (const row of res.rows) {
        const id = String(row.id);
        if (inFlight.has(id)) continue;
        enqueueUploadPostProcess(id);
        count++;
    }
    return count;
}
