import { describe, expect, test } from 'bun:test';
import {
    mapReverseShareId,
    migrateReverseSharesToShares,
    generateCollisionShareId,
} from '../lib/reverseMigration';
import { resolveShareId, resolveReverseShareId, type Queryable } from '../lib/shareResolve';

type Row = Record<string, any>;

/** Tiny in-memory double that understands just the statements used by the migration/resolvers. */
function createFakeDb(seed: { shares?: Row[]; reverse?: Row[]; files?: Row[]; aliases?: Row[] }) {
    const state = {
        shares: [...(seed.shares ?? [])],
        reverse: [...(seed.reverse ?? [])],
        files: [...(seed.files ?? [])],
        aliases: [...(seed.aliases ?? [])],
    };
    const db: Queryable = {
        async query(text: string, params: any[] = []) {
            const sql = text.replace(/\s+/g, ' ').trim();
            if (sql.startsWith('SELECT id, user_id, name, max_size')) return { rows: [...state.reverse] };
            if (sql.startsWith('SELECT alias_id FROM share_id_aliases')) return { rows: state.aliases.map((a) => ({ alias_id: a.alias_id })) };
            if (sql.startsWith('SELECT 1 FROM shares WHERE id = $1')) {
                return { rows: state.shares.filter((s) => s.id === params[0]).map(() => ({ '?column?': 1 })) };
            }
            if (sql.startsWith('SELECT id FROM shares WHERE id = $1 AND allow_recipient_uploads = TRUE')) {
                return { rows: state.shares.filter((s) => s.id === params[0] && s.allow_recipient_uploads === true).map((s) => ({ id: s.id })) };
            }
            if (sql.startsWith('SELECT id FROM shares WHERE id = $1')) {
                return { rows: state.shares.filter((s) => s.id === params[0]).map((s) => ({ id: s.id })) };
            }
            if (sql.startsWith('SELECT share_id FROM share_id_aliases WHERE alias_id = $1')) {
                return { rows: state.aliases.filter((a) => a.alias_id === params[0]).map((a) => ({ share_id: a.share_id })) };
            }
            if (sql.startsWith('SELECT a.share_id FROM share_id_aliases a')) {
                const alias = state.aliases.find((a) => a.alias_id === params[0]);
                const target = alias && state.shares.find((s) => s.id === alias.share_id && s.allow_recipient_uploads === true);
                return { rows: target ? [{ share_id: target.id }] : [] };
            }
            if (sql.startsWith('INSERT INTO shares')) {
                const [id, user_id, name, password_hash, expires_at, recipient_max_total, notify_email, thank_you_message] = params;
                state.shares.push({
                    id, user_id, name, password_hash, expires_at, recipient_max_total, notify_email, thank_you_message,
                    allow_recipient_uploads: true, is_live: false, zip_status: 'none',
                });
                return { rows: [] };
            }
            if (sql.startsWith('INSERT INTO share_id_aliases')) {
                const [alias_id, share_id] = params;
                state.aliases = state.aliases.filter((a) => a.alias_id !== alias_id);
                state.aliases.push({ alias_id, share_id });
                return { rows: [] };
            }
            if (sql.startsWith('UPDATE files SET share_id')) {
                const [shareId, oldId] = params;
                for (const f of state.files) {
                    if (f.reverse_share_id === oldId) {
                        f.share_id = shareId;
                        f.reverse_share_id = null;
                        f.uploaded_by_recipient = true;
                    }
                }
                return { rows: [] };
            }
            if (sql.startsWith('DELETE FROM reverse_shares WHERE id = $1')) {
                state.reverse = state.reverse.filter((r) => r.id !== params[0]);
                return { rows: [] };
            }
            throw new Error(`Unhandled SQL in fake db: ${sql}`);
        },
    };
    return { db, state };
}

describe('mapReverseShareId', () => {
    test('keeps the reverse id when no share uses it', async () => {
        const out = await mapReverseShareId('abc', async () => false);
        expect(out).toEqual({ shareId: 'abc', aliasId: null });
    });

    test('generates a new id and alias on collision', async () => {
        const taken = new Set(['abc']);
        const out = await mapReverseShareId('abc', async (id) => taken.has(id), new Set(), () => 'deadbeefdeadbeef');
        expect(out).toEqual({ shareId: 'deadbeefdeadbeef', aliasId: 'abc' });
    });

    test('retries when the generated id is also taken or reserved', async () => {
        const taken = new Set(['abc', 'first']);
        const reserved = new Set(['second']);
        const ids = ['first', 'second', 'thirdthirdthird'];
        let i = 0;
        const out = await mapReverseShareId('abc', async (id) => taken.has(id), reserved, () => ids[i++]);
        expect(out.shareId).toBe('thirdthirdthird');
        expect(out.aliasId).toBe('abc');
    });

    test('throws when no free id can be found', async () => {
        await expect(
            mapReverseShareId('abc', async () => true, new Set(), () => 'x', 3)
        ).rejects.toThrow(/collision-free/);
    });

    test('generated ids are at least 12 hex chars', () => {
        expect(generateCollisionShareId()).toMatch(/^[0-9a-f]{12,}$/);
    });
});

describe('migrateReverseSharesToShares', () => {
    const reverseRow = (id: string, extra: Row = {}) => ({
        id, user_id: 7, name: `Reverse ${id}`, max_size: 1000, expires_at: null,
        password_hash: null, notify_email: true, thank_you_message: 'Thanks', created_at: null, ...extra,
    });

    test('migrates rows, reassigns files and empties reverse_shares', async () => {
        const { db, state } = createFakeDb({
            reverse: [reverseRow('rev-one')],
            files: [{ id: 1, share_id: null, reverse_share_id: 'rev-one' }],
        });
        const res = await migrateReverseSharesToShares(db);
        expect(res.migrated).toBe(1);
        expect(res.aliases).toEqual([]);
        expect(state.reverse).toHaveLength(0);
        const share = state.shares.find((s) => s.id === 'rev-one')!;
        expect(share.allow_recipient_uploads).toBe(true);
        expect(share.is_live).toBe(false);
        expect(share.recipient_max_total).toBe(1000);
        expect(share.thank_you_message).toBe('Thanks');
        expect(share.notify_email).toBe(true);
        expect(state.files[0]).toMatchObject({ share_id: 'rev-one', reverse_share_id: null, uploaded_by_recipient: true });
    });

    test('collision creates a new id plus alias and moves the files there', async () => {
        const { db, state } = createFakeDb({
            shares: [{ id: 'clash', user_id: 1, allow_recipient_uploads: false }],
            reverse: [reverseRow('clash')],
            files: [{ id: 1, share_id: null, reverse_share_id: 'clash' }],
        });
        const res = await migrateReverseSharesToShares(db, { generateId: () => 'aaaaaaaaaaaaaaaa' });
        expect(res.aliases).toEqual([{ aliasId: 'clash', shareId: 'aaaaaaaaaaaaaaaa' }]);
        // original share untouched
        expect(state.shares.find((s) => s.id === 'clash')!.allow_recipient_uploads).toBe(false);
        expect(state.shares.find((s) => s.id === 'aaaaaaaaaaaaaaaa')!.allow_recipient_uploads).toBe(true);
        expect(state.files[0].share_id).toBe('aaaaaaaaaaaaaaaa');
        expect(state.aliases).toEqual([{ alias_id: 'clash', share_id: 'aaaaaaaaaaaaaaaa' }]);
    });

    test('is a no-op when there are no reverse shares', async () => {
        const { db, state } = createFakeDb({});
        const res = await migrateReverseSharesToShares(db);
        expect(res).toEqual({ migrated: 0, aliases: [] });
        expect(state.shares).toHaveLength(0);
    });
});

describe('resolveShareId / resolveReverseShareId', () => {
    const seed = {
        shares: [
            { id: 'plain', allow_recipient_uploads: false },
            { id: 'newid', allow_recipient_uploads: true },
        ],
        aliases: [{ alias_id: 'old', share_id: 'newid' }, { alias_id: 'plain', share_id: 'newid' }],
    };

    test('real share id wins over alias', async () => {
        const { db } = createFakeDb(seed);
        expect(await resolveShareId(db, 'plain')).toBe('plain');
    });

    test('falls back to alias, then null', async () => {
        const { db } = createFakeDb(seed);
        expect(await resolveShareId(db, 'old')).toBe('newid');
        expect(await resolveShareId(db, 'nope')).toBeNull();
    });

    test('reverse resolution follows alias when the direct share is not a reverse share', async () => {
        const { db } = createFakeDb(seed);
        expect(await resolveReverseShareId(db, 'plain')).toBe('newid');
        expect(await resolveReverseShareId(db, 'newid')).toBe('newid');
        expect(await resolveReverseShareId(db, 'old')).toBe('newid');
        expect(await resolveReverseShareId(db, 'nope')).toBeNull();
    });
});
