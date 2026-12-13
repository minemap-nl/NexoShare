import { cellRef } from './colRef';

/** Silurus `CellAddress` is 1-based (row 1 = Excel row 1, col 1 = column A). */
export function silurusAddressToA1(addr: { row: number; col: number }): string {
    const row = Number(addr.row);
    const col = Number(addr.col);
    if (!Number.isFinite(row) || !Number.isFinite(col) || row < 1 || col < 1) {
        throw new Error(`Invalid Silurus address ${JSON.stringify(addr)}`);
    }
    return cellRef(row, col - 1);
}

export function parseSilurusSelection(sel: unknown): { row: number; col: number } | null {
    if (!sel || typeof sel !== 'object') return null;
    const active = (sel as { activeCell?: { row?: number; col?: number } }).activeCell;
    if (!active) return null;
    const row = Number(active.row);
    const col = Number(active.col);
    if (!Number.isFinite(row) || !Number.isFinite(col)) return null;
    return { row, col };
}
