import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { hasFormulasWithoutCachedResults } from './detectUncachedFormulas';

function bookU8(wb: XLSX.WorkBook): Uint8Array {
    return XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as Uint8Array;
}

describe('hasFormulasWithoutCachedResults', () => {
    it('is false for values-only sheet', async () => {
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[1, 2], [3, 4]]), 'A');
        expect(await hasFormulasWithoutCachedResults(bookU8(wb).slice().buffer)).toBe(false);
    });

    it('is true when <f> present without <v>', async () => {
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(
            wb,
            XLSX.utils.aoa_to_sheet([
                ['A', 'B'],
                [1, { f: 'A2+1' }],
            ]),
            'Calc'
        );
        const z = await JSZip.loadAsync(bookU8(wb));
        const sheet = await z.file('xl/worksheets/sheet1.xml')!.async('string');
        z.file(
            'xl/worksheets/sheet1.xml',
            sheet.replace(/<c([^>]*)>([\s\S]*?<f>[\s\S]*?<\/f>)([\s\S]*?)<\/c>/g, (_m, a, mid, rest) => {
                return `<c${a}>${mid}${String(rest).replace(/<v>[\s\S]*?<\/v>/g, '')}</c>`;
            })
        );
        const bytes = await z.generateAsync({ type: 'arraybuffer' });
        expect(await hasFormulasWithoutCachedResults(bytes)).toBe(true);
    });
});
