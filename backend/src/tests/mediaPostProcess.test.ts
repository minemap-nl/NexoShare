import { describe, expect, test } from 'bun:test';
import { createMediaPostProcessor } from '../lib/mediaPostProcess';

function pool(row: any) {
    return {
        async query() {
            return { rows: row ? [row] : [] };
        },
    };
}
const file = { id: 1, storage_path: '/nonexistent/x.bin', mime_type: 'application/octet-stream', size: 3 };

describe('createMediaPostProcessor', () => {
    test('clean when no scan configured and file is not an image', async () => {
        const p = createMediaPostProcessor({ pool: pool({ share_id: 's', original_name: 'a.bin', uploaded_by_recipient: false, strip_exif: false }), uploadDir: '/up' });
        expect(await p(file)).toBe('clean');
    });
    test('missing row → failed', async () => {
        const p = createMediaPostProcessor({ pool: pool(null), uploadDir: '/up' });
        expect(await p(file)).toBe('failed');
    });
    test('scan virus → infected, other scan error → failed (fail-closed)', async () => {
        const row = { share_id: 's', original_name: 'a.bin', uploaded_by_recipient: true, strip_exif: false };
        const infected = createMediaPostProcessor({
            pool: pool(row), uploadDir: '/up',
            scan: async () => { throw new Error('Virus detected in a.bin! Upload refused.'); },
        });
        expect(await infected(file)).toBe('infected');
        const offline = createMediaPostProcessor({
            pool: pool(row), uploadDir: '/up',
            scan: async ({ recipient }) => { expect(recipient).toBe(true); throw new Error('Security error: Virus scanner is unavailable.'); },
        });
        expect(await offline(file)).toBe('failed');
    });
});
