import type { PreviewEngineKind } from './types';
import { getPreviewKind, type PreviewKind } from '../previewFileType';

/**
 * Per-type byte caps checked BEFORE downloading remote preview bytes.
 * Tuned for client-side WASM/DOM viewers (not one global 20 MB).
 * Server `/ui/payload` remains an independent hard ceiling for JSON base64 paths.
 */
export const PREVIEW_MAX_BYTES: Record<PreviewEngineKind, number> = {
    image: 40 * 1024 * 1024,
    video: 200 * 1024 * 1024,
    audio: 80 * 1024 * 1024,
    pdf: 25 * 1024 * 1024,
    html: 5 * 1024 * 1024,
    text: 2 * 1024 * 1024,
    /** Cap checked before fetch; Silurus resourceLimits use the same ceiling. */
    word: 20 * 1024 * 1024,
    excel: 25 * 1024 * 1024,
    powerpoint: 40 * 1024 * 1024,
    archive: 80 * 1024 * 1024,
};

/** Archive listing / extraction (ZIP today; RAR/7z later). */
export const ARCHIVE_MAX_ENTRIES = 400;
export const ARCHIVE_MAX_ENTRY_UNCOMPRESSED = 40 * 1024 * 1024;
/** Total uncompressed bytes across extracted entries (solid archives). */
export const ARCHIVE_MAX_TOTAL_UNCOMPRESSED = 120 * 1024 * 1024;

export function previewKindToEngineKind(kind: PreviewKind): PreviewEngineKind | null {
    switch (kind) {
        case 'image':
        case 'video':
        case 'audio':
        case 'pdf':
        case 'html':
        case 'text':
        case 'excel':
        case 'word':
        case 'powerpoint':
        case 'archive':
            return kind;
        default:
            return null;
    }
}

export function maxBytesForFileName(fileName: string, mimeType?: string): number | null {
    const engine = previewKindToEngineKind(getPreviewKind(fileName, mimeType));
    return engine ? PREVIEW_MAX_BYTES[engine] : null;
}

export function formatCapBytes(n: number): string {
    if (n >= 1024 * 1024) return `${Math.round(n / (1024 * 1024))} MB`;
    if (n >= 1024) return `${Math.round(n / 1024)} KB`;
    return `${n} B`;
}
