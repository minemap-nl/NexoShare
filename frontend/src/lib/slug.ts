export const SLUG_MIN_LENGTH = 3;
export const SLUG_MAX_LENGTH = 64;

/**
 * Mirrors backend `normalizeSlugInput`: lowercase, strip accents (NFKD),
 * spaces/underscores -> '-', drop invalid chars, collapse '--', trim hyphens, clamp to 64.
 */
export function normalizeSlugInput(raw: string): string {
    if (typeof raw !== 'string') return '';
    let s = raw
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[\s_]+/g, '-')
        .replace(/[^a-z0-9-]/g, '')
        .replace(/-{2,}/g, '-')
        .replace(/^-+|-+$/g, '');
    if (s.length > SLUG_MAX_LENGTH) {
        s = s.slice(0, SLUG_MAX_LENGTH).replace(/-+$/g, '');
    }
    return s;
}

/**
 * Live-typing variant: normalizes like `normalizeSlugInput` but keeps a single trailing hyphen
 * so users can type "my-link" (the hyphen is only trimmed on blur / submit).
 */
export function normalizeSlugWhileTyping(raw: string): string {
    const trailing = /[\s_-]$/.test(raw);
    const base = normalizeSlugInput(raw);
    if (trailing && base && base.length < SLUG_MAX_LENGTH) return `${base}-`;
    return base;
}
