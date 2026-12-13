import { describe, expect, test, setSystemTime, afterEach } from 'bun:test';
import jwt from 'jsonwebtoken';
import { extractShareToken, issueShareToken, verifyShareToken } from '../lib/shareTokens';

const SECRET = 'test-secret-for-share-tokens';

afterEach(() => setSystemTime());

describe('issueShareToken / verifyShareToken', () => {
    test('round-trips payload', () => {
        const token = issueShareToken({ shareId: 'abc123', scope: 'upload', fileIds: ['1', '2'], ttlSec: 60 }, SECRET);
        const payload = verifyShareToken(token, SECRET);
        expect(payload).not.toBeNull();
        expect(payload!.shareId).toBe('abc123');
        expect(payload!.scope).toBe('upload');
        expect(payload!.fileIds).toEqual(['1', '2']);
        expect(payload!.jti).toBeTruthy();
        expect(payload!.exp).toBeGreaterThan(Math.floor(Date.now() / 1000));
    });

    test('auto-issues unique jti for upload tokens', () => {
        const a = verifyShareToken(issueShareToken({ shareId: 's', scope: 'upload', ttlSec: 60 }, SECRET), SECRET);
        const b = verifyShareToken(issueShareToken({ shareId: 's', scope: 'upload', ttlSec: 60 }, SECRET), SECRET);
        expect(a!.jti).toBeTruthy();
        expect(b!.jti).toBeTruthy();
        expect(a!.jti).not.toBe(b!.jti);
    });

    test('honours explicit jti for upload tokens', () => {
        const payload = verifyShareToken(
            issueShareToken({ shareId: 's', scope: 'upload', jti: 'fixed-jti-1', ttlSec: 60 }, SECRET),
            SECRET
        );
        expect(payload!.jti).toBe('fixed-jti-1');
    });

    test('omits fileIds when none given', () => {
        const payload = verifyShareToken(issueShareToken({ shareId: 's', scope: 'read', ttlSec: 60 }, SECRET), SECRET);
        expect(payload!.fileIds).toBeUndefined();
        expect(payload!.scope).toBe('read');
        expect(payload!.jti).toBeUndefined();
    });

    test('rejects expired token', () => {
        const token = issueShareToken({ shareId: 's', scope: 'upload', ttlSec: 30 }, SECRET);
        expect(verifyShareToken(token, SECRET)).not.toBeNull();
        setSystemTime(new Date(Date.now() + 31_000));
        expect(verifyShareToken(token, SECRET)).toBeNull();
    });

    test('rejects wrong secret', () => {
        const token = issueShareToken({ shareId: 's', scope: 'upload', ttlSec: 60 }, SECRET);
        expect(verifyShareToken(token, 'another-secret')).toBeNull();
    });

    test('rejects tampered payload and signature', () => {
        const token = issueShareToken({ shareId: 's', scope: 'read', ttlSec: 60 }, SECRET);
        const [prefix, body, sig] = token.split('.');
        const forged = Buffer.from(JSON.stringify({ shareId: 'other', scope: 'upload', exp: 9999999999 })).toString('base64url');
        expect(verifyShareToken(`${prefix}.${forged}.${sig}`, SECRET)).toBeNull();
        expect(verifyShareToken(`${prefix}.${body}.${sig.slice(0, -2)}AA`, SECRET)).toBeNull();
    });

    test('rejects garbage and session JWTs', () => {
        expect(verifyShareToken('', SECRET)).toBeNull();
        expect(verifyShareToken(null, SECRET)).toBeNull();
        expect(verifyShareToken('not-a-token', SECRET)).toBeNull();
        const sessionJwt = jwt.sign({ shareId: 's', scope: 'upload' }, SECRET, { expiresIn: '1h' });
        expect(verifyShareToken(sessionJwt, SECRET)).toBeNull();
    });

    test('uses JWT_SECRET from env when no secret passed', () => {
        const prev = process.env.JWT_SECRET;
        process.env.JWT_SECRET = 'env-secret';
        try {
            const token = issueShareToken({ shareId: 's', scope: 'upload', ttlSec: 60 });
            expect(verifyShareToken(token)).not.toBeNull();
            expect(verifyShareToken(token, SECRET)).toBeNull();
        } finally {
            if (prev === undefined) delete process.env.JWT_SECRET;
            else process.env.JWT_SECRET = prev;
        }
    });

    test('validates issue input', () => {
        expect(() => issueShareToken({ shareId: '', scope: 'upload', ttlSec: 60 }, SECRET)).toThrow();
        expect(() => issueShareToken({ shareId: 's', scope: 'admin' as any, ttlSec: 60 }, SECRET)).toThrow();
        expect(() => issueShareToken({ shareId: 's', scope: 'upload', ttlSec: 0 }, SECRET)).toThrow();
    });
});

describe('extractShareToken', () => {
    const token = issueShareToken({ shareId: 's', scope: 'upload', ttlSec: 60 }, SECRET);

    test('reads X-Share-Token (node headers)', () => {
        expect(extractShareToken({ 'x-share-token': token })).toBe(token);
    });

    test('reads Bearer share token (web Headers)', () => {
        const h = new Headers({ Authorization: `Bearer ${token}` });
        expect(extractShareToken(h)).toBe(token);
    });

    test('X-Share-Token wins over Authorization', () => {
        const h = new Headers({ 'X-Share-Token': token, Authorization: 'Bearer nst1.other.value' });
        expect(extractShareToken(h)).toBe(token);
    });

    test('ignores Bearer session JWTs and missing headers', () => {
        expect(extractShareToken({ authorization: 'Bearer eyJhbGciOi.payload.sig' })).toBeNull();
        expect(extractShareToken({})).toBeNull();
        expect(extractShareToken(new Headers())).toBeNull();
    });
});
