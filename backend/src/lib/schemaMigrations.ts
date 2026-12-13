import type { Pool, PoolClient } from 'pg';

export async function ensureSchemaMigrationsTable(pool: Pool): Promise<void> {
    await pool.query(
        `CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT NOW())`
    );
}

/**
 * Runs `fn` once inside a transaction and records `id`. Returns false when already applied.
 * A transaction-level advisory lock serialises concurrent instances during startup.
 */
export async function runDataMigration(
    pool: Pool,
    id: string,
    fn: (client: PoolClient) => Promise<void>
): Promise<boolean> {
    await ensureSchemaMigrationsTable(pool);
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`schema_migration:${id}`]);
        const existing = await client.query('SELECT 1 FROM schema_migrations WHERE id = $1', [id]);
        if (existing.rows.length > 0) {
            await client.query('ROLLBACK');
            return false;
        }
        await fn(client);
        await client.query('INSERT INTO schema_migrations (id) VALUES ($1)', [id]);
        await client.query('COMMIT');
        return true;
    } catch (err) {
        await client.query('ROLLBACK').catch(() => { });
        throw err;
    } finally {
        client.release();
    }
}
