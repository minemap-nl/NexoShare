import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { ingestXlsxForRecalc } from './ingestXlsx';

describe('ingestXlsxForRecalc self-closing cells', () => {
    it('does not swallow the next cell after <c …/>', async () => {
        const zip = new JSZip();
        zip.file(
            'xl/workbook.xml',
            `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="S" sheetId="1"/></sheets></workbook>`
        );
        zip.file(
            'xl/worksheets/sheet1.xml',
            `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="6"><c r="D6" s="4"/><c r="E6" s="4"/></row><row r="7"><c r="A7" s="4"><v>0.16</v></c></row></sheetData></worksheet>`
        );
        const bytes = await zip.generateAsync({ type: 'arraybuffer' });
        const ingest = await ingestXlsxForRecalc(bytes);
        expect(ingest.sheets[0].cells.A7?.value).toBe(0.16);
    });
});
