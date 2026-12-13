import crypto from 'crypto';

/**
 * Short-lived, scoped share tokens (HMAC-SHA256, no external deps).
 *
 * Wire format: `nst1.<base64url(payload JSON)>.<base64url(hmac)>`
 * The `nst1` prefix keeps these distinct from session JWTs, and the HMAC key is
 * derived from JWT_SECRET with a domain-separation label, so a session JWT can
 * never be replayed as a share token (or vice versa).
 */

export type ShareTokenScope = 'upload' | 'read';

export type ShareTokenPayload = {
    shareId: string;
    scope: ShareTokenScope;
    fileIds?: string[];
    /**
     * Unique id for this token instance. Auto-set for upload-scoped tokens so
     * TUS sessions and scan-status polls bind to one guest, not the whole share.
     */
    jti?: string;
    /** Expiry, unix seconds. */
    exp: number;
};

export type IssueShareTokenInput = {
    shareId: string;
    scope: ShareTokenScope;
    fileIds?: string[];
    /** Optional; upload tokens always get a jti (generated when omitted). */
    jti?: string;
    ttlSec: number;
};

const TOKEN_PREFIX = 'nst1';
const KEY_LABEL = 'nexoshare:share-token:v1';

function resolveSecret(secret?: string): string {
    const s = secret ?? process.env.JWT_SECRET;
    if (!s) throw new Error('JWT_SECRET is required to sign share tokens');
    return s;
}

function deriveKey(secret: string): Buffer {
    return crypto.createHmac('sha256', secret).update(KEY_LABEL).digest();
}

function sign(body: string, secret: string): string {
    return crypto.createHmac('sha256', deriveKey(secret)).update(`${TOKEN_PREFIX}.${body}`).digest('base64url');
}

function isScope(v: unknown): v is ShareTokenScope {
    return v === 'upload' || v === 'read';
}

/** Issue a signed share token. `secret` defaults to process.env.JWT_SECRET. */
export function issueShareToken(input: IssueShareTokenInput, secret?: string): string {
    if (!input.shareId || typeof input.shareId !== 'string') throw new Error('shareId is required');
    if (!isScope(input.scope)) throw new Error('Invalid share token scope');
    if (!Number.isFinite(input.ttlSec) || input.ttlSec <= 0) throw new Error('ttlSec must be positive');

    const payload: ShareTokenPayload = {
        shareId: input.shareId,
        scope: input.scope,
        exp: Math.floor(Date.now() / 1000) + Math.floor(input.ttlSec),
    };
    if (input.fileIds && input.fileIds.length > 0) payload.fileIds = input.fileIds.map(String);
    if (input.scope === 'upload') {
        const jti = input.jti?.trim() || crypto.randomBytes(16).toString('hex');
        if (!jti || jti.length > 64) throw new Error('jti must be 1–64 characters');
        payload.jti = jti;
    } else if (input.jti?.trim()) {
        payload.jti = input.jti.trim().slice(0, 64);
    }

    const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    return `${TOKEN_PREFIX}.${body}.${sign(body, resolveSecret(secret))}`;
}

/** Verify signature + expiry. Returns the payload, or null for anything invalid. */
export function verifyShareToken(token: string | null | undefined, secret?: string): ShareTokenPayload | null {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) return null;
    const [, body, sig] = parts;

    let expected: string;
    try {
        expected = sign(body, resolveSecret(secret));
    } catch {
        return null;
    }
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    let payload: any;
    try {
        payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
        return null;
    }
    if (!payload || typeof payload !== 'object') return null;
    if (typeof payload.shareId !== 'string' || !payload.shareId) return null;
    if (!isScope(payload.scope)) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= Math.floor(Date.now() / 1000)) return null;
    if (payload.fileIds !== undefined) {
        if (!Array.isArray(payload.fileIds) || !payload.fileIds.every((x: unknown) => typeof x === 'string')) return null;
    }
    if (payload.jti !== undefined) {
        if (typeof payload.jti !== 'string' || !payload.jti || payload.jti.length > 64) return null;
    }
    // Upload tokens minted before jti existed are rejected so status/TUS cannot fall back to share-wide access.
    if (payload.scope === 'upload' && !payload.jti) return null;
    return payload as ShareTokenPayload;
}

type HeaderBag = Headers | Record<string, string | string[] | undefined> | { get(name: string): string | null };

function readHeader(headers: HeaderBag, name: string): string | undefined {
    if (typeof (headers as any).get === 'function') {
        return (headers as { get(name: string): string | null }).get(name) ?? undefined;
    }
    const raw = (headers as Record<string, string | string[] | undefined>)[name.toLowerCase()];
    return Array.isArray(raw) ? raw[0] : raw;
}

/**
 * Extract a share token from `X-Share-Token` or `Authorization: Bearer <token>`.
 * Works with Node IncomingHttpHeaders and web `Headers`. Only returns values that
 * look like share tokens, so a Bearer session JWT is not mistaken for one.
 */
export function extractShareToken(headers: HeaderBag): string | null {
    const explicit = readHeader(headers, 'x-share-token')?.trim();
    if (explicit) return explicit;
    const auth = readHeader(headers, 'authorization')?.trim();
    if (auth) {
        const m = /^Bearer\s+(\S+)$/i.exec(auth);
        if (m && m[1].startsWith(`${TOKEN_PREFIX}.`)) return m[1];
    }
    return null;
}
