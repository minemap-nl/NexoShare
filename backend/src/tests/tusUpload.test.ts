import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import express from 'express';
import os from 'os';
import path from 'path';
import { promises as fs } from 'fs';
import type { AddressInfo } from 'net';
import { issueShareToken } from '../lib/shareTokens';
import { createTusServer, tusMiddleware, TUS_FILE_ID_HEADER, TUS_PATH } from '../lib/tusUpload';
import { initUploadPostProcess, waitForPostProcessIdle } from '../lib/uploadPostProcess';

const SECRET = 'tus-test-secret';
const b64 = (s: string) => Buffer.from(s).toString('base64');

let base = '';
let root = '';
let httpServer: ReturnType<ReturnType<typeof express>['listen']>;
const files: any[] = [];
let jsonParserSawTus = false;

const shares: Record<string, any> = {
    open: { id: 'open', allow_recipient_uploads: true, expires_at: null, recipient_max_file_size: 1000, recipient_max_total: null },
    closed: { id: 'closed', allow_recipient_uploads: false, expires_at: null },
};

const pool = {
    async query(text: string, params: any[] = []) {
        if (text.includes('FROM shares WHERE id = $1') && !text.includes('user_id')) {
            return { rows: shares[params[0]] ? [shares[params[0]]] : [] };
        }
        if (text.startsWith('INSERT INTO files')) {
            const row = { id: files.length + 1, share_id: params[0], filename: params[1], storage_path: params[5], scan_status: 'pending', uploaded_by_recipient: params[6] };
            files.push(row);
            return { rows: [{ id: row.id }] };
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
    });
    const app = express();
    app.use(tusMiddleware(tus));
    app.use((req, _res, next) => {
        if (req.url.startsWith(TUS_PATH)) jsonParserSawTus = true;
        next();
    });
    app.use(express.json());
    httpServer = app.listen(0);
    base = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}${TUS_PATH}`;
});

afterAll(async () => {
    httpServer.close();
    await fs.rm(root, { recursive: true, force: true });
});

const create = (token: string | null, length: number, filename = 'hello.txt') =>
    fetch(base, {
        method: 'POST',
        headers: {
            'Tus-Resumable': '1.0.0',
            'Upload-Length': String(length),
            'Upload-Metadata': `filename ${b64(filename)},filetype ${b64('text/plain')}`,
            ...(token ? { 'X-Share-Token': token } : {}),
        },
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

    test('full upload: stores file as pending, post-process makes it clean, other shares are blocked', async () => {
        const token = issueShareToken({ shareId: 'open', scope: 'upload', ttlSec: 60 }, SECRET);
        const created = await create(token, 5);
        expect(created.status).toBe(201);
        const location = created.headers.get('location')!;
        expect(location).toContain(TUS_PATH);

        // Another share's token cannot touch this upload
        const other = issueShareToken({ shareId: 'closed', scope: 'upload', ttlSec: 60 }, SECRET);
        const denied = await fetch(location, { method: 'HEAD', headers: { 'Tus-Resumable': '1.0.0', 'X-Share-Token': other } });
        expect(denied.status).toBe(403);

        const patched = await fetch(location, {
            method: 'PATCH',
            headers: {
                'Tus-Resumable': '1.0.0',
                'Upload-Offset': '0',
                'Content-Type': 'application/offset+octet-stream',
                'X-Share-Token': token,
            },
            body: 'hello',
        });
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
});
