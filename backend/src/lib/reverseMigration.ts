import { randomBytes } from 'crypto';
import type { Queryable } from './shareResolve';

export const REVERSE_TO_SHARES_MIGRATION_ID = '2026_reverse_to_shares';

export type ReverseMigrationResult = {
    migrated: number;
    aliases: { aliasId: string; shareId: string }[];
};

/** 16 hex chars (64 bits) — above the 12+ hex requirement. */
export function generateCollisionShareId(): string {
    return randomBytes(8).toString('hex');
}

/**
 * Collision mapping: the reverse id is kept when no share uses it; otherwise a fresh id is drawn
 * (skipping `reserved` ids and ids already present in `shares`) and the old id becomes the alias.
 */
export async function mapReverseShareId(
    reverseId: string,
    existsInShares: (id: string) => Promise<boolean>,
    reserved: ReadonlySet<string> = new Set(),
    generateId: () => string = generateCollisionShareId,
    maxAttempts = 20
): Promise<{ shareId: string; aliasId: string | null }> {
    if (!(await existsInShares(reverseId))) return { shareId: reverseId, aliasId: null };
    for (let i = 0; i < maxAttempts; i++) {
        const candidate = generateId();
        if (candidate === reverseId || reserved.has(candidate)) continue;
        if (await existsInShares(candidate)) continue;
        return { shareId: candidate, aliasId: reverseId };
    }
    throw new Error(`Could not allocate a collision-free share id for reverse share ${reverseId}`);
}

/**
 * Moves every `reverse_shares` row into `shares` (allow_recipient_uploads = TRUE), reassigns its files
 * and drops the reverse row. Must run inside a transaction (see runDataMigration).
 */
export async function migrateReverseSharesToShares(
    client: Queryable,
    opts: { generateId?: () => string } = {}
): Promise<ReverseMigrationResult> {
    const result: ReverseMigrationResult = { migrated: 0, aliases: [] };

    const reverse = await client.query(
        `SELECT id, user_id, name, max_size, expires_at, password_hash, notify_email, thank_you_message, created_at
         FROM reverse_shares ORDER BY created_at ASC NULLS LAST, id ASC`
    );
    if (reverse.rows.length === 0) return result;

    // Never hand out a generated id that equals another reverse id or an existing alias.
    const reserved = new Set<string>();
    for (const r of reverse.rows) reserved.add(String(r.id));
    const aliasRows = await client.query('SELECT alias_id FROM share_id_aliases');
    for (const a of aliasRows.rows) reserved.add(String(a.alias_id));

    const existsInShares = async (id: string) =>
        (await client.query('SELECT 1 FROM shares WHERE id = $1', [id])).rows.length > 0;

    for (const row of reverse.rows) {
        const oldId = String(row.id);
        const { shareId, aliasId } = await mapReverseShareId(oldId, existsInShares, reserved, opts.generateId);
        reserved.add(shareId);

        await client.query(
            `INSERT INTO shares
                (id, user_id, name, password_hash, expires_at, allow_recipient_uploads, is_live,
                 recipient_max_total, notify_email, thank_you_message, zip_status, created_at)
             VALUES ($1, $2, $3, $4, $5, TRUE, FALSE, $6, $7, $8, 'none', COALESCE($9, NOW()))`,
            [
                shareId,
                row.user_id,
                row.name,
                row.password_hash,
                row.expires_at,
                row.max_size,
                row.notify_email === true,
                row.thank_you_message ?? null,
                row.created_at ?? null,
            ]
        );

        if (aliasId) {
            await client.query(
                `INSERT INTO share_id_aliases (alias_id, share_id) VALUES ($1, $2)
                 ON CONFLICT (alias_id) DO UPDATE SET share_id = EXCLUDED.share_id`,
                [aliasId, shareId]
            );
            result.aliases.push({ aliasId, shareId });
        }

        await client.query(
            `UPDATE files SET share_id = $1, reverse_share_id = NULL, uploaded_by_recipient = TRUE
             WHERE reverse_share_id = $2`,
            [shareId, oldId]
        );
        await client.query('DELETE FROM reverse_shares WHERE id = $1', [oldId]);
        result.migrated++;
    }

    return result;
}
