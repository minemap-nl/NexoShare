import type { Pool } from 'pg';

/** Quiet period after the last file mutation before the cached ZIP of a live share is rebuilt. */
export const PREZIP_DEBOUNCE_MS = 7000;

/** One pending rebuild timer per share; a new mutation resets the countdown. */
const rebuildTimers = new Map<string, ReturnType<typeof setTimeout>>();

type ZipQueryable = Pick<Pool, 'query'>;

export type MarkZipStaleResult =
    | { skipped: true }
    | { skipped: false; zipVersion: number };

/**
 * Mark the cached ZIP of a share as outdated after a file/folder mutation.
 *
 * - Blind-drop (allow_recipient_uploads) shares are NEVER prezipped: status goes to 'none', prezip_* is
 *   cleared and the caller must not schedule a rebuild (`skipped: true`). The owner download always streams on the fly.
 * - Forward shares: zip_status='stale', zip_version+1, prezip_* cleared (the caller removes the file on disk
 *   through invalidatePrezip and schedules a debounced rebuild).
 */
export async function markShareZipStale(pool: ZipQueryable, shareId: string): Promise<MarkZipStaleResult> {
    const row = await pool.query('SELECT allow_recipient_uploads, zip_version FROM shares WHERE id = $1', [shareId]);
    const share = row.rows[0] as { allow_recipient_uploads?: boolean | null; zip_version?: number | null } | undefined;
    if (!share) return { skipped: true };

    if (share.allow_recipient_uploads === true) {
        cancelScheduledZipRebuild(shareId);
        await pool.query(
            `UPDATE shares
                SET zip_status = 'none', prezip_status = NULL, prezip_manifest = NULL, prezip_size = NULL
              WHERE id = $1`,
            [shareId]
        );
        return { skipped: true };
    }

    const nextVersion = (Number(share.zip_version) || 0) + 1;
    await pool.query(
        `UPDATE shares
            SET zip_status = 'stale', zip_version = zip_version + 1,
                prezip_status = NULL, prezip_manifest = NULL, prezip_size = NULL
          WHERE id = $1`,
        [shareId]
    );
    return { skipped: false, zipVersion: nextVersion };
}

/** (Re)start the debounce timer for a share; only the last call within `delayMs` fires `rebuildFn`. */
export function scheduleDebouncedZipRebuild(
    shareId: string,
    rebuildFn: (shareId: string) => void | Promise<void>,
    delayMs: number = PREZIP_DEBOUNCE_MS
): void {
    cancelScheduledZipRebuild(shareId);
    const timer = setTimeout(() => {
        rebuildTimers.delete(shareId);
        Promise.resolve()
            .then(() => rebuildFn(shareId))
            .catch((e) => console.error(`Debounced zip rebuild failed (${shareId}):`, e));
    }, delayMs);
    // A pending rebuild must never keep the process alive.
    (timer as { unref?: () => void }).unref?.();
    rebuildTimers.set(shareId, timer);
}

/** Drop a pending rebuild (share deleted / became blind drop). Returns true when a timer was cleared. */
export function cancelScheduledZipRebuild(shareId: string): boolean {
    const existing = rebuildTimers.get(shareId);
    if (!existing) return false;
    clearTimeout(existing);
    rebuildTimers.delete(shareId);
    return true;
}

export function hasScheduledZipRebuild(shareId: string): boolean {
    return rebuildTimers.has(shareId);
}
