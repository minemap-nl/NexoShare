import path from 'path';

/**
 * Content types that may be rendered inline (Content-Disposition: inline).
 * Everything else (SVG, HTML, XML, Office, unknown...) is always served as an attachment.
 */
const INLINE_EXACT = new Set<string>([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'application/pdf',
    'video/mp4',
    'video/webm',
]);

/** Never inline, even if someone adds a broader prefix rule later. */
const NEVER_INLINE_EXACT = new Set<string>([
    'image/svg+xml',
    'text/html',
    'application/xhtml+xml',
    'application/xml',
    'text/xml',
    'application/javascript',
    'text/javascript',
]);

/** Extension → content type used for inline serving (client-supplied mime_type is NOT trusted). */
const EXT_TO_INLINE_MIME: Record<string, string> = {
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.flac': 'audio/flac',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.oga': 'audio/ogg',
    '.ogg': 'audio/ogg',
    '.opus': 'audio/ogg',
};

export function isInlineSafeMime(mime: string | null | undefined): boolean {
    if (!mime) return false;
    const m = mime.split(';')[0].trim().toLowerCase();
    if (NEVER_INLINE_EXACT.has(m) || m.endsWith('+xml')) return false;
    if (INLINE_EXACT.has(m)) return true;
    return m.startsWith('audio/');
}

/** Returns the content type to serve inline for this file name, or null → force attachment. */
export function getInlineContentType(fileName: string | null | undefined): string | null {
    if (!fileName) return null;
    const mime = EXT_TO_INLINE_MIME[path.extname(fileName).toLowerCase()];
    return mime && isInlineSafeMime(mime) ? mime : null;
}

/** Streamable media that supports Range requests inline. */
export function isRangeStreamableMime(mime: string | null | undefined): boolean {
    if (!mime) return false;
    return mime.startsWith('video/') || mime.startsWith('audio/');
}

export type ViewModeFile = { mime_type?: string | null };

export const AUTO_GALLERY_THRESHOLD = 0.8;

/** Gallery when more than 80% of files are image/* or video/*; empty shares stay a list. */
export function computeAutoViewMode(files: ViewModeFile[]): 'list' | 'gallery' {
    if (!files.length) return 'list';
    const media = files.filter((f) => {
        const m = (f.mime_type || '').toLowerCase();
        return m.startsWith('image/') || m.startsWith('video/');
    }).length;
    return media / files.length > AUTO_GALLERY_THRESHOLD ? 'gallery' : 'list';
}

export function resolveEffectiveViewMode(
    viewMode: string | null | undefined,
    files: ViewModeFile[]
): 'list' | 'gallery' {
    if (viewMode === 'gallery') return 'gallery';
    if (viewMode === 'list') return 'list';
    return computeAutoViewMode(files);
}
