import type { Pool, PoolClient } from 'pg';

type Queryable = Pick<Pool | PoolClient, 'query'>;

export async function enqueuePaths(client: Queryable, paths: string[]): Promise<void> {
    const unique = [...new Set(paths.filter((p) => typeof p === 'string' && p.length > 0))];
    if (unique.length === 0) return;
    await client.query(
        `INSERT INTO pending_file_deletions (storage_path) SELECT unnest($1::text[])`,
        [unique]
    );
}

export async function processPendingDeletions(
    pool: Pool,
    safeUnlinkFn: (filePath: string) => Promise<unknown>,
    batchSize = 500
): Promise<number> {
    const rows = await pool.query(
        `SELECT id, storage_path FROM pending_file_deletions ORDER BY id LIMIT $1`,
        [batchSize]
    );
    const doneIds: number[] = [];
    for (const row of rows.rows) {
        try {
            await safeUnlinkFn(row.storage_path);
            doneIds.push(row.id);
        } catch (err: any) {
            console.warn(`Pending deletion failed for ${row.storage_path}: ${err?.message || err}`);
        }
    }
    if (doneIds.length > 0) {
        await pool.query(`DELETE FROM pending_file_deletions WHERE id = ANY($1::int[])`, [doneIds]);
    }
    return doneIds.length;
}
