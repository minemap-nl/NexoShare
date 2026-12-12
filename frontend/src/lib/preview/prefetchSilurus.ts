/**
 * Prefetch Silurus DOCX entry (+ transitive WASM).
 *
 * - Intent (hover / touchstart on preview control): allow unless Save-Data.
 * - Idle (share listing): only when Network Information API reports a fast link
 *   and Save-Data is off. Safari / browsers without `navigator.connection`:
 *   **no idle prefetch**.
 */

let inflight: Promise<unknown> | null = null;
let done = false;

type NetInfo = {
    saveData?: boolean;
    effectiveType?: string;
    downlink?: number;
};

function getConnection(): NetInfo | undefined {
    if (typeof navigator === 'undefined') return undefined;
    return (navigator as Navigator & { connection?: NetInfo }).connection;
}

/** Save-Data / data-saver must never prefetch. */
export function isSaveDataEnabled(): boolean {
    return !!getConnection()?.saveData;
}

/**
 * Fast enough for idle prefetch. Requires Network Information API.
 * Treat 4g / wifi-like effectiveType, or downlink ≥ 1.5 Mbps, as fast.
 */
export function isFastConnectionForIdlePrefetch(): boolean {
    const conn = getConnection();
    if (!conn) return false; // Safari / no API → no idle prefetch
    if (conn.saveData) return false;
    const t = (conn.effectiveType || '').toLowerCase();
    if (t === '4g' || t === 'wifi') return true;
    if (typeof conn.downlink === 'number' && conn.downlink >= 1.5) return true;
    return false;
}

export type PrefetchReason = 'intent' | 'idle';

export function canPrefetchSilurus(reason: PrefetchReason): boolean {
    if (typeof navigator === 'undefined') return false;
    if (isSaveDataEnabled()) return false;
    if (reason === 'intent') return true;
    return isFastConnectionForIdlePrefetch();
}

/** @deprecated use canPrefetchSilurus('intent') — kept for older tests */
export function isPreviewPrefetchAllowed(): boolean {
    return canPrefetchSilurus('intent');
}

/** True when filename looks like a modern Word package we would preview with Silurus. */
export function isSilurusWordName(fileName: string): boolean {
    return /\.(docx|docm)$/i.test(fileName);
}

/** Modern Excel packages handled by Silurus (not .xls/.ods/.csv). */
export function isSilurusExcelName(fileName: string): boolean {
    return /\.(xlsx|xlsm)$/i.test(fileName);
}

/** Modern PowerPoint packages handled by Silurus. */
export function isSilurusPptxName(fileName: string): boolean {
    return /\.pptx$/i.test(fileName);
}

export function isSilurusOfficeName(fileName: string): boolean {
    return isSilurusWordName(fileName) || isSilurusExcelName(fileName) || isSilurusPptxName(fileName);
}

/**
 * Fire-and-forget dynamic import of `@silurus/ooxml/docx`.
 */
export function prefetchSilurusDocx(reason: PrefetchReason = 'intent'): void {
    if (done || inflight || !canPrefetchSilurus(reason)) return;
    inflight = import('@silurus/ooxml/docx')
        .then(() => {
            done = true;
        })
        .catch((err) => {
            console.warn('[prefetchSilurusDocx]', err);
        })
        .finally(() => {
            inflight = null;
        });
}

let xlsxInflight: Promise<unknown> | null = null;
let xlsxDone = false;

/** Fire-and-forget dynamic import of `@silurus/ooxml/xlsx`. */
export function prefetchSilurusXlsx(reason: PrefetchReason = 'intent'): void {
    if (xlsxDone || xlsxInflight || !canPrefetchSilurus(reason)) return;
    xlsxInflight = import('@silurus/ooxml/xlsx')
        .then(() => {
            xlsxDone = true;
        })
        .catch((err) => {
            console.warn('[prefetchSilurusXlsx]', err);
        })
        .finally(() => {
            xlsxInflight = null;
        });
}

let pptxInflight: Promise<unknown> | null = null;
let pptxDone = false;

/** Fire-and-forget dynamic import of `@silurus/ooxml/pptx`. */
export function prefetchSilurusPptx(reason: PrefetchReason = 'intent'): void {
    if (pptxDone || pptxInflight || !canPrefetchSilurus(reason)) return;
    pptxInflight = import('@silurus/ooxml/pptx')
        .then(() => {
            pptxDone = true;
        })
        .catch((err) => {
            console.warn('[prefetchSilurusPptx]', err);
        })
        .finally(() => {
            pptxInflight = null;
        });
}

/** Prefetch the Silurus package matching the Office filename. */
export function prefetchSilurusForName(fileName: string, reason: PrefetchReason = 'intent'): void {
    if (isSilurusWordName(fileName)) prefetchSilurusDocx(reason);
    if (isSilurusExcelName(fileName)) prefetchSilurusXlsx(reason);
    if (isSilurusPptxName(fileName)) prefetchSilurusPptx(reason);
}

/** Bind hover + touchstart prefetch to a preview control for a Word file name. */
export function bindWordPreviewPrefetch(
    el: HTMLElement | null,
    fileName: string
): () => void {
    if (!el || !isSilurusWordName(fileName)) return () => undefined;
    const run = () => prefetchSilurusDocx('intent');
    el.addEventListener('pointerenter', run, { passive: true });
    el.addEventListener('touchstart', run, { passive: true });
    return () => {
        el.removeEventListener('pointerenter', run);
        el.removeEventListener('touchstart', run);
    };
}
