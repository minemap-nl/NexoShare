import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    canPrefetchSilurus,
    isFastConnectionForIdlePrefetch,
    isPreviewPrefetchAllowed,
    isSilurusExcelName,
    isSilurusWordName,
} from './prefetchSilurus';

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('prefetchSilurus helpers', () => {
    it('matches docx/docm only for Word', () => {
        expect(isSilurusWordName('a.docx')).toBe(true);
        expect(isSilurusWordName('a.DOCM')).toBe(true);
        expect(isSilurusWordName('a.doc')).toBe(false);
        expect(isSilurusWordName('a.pdf')).toBe(false);
    });

    it('matches xlsx/xlsm only for Excel Silurus', () => {
        expect(isSilurusExcelName('a.xlsx')).toBe(true);
        expect(isSilurusExcelName('a.XLSM')).toBe(true);
        expect(isSilurusExcelName('a.xls')).toBe(false);
        expect(isSilurusExcelName('a.csv')).toBe(false);
    });

    it('allows intent prefetch when saveData is off', () => {
        expect(isPreviewPrefetchAllowed()).toBe(true);
        expect(canPrefetchSilurus('intent')).toBe(true);
    });

    it('blocks all prefetch when saveData is on', () => {
        vi.stubGlobal('navigator', {
            connection: { saveData: true, effectiveType: '4g', downlink: 10 },
        });
        expect(canPrefetchSilurus('intent')).toBe(false);
        expect(canPrefetchSilurus('idle')).toBe(false);
    });

    it('blocks idle prefetch without navigator.connection (Safari)', () => {
        vi.stubGlobal('navigator', {});
        expect(isFastConnectionForIdlePrefetch()).toBe(false);
        expect(canPrefetchSilurus('idle')).toBe(false);
        expect(canPrefetchSilurus('intent')).toBe(true);
    });

    it('allows idle prefetch on fast 4g without saveData', () => {
        vi.stubGlobal('navigator', {
            connection: { saveData: false, effectiveType: '4g', downlink: 10 },
        });
        expect(canPrefetchSilurus('idle')).toBe(true);
    });

    it('blocks idle prefetch on slow-2g', () => {
        vi.stubGlobal('navigator', {
            connection: { saveData: false, effectiveType: '2g', downlink: 0.3 },
        });
        expect(canPrefetchSilurus('idle')).toBe(false);
    });
});
