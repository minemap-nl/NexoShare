import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
    excelCellCapMessage,
    excelRowCapMessage,
    estimateXlsxExtent,
    estimateXlsxMaxRows,
} from './estimateXlsxRows';

describe('estimateXlsxExtent', () => {
    it('reads dimension rows/cols/cells from a small workbook', async () => {
        const wb = XLSX.utils.book_new();
        const rows = Array.from({ length: 50 }, (_, i) => [i + 1, `r${i + 1}`, 'c']);
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'S1');
        const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
        const ext = await estimateXlsxExtent(buf);
        expect(ext).not.toBeNull();
        expect(ext!.maxRows).toBeGreaterThanOrEqual(50);
        expect(ext!.maxCols).toBeGreaterThanOrEqual(3);
        expect(ext!.maxCells).toBeGreaterThanOrEqual(50 * 3);
        expect(await estimateXlsxMaxRows(buf)).toBe(ext!.maxRows);
    });

    it('formats row/cell cap messages', () => {
        expect(excelRowCapMessage(40_000, true)).toMatch(/on this device/);
        expect(excelCellCapMessage(500_000, true)).toMatch(/cells/);
        expect(excelCellCapMessage(2_000_000, false)).not.toMatch(/on this device/);
    });
});
