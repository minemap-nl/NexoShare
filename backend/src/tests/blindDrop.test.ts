import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'fs';
import path from 'path';
import {
    BLIND_DROP_DENIED_ROUTES,
    BLIND_DROP_GUEST_ROUTES,
    denyBlindDropPublic,
    isBlindDropShare,
    shouldDenyBlindDropAccess,
} from '../lib/blindDrop';
import { LiveRequiredError, assertLiveOrDraft, resolveCapabilityPatch } from '../lib/shareMutationPolicy';
import { CapabilityMutexError } from '../lib/shareCapabilities';

function fakeRes() {
    const out: { status?: number; body?: unknown; kind?: 'send' | 'json' } = {};
    const res: any = {
        status(code: number) { out.status = code; return res; },
        send(body: unknown) { out.body = body; out.kind = 'send'; return res; },
        json(body: unknown) { out.body = body; out.kind = 'json'; return res; },
    };
    return { res, out };
}

describe('isBlindDropShare', () => {
    test('allow_recipient_uploads marks a blind drop', () => {
        expect(isBlindDropShare({ allow_recipient_uploads: true })).toBe(true);
        expect(isBlindDropShare({ allow_recipient_uploads: false })).toBe(false);
        expect(isBlindDropShare({ is_live: true })).toBe(false);
        expect(isBlindDropShare(null)).toBe(false);
        expect(isBlindDropShare(undefined)).toBe(false);
    });
});

describe('shouldDenyBlindDropAccess', () => {
    test('denies non-owners on blind drops only', () => {
        expect(shouldDenyBlindDropAccess({ allow_recipient_uploads: true }, false)).toBe(true);
        expect(shouldDenyBlindDropAccess({ allow_recipient_uploads: true }, true)).toBe(false);
        expect(shouldDenyBlindDropAccess({ allow_recipient_uploads: false }, false)).toBe(false);
    });
});

describe('denyBlindDropPublic', () => {
    test('403 text by default', () => {
        const { res, out } = fakeRes();
        denyBlindDropPublic(res);
        expect(out).toEqual({ status: 403, body: 'Forbidden', kind: 'send' });
    });

    test('403 json on request', () => {
        const { res, out } = fakeRes();
        denyBlindDropPublic(res, 'json');
        expect(out).toEqual({ status: 403, body: { error: 'Forbidden' }, kind: 'json' });
    });
});

describe('blind drop route surface (documentation + wiring)', () => {
    const src = readFileSync(path.join(__dirname, '..', 'index.ts'), 'utf8');

    test('every denied content route is documented', () => {
        const joined = BLIND_DROP_DENIED_ROUTES.join('\n');
        for (const needle of [
            '/api/public/shares/:id',
            '/api/shares/:id/files/:fileId',
            '/preview-file/:fileId',
            '/api/ui/payload',
            '/thumbnail',
            '/api/shares/:id/download',
        ]) {
            expect(joined).toContain(needle);
        }
    });

    test('guest upload routes stay documented as open', () => {
        const joined = BLIND_DROP_GUEST_ROUTES.join('\n');
        expect(joined).toContain('upload-token');
        expect(joined).toContain('/api/uploads/:fileId/status');
        expect(joined).toContain('/api/uploads/tus');
    });

    test('file handler (files/:fileId, preview-file, ui/payload) and zip download deny non-owners', () => {
        const handlerStart = src.indexOf('const shareFileHandler');
        const handlerEnd = src.indexOf("apiRouter.post('/ui/payload'");
        const handler = src.slice(handlerStart, handlerEnd);
        expect(handler).toContain('isBlindDropShare(shareInfo.rows[0])');
        expect(handler).toContain('denyBlindDropPublic(res)');

        const zipStart = src.indexOf("apiRouter.get('/shares/:id/download'");
        const zip = src.slice(zipStart, zipStart + 2500);
        expect(zip).toContain('isBlindDropShare(share)');
        expect(zip).toContain('denyBlindDropPublic(res)');
    });

    test('thumbnail route keeps its blind-drop 403', () => {
        const start = src.indexOf("'/shares/:id/files/:fileId/thumbnail'");
        expect(src.slice(start, start + 2500)).toContain("if (share.allow_recipient_uploads) return res.status(403)");
    });

    test('public share payload never lists recipient files', () => {
        const start = src.indexOf("apiRouter.get('/public/shares/:id'");
        const block = src.slice(start, start + 3500);
        expect(block).toContain('allowRecipientUploads: true');
        expect(block).toContain('files: []');
    });

    test('owner reverse zip never uses prezip', () => {
        const start = src.indexOf("apiRouter.get('/reverse/:id/download'");
        const end = src.indexOf('const publicLimiter');
        expect(src.slice(start, end)).not.toContain('tryStreamPrezip');
    });

    test('owner reverse zip sanitizes entry paths like outbound zip', () => {
        const start = src.indexOf("apiRouter.get('/reverse/:id/download'");
        const end = src.indexOf('const publicLimiter');
        const block = src.slice(start, end);
        expect(block).toContain('sanitizeZipEntryPath');
        expect(block).toContain('resolveVirtualFilePath');
        expect(block).toContain('uniqueZipEntryName');
        expect(block).toContain("scan_status = 'clean'");
        expect(block).not.toMatch(/archive\.file\([^)]*original_name\)/);
    });

    test('owner reverse file list excludes infected/failed scans', () => {
        const start = src.indexOf("apiRouter.get('/reverse/:id/files'");
        const block = src.slice(start, start + 1200);
        expect(block).toContain("scan_status = 'clean'");
    });

    test('folder delete preserves blind-drop shares when emptied', () => {
        const start = src.indexOf("apiRouter.delete('/shares/:id/folder'");
        const end = src.indexOf("apiRouter.get('/reverse/:id/download'");
        const block = src.slice(start, end > start ? end : start + 8000);
        expect(block).toContain('isBlindDropShare');
        expect(block).toContain('count === 0 && !blindDrop');
    });

    test('upload status uses canAccessUploadStatus (no share-wide recipient bypass)', () => {
        const start = src.indexOf("apiRouter.get('/uploads/:fileId/status'");
        const block = src.slice(start, start + 1500);
        expect(block).toContain('canAccessUploadStatus');
        expect(block).not.toContain('uploaded_by_recipient === true');
    });

    test('ui/payload caps in-memory reads', () => {
        expect(src).toContain('UI_PAYLOAD_MAX_BYTES');
        expect(src).toContain('File too large for inline preview');
    });

    test('authenticateToken requires numeric user id', () => {
        const start = src.indexOf('const authenticateToken');
        const block = src.slice(start, start + 1200);
        expect(block).toContain("typeof id !== 'number'");
    });

    test('recipient notify is deferred to scan-complete handler', () => {
        expect(src).toContain('setUploadScanCompleteHandler');
        const commitStart = src.indexOf('tusShareCommitHooks.onShareFileCommitted');
        const commitBlock = src.slice(commitStart, commitStart + 1200);
        expect(commitBlock).not.toContain('recipient_upload');
    });

    test('guest upload endpoints are not gated by the blind-drop deny', () => {
        const tokenStart = src.indexOf("apiRouter.post('/public/shares/:id/upload-token'");
        const tokenBlock = src.slice(tokenStart, tokenStart + 2500);
        expect(tokenBlock).not.toContain('denyBlindDropPublic');
    });
});

describe('assertLiveOrDraft', () => {
    test('live shares always pass', () => {
        expect(() => assertLiveOrDraft({ is_live: true }, { allowDraft: false })).not.toThrow();
    });
    test('drafts pass only when allowed', () => {
        expect(() => assertLiveOrDraft({ is_live: false }, { allowDraft: true })).not.toThrow();
        expect(() => assertLiveOrDraft({ is_live: false }, { allowDraft: false })).toThrow(LiveRequiredError);
        expect(() => assertLiveOrDraft(null, { allowDraft: false })).toThrow(LiveRequiredError);
    });
});

describe('resolveCapabilityPatch', () => {
    test('sets and clears is_live', () => {
        expect(resolveCapabilityPatch({ is_live: false, allow_recipient_uploads: false }, { is_live: true }))
            .toEqual({ is_live: true, allow_recipient_uploads: false });
        expect(resolveCapabilityPatch({ is_live: true, allow_recipient_uploads: false }, { is_live: false }).is_live).toBe(false);
    });
    test('empty patch keeps current flags', () => {
        expect(resolveCapabilityPatch({ is_live: true, allow_recipient_uploads: false }, {}).is_live).toBe(true);
    });
    test('rejects is_live on a blind drop (mutex)', () => {
        expect(() => resolveCapabilityPatch({ is_live: false, allow_recipient_uploads: true }, { is_live: true }))
            .toThrow(CapabilityMutexError);
    });
    test('rejects non-boolean is_live', () => {
        expect(() => resolveCapabilityPatch({}, { is_live: 'yes' })).toThrow('is_live must be a boolean');
    });
});
