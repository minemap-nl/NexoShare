import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import express from 'express';
import os from 'os';
import path from 'path';
import { promises as fs } from 'fs';
import type { AddressInfo } from 'net';
import { issueShareToken } from '../lib/shareTokens';
import { createTusServer, tusMiddleware, TUS_FILE_ID_HEADER, TUS_PATH } from '../lib/tusUpload';
import { initUploadPostProcess, waitForPostProcessIdle } from '../lib/uploadPostProcess';
import { DEFAULT_GUEST_BLOCKED_EXTENSIONS } from '../lib/uploadValidation';

const SECRET = 'tus-test-secret';
const b64 = (s: string) => Buffer.from(s).toString('base64');

let base = '';
let origin = '';
let root = '';
let httpServer: ReturnType<ReturnType<typeof express>['listen']>;
const files: any[] = [];
let jsonParserSawTus = false;

const shares: Record<string, any> = {
    open: {
        id: 'open',
        allow_recipient_uploads: true,
        expires_at: null,
        recipient_max_file_size: 1000,
        recipient_max_total: null,
    },
    closed: { id: 'closed', allow_recipient_uploads: false, expires_at: null },
    quota: {
        id: 'quota',
        allow_recipient_uploads: true,
        expires_at: null,
        recipient_max_file_size: null,
        recipient_max_total: 10,
    },
    expiring: {
        id: 'expiring',
        allow_recipient_uploads: true,
        expires_at: null as Date | null,
        recipient_max_file_size: null,
        recipient_max_total: null,
    },
};

const pool = {
    async query(text: string, params: any[] = []) {
        if (text.includes('FROM shares WHERE id = $1') && !text.includes('user_id')) {
            return { rows: shares[params[0]] ? [shares[params[0]]] : [] };
        }
        if (text.includes('SELECT COALESCE(SUM(size), 0) AS used FROM files')) {
            const used = files
                .filter((f) => {
                    if (f.share_id !== params[0] || f.uploaded_by_recipient !== true) return false;
                    const status = f.scan_status || 'clean';
                    return status !== 'infected' && status !== 'failed';
                })
                .reduce((acc, f) => acc + Number(f.size || 0), 0);
            return { rows: [{ used }] };
        }
        if (text.includes('FROM share_folders')) {
            return { rows: [] };
        }
        if (text.startsWith('INSERT INTO files')) {
            // folder insert: params [shareId, filename, original, size, mime, path, recipient, folderId, jti]
            // plain insert:  params [shareId, filename, original, size, mime, path, recipient, jti]
            const hasFolder = text.includes('folder_id');
            const row = {
                id: files.length + 1,
                share_id: params[0],
                filename: params[1],
                original_name: params[2],
                size: params[3],
                storage_path: params[5],
                scan_status: 'pending',
                uploaded_by_recipient: params[6],
                upload_token_jti: hasFolder ? params[8] : params[7],
            };
            files.push(row);
            return { rows: [{ id: row.id }] };
        }
        if (text.startsWith('DELETE FROM files WHERE id = $1')) {
            const idx = files.findIndex((r) => String(r.id) === String(params[0]));
            if (idx >= 0) files.splice(idx, 1);
            return { rows: [] };
        }
        if (text.startsWith('UPDATE files SET scan_status')) {
            const f = files.find((r) => String(r.id) === String(params[1]));
            if (f) f.scan_status = params[0];
            return { rows: [] };
        }
        if (text.includes('FROM files WHERE id = $1')) {
            return { rows: files.filter((r) => String(r.id) === String(params[0])) };
        }
        throw new Error(`unexpected query: ${text}`);
    },
};

beforeAll(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'nexo-tus-'));
    initUploadPostProcess(pool);
    const tus = createTusServer({
        pool,
        jwtSecret: SECRET,
        uploadDir: root,
        tusDir: path.join(root, 'temp', 'tus'),
        allowedOrigins: [],
        getMaxUploadBytes: async () => 10_000,
        sanitizeFilename: (n) => n,
        getUploadBlocklist: async (audience) =>
            audience === 'guest' ? [...DEFAULT_GUEST_BLOCKED_EXTENSIONS] : [],
    });
    const app = express();
    app.use(tusMiddleware(tus));
    app.use((req, _res, next) => {
        if (req.url.startsWith(TUS_PATH)) jsonParserSawTus = true;
        next();
    });
    app.use(express.json());
    httpServer = app.listen(0);
    origin = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
    base = `${origin}${TUS_PATH}`;
});

beforeEach(() => {
    files.length = 0;
    shares.expiring.expires_at = null;
    shares.expiring.allow_recipient_uploads = true;
});

afterAll(async () => {
    httpServer.close();
    await fs.rm(root, { recursive: true, force: true });
});

const create = (
    token: string | null,
    length: number,
    filename = 'hello.txt',
    extraMeta: Record<string, string> = {}
) => {
    const parts = [
        `filename ${b64(filename)}`,
        `filetype ${b64('text/plain')}`,
        ...Object.entries(extraMeta).map(([k, v]) => `${k} ${b64(v)}`),
    ];
    return fetch(base, {
        method: 'POST',
        headers: {
            'Tus-Resumable': '1.0.0',
            'Upload-Length': String(length),
            'Upload-Metadata': parts.join(','),
            ...(token ? { 'X-Share-Token': token } : {}),
        },
    });
};

/** Resolve relative TUS Location headers against the test origin. */
const absLocation = (location: string) =>
    location.startsWith('http') ? location : new URL(location, origin).toString();

const patch = (location: string, token: string, body: string) =>
    fetch(absLocation(location), {
        method: 'PATCH',
        headers: {
            'Tus-Resumable': '1.0.0',
            'Upload-Offset': '0',
            'Content-Type': 'application/offset+octet-stream',
            'X-Share-Token': token,
        },
        body,
    });

const head = (location: string, token: string) =>
    fetch(absLocation(location), {
        method: 'HEAD',
        headers: { 'Tus-Resumable': '1.0.0', 'X-Share-Token': token },
    });

describe('TUS mount', () => {
    test('rejects unauthenticated creation', async () => {
        const res = await create(null, 5);
        expect(res.status).toBe(401);
    });

    test('rejects read-scoped tokens and closed shares', async () => {
        const read = issueShareToken({ shareId: 'open', scope: 'read', ttlSec: 60 }, SECRET);
        expect((await create(read, 5)).status).toBe(401);
        const closed = issueShareToken({ shareId: 'closed', scope: 'upload', ttlSec: 60 }, SECRET);
        expect((await create(closed, 5)).status).toBe(403);
    });

    test('enforces recipient max file size', async () => {
        const token = issueShareToken({ shareId: 'open', scope: 'upload', ttlSec: 60 }, SECRET);
        expect((await create(token, 5000)).status).toBe(413);
    });

    test('rejects blocked guest extensions at create', async () => {
        const token = issueShareToken({ shareId: 'open', scope: 'upload', ttlSec: 60 }, SECRET);
        expect((await create(token, 5, 'malware.exe')).status).toBe(415);
        expect((await create(token, 5, 'shell.php')).status).toBe(415);
        expect((await create(token, 5, 'ok.txt', { relativePath: 'bin/evil.exe' })).status).toBe(415);
    });

    test('binds uploads to uploader jti — same share different guest cannot PATCH', async () => {
        const guestA = issueShareToken({ shareId: 'open', scope: 'upload', ttlSec: 60 }, SECRET);
        const guestB = issueShareToken({ shareId: 'open', scope: 'upload', ttlSec: 60 }, SECRET);
        const created = await create(guestA, 5);
        expect(created.status).toBe(201);
        const location = created.headers.get('location')!;

        expect((await head(location, guestB)).status).toBe(403);
        expect((await patch(location, guestB, 'hello')).status).toBe(403);

        const ok = await patch(location, guestA, 'hello');
        expect(ok.status).toBe(204);
        expect(files[0].upload_token_jti).toBeTruthy();
    });

    test('full upload: stores file as pending, post-process makes it clean, other shares are blocked', async () => {
        const token = issueShareToken({ shareId: 'open', scope: 'upload', ttlSec: 60 }, SECRET);
        const created = await create(token, 5);
        expect(created.status).toBe(201);
        const location = created.headers.get('location')!;
        expect(location).toContain(TUS_PATH);

        // Another share's token cannot touch this upload
        const other = issueShareToken({ shareId: 'closed', scope: 'upload', ttlSec: 60 }, SECRET);
        expect((await head(location, other)).status).toBe(403);

        const patched = await patch(location, token, 'hello');
        expect(patched.status).toBe(204);
        const fileId = patched.headers.get(TUS_FILE_ID_HEADER);
        expect(fileId).toBeTruthy();

        expect(files).toHaveLength(1);
        expect(files[0].share_id).toBe('open');
        expect(files[0].uploaded_by_recipient).toBe(true);
        expect(await fs.readFile(files[0].storage_path, 'utf8')).toBe('hello');

        await waitForPostProcessIdle();
        expect(files[0].scan_status).toBe('clean');
        expect(jsonParserSawTus).toBe(false);
    });

    test('rejects finish after share expires', async () => {
        const token = issueShareToken({ shareId: 'expiring', scope: 'upload', ttlSec: 60 }, SECRET);
        const created = await create(token, 5);
        expect(created.status).toBe(201);
        const location = created.headers.get('location')!;

        shares.expiring.expires_at = new Date(Date.now() - 1000);

        const patched = await patch(location, token, 'hello');
        expect(patched.status).toBe(410);
        expect(files).toHaveLength(0);
    });

    test('enforces recipient_max_total at finish (closes create-time race)', async () => {
        // Seed usage that already fills the quota after a concurrent create would have passed.
        files.push({
            id: 99,
            share_id: 'quota',
            size: 8,
            uploaded_by_recipient: true,
            scan_status: 'clean',
        });

        const token = issueShareToken({ shareId: 'quota', scope: 'upload', ttlSec: 60 }, SECRET);
        // Create would see used=8 + size=5 > 10 → 413 at create. Clear seed briefly to allow create.
        files.length = 0;
        const created = await create(token, 5);
        expect(created.status).toBe(201);
        const location = created.headers.get('location')!;

        // Another guest finishes first and fills quota before we PATCH.
        files.push({
            id: 100,
            share_id: 'quota',
            size: 8,
            uploaded_by_recipient: true,
            scan_status: 'clean',
        });

        const patched = await patch(location, token, 'hello');
        expect(patched.status).toBe(413);
        // Our file must not remain after quota rejection (post-insert rollback path or pre-insert reject).
        expect(files.filter((f) => f.id !== 100)).toHaveLength(0);
    });

    test('returns relative Location (no absolute host that client Forwarded headers could poison)', async () => {
        const token = issueShareToken({ shareId: 'open', scope: 'upload', ttlSec: 60 }, SECRET);
        const created = await fetch(base, {
            method: 'POST',
            headers: {
                'Tus-Resumable': '1.0.0',
                'Upload-Length': '5',
                'Upload-Metadata': `filename ${b64('hello.txt')},filetype ${b64('text/plain')}`,
                'X-Share-Token': token,
                'X-Forwarded-Host': 'evil.example',
                'X-Forwarded-Proto': 'https',
                Forwarded: 'host=evil.example;proto=https',
            },
        });
        expect(created.status).toBe(201);
        const location = created.headers.get('location') || '';
        expect(location).not.toContain('evil.example');
        expect(location.startsWith('http')).toBe(false);
        expect(location).toContain(TUS_PATH);
    });

    test('rejects finish when allow_recipient_uploads flipped off mid-upload', async () => {
        const token = issueShareToken({ shareId: 'expiring', scope: 'upload', ttlSec: 60 }, SECRET);
        const created = await create(token, 5);
        expect(created.status).toBe(201);
        const location = created.headers.get('location')!;
        shares.expiring.allow_recipient_uploads = false;
        expect((await patch(location, token, 'hello')).status).toBe(403);
        expect(files).toHaveLength(0);
    });

    test('infected/failed rows do not consume recipient_max_total', async () => {
        files.push({
            id: 200,
            share_id: 'quota',
            size: 9,
            uploaded_by_recipient: true,
            scan_status: 'infected',
        });
        const token = issueShareToken({ shareId: 'quota', scope: 'upload', ttlSec: 60 }, SECRET);
        const created = await create(token, 5);
        expect(created.status).toBe(201);
        const patched = await patch(created.headers.get('location')!, token, 'hello');
        expect(patched.status).toBe(204);
        // Post-process may flip pending→clean before we assert (race on fast CI).
        await waitForPostProcessIdle();
        expect(
            files.some(
                (f) =>
                    f.share_id === 'quota' &&
                    f.size === 5 &&
                    (f.scan_status === 'pending' || f.scan_status === 'clean')
            )
        ).toBe(true);
    });

    test('rejects >255-char filenames that could truncate into a blocked extension', async () => {
        const token = issueShareToken({ shareId: 'open', scope: 'upload', ttlSec: 60 }, SECRET);
        const crafted = `${'a'.repeat(251)}.exe.foo.txt`;
        expect((await create(token, 5, crafted)).status).toBe(400);
        expect(
            (await create(token, 5, 'ok.txt', { relativePath: `sub/${crafted}` })).status
        ).toBe(400);
        expect(files).toHaveLength(0);
    });

    test('handles 0-byte POST upload with 201 + Location + fileId and cleans tus store', async () => {
        const token = issueShareToken({ shareId: 'open', scope: 'upload', ttlSec: 60 }, SECRET);
        const res = await create(token, 0, 'empty.txt');
        expect(res.status).toBe(201);
        const location = res.headers.get('location') || '';
        expect(location).toContain(TUS_PATH);
        const tusId = location.split('/').pop()!;
        const fileId = res.headers.get(TUS_FILE_ID_HEADER);
        expect(fileId).toBeTruthy();
        expect(files).toHaveLength(1);
        expect(files[0].original_name).toBe('empty.txt');
        expect(files[0].size).toBe(0);
        expect((await fs.readFile(files[0].storage_path)).length).toBe(0);

        // Allow POST_FINISH deferred cleanup to finish and verify this upload's tus files are removed.
        await new Promise((r) => setTimeout(r, 30));
        const tusEntries = await fs.readdir(path.join(root, 'temp', 'tus'));
        expect(tusEntries).not.toContain(tusId);
        expect(tusEntries).not.toContain(`${tusId}.json`);
    });

    test('handles Creation-With-Upload POST with 201 + Location + fileId and cleans tus store', async () => {
        const token = issueShareToken({ shareId: 'open', scope: 'upload', ttlSec: 60 }, SECRET);
        const res = await fetch(base, {
            method: 'POST',
            headers: {
                'Tus-Resumable': '1.0.0',
                'Upload-Length': '5',
                'Content-Type': 'application/offset+octet-stream',
                'Upload-Metadata': `filename ${b64('inline.txt')},filetype ${b64('text/plain')}`,
                'X-Share-Token': token,
            },
            body: 'hello',
        });
        expect(res.status).toBe(201);
        const location = res.headers.get('location') || '';
        expect(location).toContain(TUS_PATH);
        const tusId = location.split('/').pop()!;
        expect(res.headers.get(TUS_FILE_ID_HEADER)).toBeTruthy();
        expect(files).toHaveLength(1);
        expect(await fs.readFile(files[0].storage_path, 'utf8')).toBe('hello');

        await new Promise((r) => setTimeout(r, 30));
        const tusEntries = await fs.readdir(path.join(root, 'temp', 'tus'));
        expect(tusEntries).not.toContain(tusId);
        expect(tusEntries).not.toContain(`${tusId}.json`);
    });
});
