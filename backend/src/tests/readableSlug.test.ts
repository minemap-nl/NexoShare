import { describe, expect, it } from 'bun:test';
import {
    generateReadableSlug,
    isValidSlug,
    normalizeSlugInput,
    READABLE_ADJECTIVES,
    READABLE_NOUNS,
    slugInvalidReason,
} from '../lib/readableSlug';

describe('normalizeSlugInput', () => {
    it('lowercases, strips accents and replaces spaces/underscores', () => {
        expect(normalizeSlugInput('Één Mooie_Wolk')).toBe('een-mooie-wolk');
    });

    it('removes invalid chars, collapses hyphens, trims edges', () => {
        expect(normalizeSlugInput('--hello!!  world--')).toBe('hello-world');
        expect(normalizeSlugInput('a---b')).toBe('a-b');
    });

    it('clamps to 64 chars without trailing hyphen', () => {
        const out = normalizeSlugInput('a'.repeat(63) + ' b');
        expect(out.length).toBeLessThanOrEqual(64);
        expect(out.endsWith('-')).toBe(false);
        expect(normalizeSlugInput('x'.repeat(100)).length).toBe(64);
    });
});

describe('isValidSlug', () => {
    it('accepts up to 64 chars', () => {
        expect(isValidSlug('a'.repeat(64))).toBe(true);
        expect(isValidSlug('a'.repeat(65))).toBe(false);
    });

    it('rejects reserved and malformed slugs', () => {
        expect(slugInvalidReason('api')).toBe('reserved');
        expect(isValidSlug('ab')).toBe(false);
        expect(isValidSlug('-abc')).toBe(false);
        expect(isValidSlug('abc-')).toBe(false);
    });
});

describe('generateReadableSlug', () => {
    it('has enough words', () => {
        expect(READABLE_ADJECTIVES.length).toBeGreaterThanOrEqual(20);
        expect(READABLE_NOUNS.length).toBeGreaterThanOrEqual(20);
    });

    it('always produces valid slugs', () => {
        for (let i = 0; i < 500; i++) {
            const slug = generateReadableSlug();
            expect(slug).toMatch(/^[a-z]+-[a-z]+-\d{2}$/);
            expect(isValidSlug(slug)).toBe(true);
        }
    });
});
