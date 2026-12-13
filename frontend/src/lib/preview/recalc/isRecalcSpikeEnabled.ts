/**
 * Excel browser recalc is part of the product build.
 * `VITE_EXCEL_RECALC` is forced to `1` in Dockerfile / CI; this always returns true
 * so a misconfigured env cannot ship a build without recalc.
 */
export function isExcelRecalcSpikeEnabled(): boolean {
    return true;
}
