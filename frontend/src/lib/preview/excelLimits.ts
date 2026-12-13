import { PREVIEW_MAX_BYTES } from './caps';

/**
 * Mobile-stricter XLSX caps from measured ~350–370 MB JS heap peak on a ~15.6 MB / 100k-row book
 * (production build). Coarse pointer / narrow viewport ⇒ lower byte, row, cell, and heap ceilings.
 *
 * ## Documented production values
 *
 * | Limit | Desktop | Mobile |
 * |-------|--------:|-------:|
 * | maxBytes | 25 MB (`PREVIEW_MAX_BYTES.excel`) | 10 MB |
 * | maxRows | 120_000 | 40_000 |
 * | maxCols | 512 | 128 |
 * | maxCells (rows×cols estimate) | 2_000_000 | 500_000 |
 * | heapCapMb | 512 | 220 |
 * | sheetJsRowLimit | 5_000 | 2_000 |
 *
 * Heap cap enforcement: `performance.memory.usedJSHeapSize` (Chromium only). Safari/iOS does not
 * expose it — the heap check is skipped. On iPhone the enforceable guards are therefore
 * **byte + row + cell caps** (plus OS jetsam if the tab still OOMs).
 */
export type ExcelPreviewLimits = {
    maxBytes: number;
    maxRows: number;
    /** Soft column ceiling used with dimension estimates. */
    maxCols: number;
    /** rows × cols from sheet dimension (or Silurus maxCells). */
    maxCells: number;
    heapCapMb: number;
    sheetJsRowLimit: number;
    mobile: boolean;
};

export function isMobilePreviewSurface(): boolean {
    if (typeof window === 'undefined') return false;
    try {
        if (window.matchMedia('(pointer: coarse)').matches) return true;
        if (window.matchMedia('(max-width: 768px)').matches) return true;
    } catch {
        /* ignore */
    }
    return false;
}

export function getExcelPreviewLimits(): ExcelPreviewLimits {
    if (isMobilePreviewSurface()) {
        return {
            // ~10 MB ≈ ~40k rows at the measured density; keeps peak heap nearer ~150–200 MB.
            maxBytes: 10 * 1024 * 1024,
            maxRows: 40_000,
            maxCols: 128,
            maxCells: 500_000,
            heapCapMb: 220,
            sheetJsRowLimit: 2_000,
            mobile: true,
        };
    }
    return {
        maxBytes: PREVIEW_MAX_BYTES.excel,
        maxRows: 120_000,
        maxCols: 512,
        maxCells: 2_000_000,
        heapCapMb: 512,
        sheetJsRowLimit: 5_000,
        mobile: false,
    };
}
