import { afterEach, describe, expect, it, vi } from 'vitest';
import { getExcelPreviewLimits, isMobilePreviewSurface } from './excelLimits';
import { PREVIEW_MAX_BYTES } from './caps';

describe('excelLimits', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('desktop uses PREVIEW_MAX_BYTES.excel and higher row/cell/heap caps', () => {
        vi.stubGlobal('window', {
            matchMedia: () => ({ matches: false }),
        });
        expect(isMobilePreviewSurface()).toBe(false);
        const lim = getExcelPreviewLimits();
        expect(lim.mobile).toBe(false);
        expect(lim.maxBytes).toBe(PREVIEW_MAX_BYTES.excel);
        expect(lim.maxRows).toBe(120_000);
        expect(lim.maxCols).toBe(512);
        expect(lim.maxCells).toBe(2_000_000);
        expect(lim.heapCapMb).toBe(512);
    });

    it('coarse pointer ⇒ mobile-stricter caps including cells', () => {
        vi.stubGlobal('window', {
            matchMedia: (q: string) => ({
                matches: q.includes('pointer: coarse'),
            }),
        });
        expect(isMobilePreviewSurface()).toBe(true);
        const lim = getExcelPreviewLimits();
        expect(lim.mobile).toBe(true);
        expect(lim.maxBytes).toBe(10 * 1024 * 1024);
        expect(lim.maxRows).toBe(40_000);
        expect(lim.maxCols).toBe(128);
        expect(lim.maxCells).toBe(500_000);
        expect(lim.heapCapMb).toBe(220);
        expect(lim.sheetJsRowLimit).toBe(2_000);
    });
});
