/**
 * OOXML stores newer functions as `_xlfn.NAME` and LET locals as `_xlpm.name`.
 * xlcalc does not accept those prefixes — strip before compute.
 */
export function normalizeExcelFormula(formula: string): string {
    let s = formula.trim();
    if (s.startsWith('=')) s = s.slice(1);
    // Case-insensitive replace of _xlfn. and _xlpm.
    s = s.replace(/_xlfn\./gi, '');
    s = s.replace(/_xlpm\./gi, '');
    return s;
}
