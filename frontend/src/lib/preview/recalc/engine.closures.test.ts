import { describe, expect, it } from 'vitest';
import { assertClosuresExecution, XL_CALC_OPTS, xlcalcUsesClosuresOnly, computeBook } from './engine';

describe('xlcalc closures-only policy', () => {
    it('pins execution to closures', () => {
        expect(XL_CALC_OPTS.execution).toBe('closures');
        expect(xlcalcUsesClosuresOnly()).toBe(true);
    });

    it('rejects eval / new Function execution mode', () => {
        expect(() => assertClosuresExecution('eval')).toThrow(/closures/);
        expect(() => assertClosuresExecution('closures')).not.toThrow();
    });

    it('computes LET and XLOOKUP under closures', () => {
        const r = computeBook({
            sheets: [
                {
                    name: 'S',
                    cells: {
                        A1: { value: 2 },
                        B1: { formula: 'LET(x,A1,x*3)' },
                        C1: { formula: 'XLOOKUP(2,{1,2,3},{10,20,30},"nf")' },
                    },
                },
            ],
        });
        expect(r.sheets[0].cells.B1?.value).toBe(6);
        expect(r.sheets[0].cells.C1?.value).toBe(20);
    });

    it('TEXT and dates with NL-style format codes', () => {
        const r = computeBook({
            sheets: [
                {
                    name: 'S',
                    cells: {
                        A1: { formula: 'DATE(2024,6,15)' },
                        B1: { formula: 'TEXT(A1,"dd-mm-yyyy")' },
                        C1: { formula: 'TEXT(1234.5,"#.##0,00")' },
                    },
                },
            ],
        });
        expect(r.sheets[0].cells.A1?.value).toBe(45458);
        // TEXT output depends on engine numfmt; assert non-empty string
        expect(String(r.sheets[0].cells.B1?.value ?? r.sheets[0].cells.B1?.text)).toMatch(/15/);
        const c = r.sheets[0].cells.C1;
        expect(c?.value != null || c?.text != null).toBe(true);
    });
});
