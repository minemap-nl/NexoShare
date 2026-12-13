/**
 * Self-hosted metric-compatible Office substitutes (Carlito ↔ Calibri, Caladea ↔ Cambria).
 * Never call googleFonts().
 */
import type { FontSource } from '@silurus/ooxml/docx';

let cached: FontSource | null = null;

function absoluteFontUrl(path: string): string {
    if (typeof window !== 'undefined' && window.location?.origin) {
        return new URL(path, window.location.origin).href;
    }
    return new URL(path, 'http://127.0.0.1').href;
}

/** Only Calibri/Cambria — we do not host Libre Franklin / Noto from officeFontSubstitutions. */
const OFFICE_FACE_SUBS = [
    { for: 'Calibri', use: 'Carlito' },
    { for: 'Cambria', use: 'Caladea' },
] as const;

export async function getSilurusOfficeFontSource(): Promise<FontSource> {
    if (cached) return cached;
    const { fontFiles } = await import('@silurus/ooxml/docx');
    cached = fontFiles({
        faces: [
            {
                family: 'Carlito',
                url: absoluteFontUrl('/fonts/carlito/Carlito-Regular.woff2'),
                weight: '400',
                style: 'normal',
            },
            {
                family: 'Carlito',
                url: absoluteFontUrl('/fonts/carlito/Carlito-Italic.woff2'),
                weight: '400',
                style: 'italic',
            },
            {
                family: 'Carlito',
                url: absoluteFontUrl('/fonts/carlito/Carlito-Bold.woff2'),
                weight: '700',
                style: 'normal',
            },
            {
                family: 'Carlito',
                url: absoluteFontUrl('/fonts/carlito/Carlito-BoldItalic.woff2'),
                weight: '700',
                style: 'italic',
            },
            {
                family: 'Caladea',
                url: absoluteFontUrl('/fonts/caladea/Caladea-Regular.ttf'),
                weight: '400',
                style: 'normal',
            },
            {
                family: 'Caladea',
                url: absoluteFontUrl('/fonts/caladea/Caladea-Italic.ttf'),
                weight: '400',
                style: 'italic',
            },
            {
                family: 'Caladea',
                url: absoluteFontUrl('/fonts/caladea/Caladea-Bold.ttf'),
                weight: '700',
                style: 'normal',
            },
            {
                family: 'Caladea',
                url: absoluteFontUrl('/fonts/caladea/Caladea-BoldItalic.ttf'),
                weight: '700',
                style: 'italic',
            },
        ],
        substitutions: [...OFFICE_FACE_SUBS],
    });
    return cached;
}
