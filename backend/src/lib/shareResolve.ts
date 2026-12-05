/**
 * Public id resolution for unified shares (Fase 4A).
 *
 * Reverse shares were migrated into `shares`. When a reverse id collided with an existing share id,
 * the migrated share received a new id and the old id was recorded in `share_id_aliases`.
 */

/** Minimal query surface (pg Pool / PoolClient / test double). */
export interface Queryable {
    query(text: string, params?: any[]): Promise<{ rows: any[] }>;
}

/**
 * Canonical share id for a public id: a real `shares.id` wins, otherwise `share_id_aliases`.
 * Returns null when neither exists.
 */
export async function resolveShareId(db: Queryable, id: string): Promise<string | null> {
    if (!id) return null;
    const direct = await db.query('SELECT id FROM shares WHERE id = $1', [id]);
    if (direct.rows.length > 0) return String(direct.rows[0].id);
    const alias = await db.query('SELECT share_id FROM share_id_aliases WHERE alias_id = $1', [id]);
    if (alias.rows.length > 0) return String(alias.rows[0].share_id);
    return null;
}

/**
 * Canonical id of a share that accepts recipient uploads (old `/r/:id` semantics).
 * A share that already allows uploads under this id wins; otherwise the alias is followed
 * (so an old `/r/<collided-id>` reaches the migrated reverse share, not the unrelated share with that id).
 */
export async function resolveReverseShareId(db: Queryable, id: string): Promise<string | null> {
    if (!id) return null;
    const direct = await db.query(
        'SELECT id FROM shares WHERE id = $1 AND allow_recipient_uploads = TRUE',
        [id]
    );
    if (direct.rows.length > 0) return String(direct.rows[0].id);
    const alias = await db.query(
        `SELECT a.share_id FROM share_id_aliases a
         JOIN shares s ON s.id = a.share_id
         WHERE a.alias_id = $1 AND s.allow_recipient_uploads = TRUE`,
        [id]
    );
    if (alias.rows.length > 0) return String(alias.rows[0].share_id);
    return null;
}
