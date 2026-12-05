/**
 * Soft-expiry extend tokens: random opaque tokens stored as SHA-256 hashes.
 * GET never mutates; only a verified POST extends the share.
 */

import crypto from 'node:crypto';

const TOKEN_BYTES = 32;
const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days to click the email link

export type IssuedExtendToken = {
    /** Raw token for the email/URL (never store this). */
    token: string;
    /** Hex SHA-256 hash for DB storage. */
    tokenHash: string;
    expiresAt: Date;
};

export function hashExtendToken(token: string): string {
    return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Issue a new extend token. Caller persists `tokenHash` + `expiresAt`. */
export function issueExtendToken(ttlMs: number = DEFAULT_TTL_MS): IssuedExtendToken {
    const token = crypto.randomBytes(TOKEN_BYTES).toString('base64url');
    return {
        token,
        tokenHash: hashExtendToken(token),
        expiresAt: new Date(Date.now() + ttlMs),
    };
}

/** Constant-time compare of a presented token against a stored hash. */
export function verifyExtendToken(token: string | null | undefined, storedHash: string | null | undefined): boolean {
    if (!token || !storedHash || typeof token !== 'string' || typeof storedHash !== 'string') return false;
    const presented = Buffer.from(hashExtendToken(token), 'utf8');
    const expected = Buffer.from(storedHash, 'utf8');
    if (presented.length !== expected.length) return false;
    return crypto.timingSafeEqual(presented, expected);
}

/** Default extension: +7 days from max(now, current expires_at). */
export function computeExtendedExpiry(currentExpiresAt: Date | string | null | undefined, extendDays = 7): Date {
    const now = Date.now();
    const currentMs = currentExpiresAt ? new Date(currentExpiresAt).getTime() : now;
    const base = Number.isFinite(currentMs) && currentMs > now ? currentMs : now;
    return new Date(base + extendDays * 24 * 60 * 60 * 1000);
}
