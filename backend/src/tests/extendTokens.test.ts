import { describe, expect, test } from 'bun:test';
import {
    computeExtendedExpiry,
    hashExtendToken,
    issueExtendToken,
    verifyExtendToken,
} from '../lib/extendTokens';

describe('extendTokens', () => {
    test('issue + verify round-trip', () => {
        const issued = issueExtendToken(60_000);
        expect(issued.token.length).toBeGreaterThan(20);
        expect(issued.tokenHash).toBe(hashExtendToken(issued.token));
        expect(verifyExtendToken(issued.token, issued.tokenHash)).toBe(true);
        expect(verifyExtendToken('wrong', issued.tokenHash)).toBe(false);
        expect(verifyExtendToken(issued.token, 'deadbeef')).toBe(false);
    });

    test('computeExtendedExpiry extends from future expiry', () => {
        const future = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
        const next = computeExtendedExpiry(future, 7);
        expect(next.getTime()).toBeGreaterThan(future.getTime());
        expect(next.getTime() - future.getTime()).toBeCloseTo(7 * 24 * 60 * 60 * 1000, -3);
    });

    test('computeExtendedExpiry extends from now when already expired', () => {
        const past = new Date(Date.now() - 60_000);
        const before = Date.now();
        const next = computeExtendedExpiry(past, 7);
        expect(next.getTime()).toBeGreaterThanOrEqual(before + 7 * 24 * 60 * 60 * 1000 - 1000);
    });
});
