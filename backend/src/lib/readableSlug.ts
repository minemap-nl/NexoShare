import crypto from 'crypto';

export const SLUG_MIN_LENGTH = 3;
export const SLUG_MAX_LENGTH = 64;

export const RESERVED_SLUGS = [
    'embed', 'extend', 'tus', 'health', 'assets', 'u',
    'api', 'admin', 'config', 's', 'r', 'login', 'reset-password',
];

export type SlugInvalidReason = 'too_short' | 'too_long' | 'reserved' | 'invalid_chars' | 'invalid_edges';

/** Returns a reason when the slug is not acceptable, otherwise null. */
export function slugInvalidReason(slug: string): SlugInvalidReason | null {
    if (!slug || typeof slug !== 'string') return 'too_short';
    if (slug.length < SLUG_MIN_LENGTH) return 'too_short';
    if (slug.length > SLUG_MAX_LENGTH) return 'too_long';
    if (RESERVED_SLUGS.includes(slug.toLowerCase())) return 'reserved';
    if (!/^[a-zA-Z0-9-_]+$/.test(slug)) return 'invalid_chars';
    if (/^[-_]|[-_]$/.test(slug)) return 'invalid_edges';
    if (/[-_]{2,}/.test(slug)) return 'invalid_edges';
    return null;
}

export function isValidSlug(slug: string): boolean {
    return slugInvalidReason(slug) === null;
}

export const SLUG_REASON_MESSAGES: Record<SlugInvalidReason | 'taken', string> = {
    too_short: `Link must be at least ${SLUG_MIN_LENGTH} characters.`,
    too_long: `Link may be at most ${SLUG_MAX_LENGTH} characters.`,
    reserved: 'This link is reserved.',
    invalid_chars: 'Link may only contain letters, numbers and hyphens.',
    invalid_edges: 'Link cannot start/end with a hyphen or contain double hyphens.',
    taken: 'Link is already in use.',
};

/**
 * Lowercase, strip accents, spaces/underscores -> '-', drop invalid chars,
 * collapse repeated hyphens, trim hyphens, clamp to 64 chars.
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

export const READABLE_ADJECTIVES = [
    'quiet', 'swift', 'bright', 'calm', 'bold', 'brave', 'clever', 'cosy', 'crisp', 'eager',
    'fresh', 'gentle', 'happy', 'jolly', 'kind', 'lucky', 'merry', 'noble', 'proud', 'rapid',
    'sunny', 'tidy', 'warm', 'wild', 'witty', 'zesty', 'stille', 'snelle', 'slimme', 'vrolijke',
];

export const READABLE_NOUNS = [
    'cloud', 'river', 'forest', 'meadow', 'harbor', 'island', 'lantern', 'mountain', 'ocean', 'pebble',
    'rocket', 'sparrow', 'tulip', 'valley', 'windmill', 'anchor', 'breeze', 'canal', 'dune', 'falcon',
    'garden', 'horizon', 'kite', 'lighthouse', 'maple', 'otter', 'prairie', 'sunrise', 'wolk', 'molen',
];

function pick<T>(list: readonly T[]): T {
    return list[crypto.randomInt(list.length)];
}

/** e.g. `quiet-cloud-42`. */
export function generateReadableSlug(): string {
    const num = crypto.randomInt(10, 100);
    return `${pick(READABLE_ADJECTIVES)}-${pick(READABLE_NOUNS)}-${num}`;
}
