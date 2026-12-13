import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { openRecalcFromBytes, bytesAfterSessionEdit } from './openRecalc';

function bookBytes(cachedOut: number, sheetName = 'Blad1'): ArrayBuffer {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
        ['in', 'out'],
        [2, cachedOut],
    ]);
    ws['B2'] = { t: 'n', v: cachedOut, f: 'A2*3' };
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    return XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
}

describe('openRecalcFromBytes', () => {
    it('enables edit when self-check matches', async () => {
        const opened = await openRecalcFromBytes(bookBytes(6));
        expect(opened.mode).toBe('edit');
        expect(opened.session).not.toBeNull();
    });

    it('stays readonly when cached value disagrees', async () => {
        const opened = await openRecalcFromBytes(bookBytes(999));
        expect(opened.mode).toBe('readonly');
        expect(opened.reason).toBe('self_check');
    });

    it('recalculates after input edit and patches bytes', async () => {
        const opened = await openRecalcFromBytes(bookBytes(6));
        expect(opened.mode).toBe('edit');
        const next = await bytesAfterSessionEdit(opened, 'Blad1', 'A2', 5);
        expect('bytes' in next).toBe(true);
        if ('bytes' in next) {
            expect(next.bytes.byteLength).toBeGreaterThan(100);
            expect(next.remountMs).toBeGreaterThanOrEqual(0);
        }
    });
});
