import { describe, expect, it } from 'vitest';
import { normalizeSlugInput, normalizeSlugWhileTyping } from './slug';

describe('normalizeSlugInput', () => {
    it('lowercases, strips accents, converts spaces/underscores', () => {
        expect(normalizeSlugInput('Één Mooie_Wolk')).toBe('een-mooie-wolk');
    });

    it('removes invalid chars, collapses and trims hyphens', () => {
        expect(normalizeSlugInput('--hello!!  world--')).toBe('hello-world');
        expect(normalizeSlugInput('a---b')).toBe('a-b');
    });

    it('clamps to 64 chars', () => {
        expect(normalizeSlugInput('x'.repeat(100)).length).toBe(64);
    });
});

describe('normalizeSlugWhileTyping', () => {
    it('keeps a single trailing hyphen while typing', () => {
        expect(normalizeSlugWhileTyping('my link ')).toBe('my-link-');
        expect(normalizeSlugWhileTyping('my-')).toBe('my-');
        expect(normalizeSlugWhileTyping('-')).toBe('');
    });
});
