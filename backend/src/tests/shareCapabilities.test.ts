import { describe, expect, test } from 'bun:test';
import {
    assertCapabilityMutex,
    CapabilityMutexError,
    isBlindDropShare,
    isReverseShare,
} from '../lib/shareCapabilities';

describe('isReverseShare', () => {
    test('true only when recipient uploads are allowed', () => {
        expect(isReverseShare({ allow_recipient_uploads: true })).toBe(true);
        expect(isReverseShare({ allow_recipient_uploads: false })).toBe(false);
        expect(isReverseShare({})).toBe(false);
        expect(isReverseShare(null)).toBe(false);
    });
});

describe('assertCapabilityMutex', () => {
    test('rejects live share that allows recipient uploads', () => {
        expect(() => assertCapabilityMutex({ is_live: true, allow_recipient_uploads: true })).toThrow(
            CapabilityMutexError
        );
    });

    test('allows every other combination', () => {
        expect(() => assertCapabilityMutex({ is_live: true, allow_recipient_uploads: false })).not.toThrow();
        expect(() => assertCapabilityMutex({ is_live: false, allow_recipient_uploads: true })).not.toThrow();
        expect(() => assertCapabilityMutex({ is_live: false, allow_recipient_uploads: false })).not.toThrow();
        expect(() => assertCapabilityMutex({})).not.toThrow();
        expect(() => assertCapabilityMutex(undefined)).not.toThrow();
    });
});

describe('isBlindDropShare', () => {
    test('any share with recipient uploads is a blind drop', () => {
        expect(isBlindDropShare({ allow_recipient_uploads: true, is_live: false })).toBe(true);
        expect(isBlindDropShare({ allow_recipient_uploads: true })).toBe(true);
    });

    test('regular and live-only shares are not blind drops', () => {
        expect(isBlindDropShare({ allow_recipient_uploads: false })).toBe(false);
        expect(isBlindDropShare({ is_live: true })).toBe(false);
        expect(isBlindDropShare(null)).toBe(false);
    });
});
