import { describe, expect, it } from 'vitest';
import { normalizeExcelFormula } from './normalizeFormula';

describe('normalizeExcelFormula', () => {
    it('strips _xlfn. and _xlpm.', () => {
        expect(normalizeExcelFormula('_xlfn.LET(_xlpm.x,2,_xlpm.x*3)')).toBe('LET(x,2,x*3)');
        expect(normalizeExcelFormula('=_xlfn.XLOOKUP(A1,B:B,C:C)')).toBe('XLOOKUP(A1,B:B,C:C)');
    });
});
