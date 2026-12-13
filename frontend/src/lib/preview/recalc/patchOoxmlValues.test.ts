import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { encodeCellPatch, patchOoxmlCachedValues } from './patchOoxmlValues';

describe('encodeCellPatch', () => {
    it('encodes n/str/b/e', () => {
        expect(encodeCellPatch(12.5)).toEqual({ t: '', v: '12.5' });
        expect(encodeCellPatch('Ja')).toEqual({ t: 'str', v: 'Ja' });
        expect(encodeCellPatch(true)).toEqual({ t: 'b', v: '1' });
        expect(encodeCellPatch(false)).toEqual({ t: 'b', v: '0' });
        expect(encodeCellPatch({ error: 'DIV/0!' })).toEqual({ t: 'e', v: '#DIV/0!' });
        expect(encodeCellPatch({ error: '#N/A' })).toEqual({ t: 'e', v: '#N/A' });
    });
});

async function minimalSheet(cInner: string): Promise<ArrayBuffer> {
    const zip = new JSZip();
    zip.file(
        '[Content_Types].xml',
        `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>`
    );
    zip.file(
        'xl/workbook.xml',
        `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="S" sheetId="1" r:id="rId1" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/></sheets></workbook>`
    );
    zip.file(
        'xl/worksheets/sheet1.xml',
        `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"${cInner}</c></row></sheetData></worksheet>`
    );
    return zip.generateAsync({ type: 'arraybuffer' });
}

describe('patchOoxmlCachedValues', () => {
    it('patches number value while clearing t= to keep styles', async () => {
        const bytes = await minimalSheet(` s="4"><v>1</v>`);
        const next = await patchOoxmlCachedValues(bytes, [
            { sheetPath: 'xl/worksheets/sheet1.xml', ref: 'A1', t: '', v: '42' },
        ]);
        const zip = await JSZip.loadAsync(next);
        const xml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
        expect(xml).toMatch(/r="A1"[^>]*s="4"/);
        expect(xml).not.toMatch(/r="A1"[^>]*t="/);
        expect(xml).toContain('<v>42</v>');
    });

    it('encodeCellPatch omits t for numbers', () => {
        expect(encodeCellPatch(0.2)).toEqual({ t: '', v: '0.2' });
    });

    it('patches bool, str, error', async () => {
        const bytes = await minimalSheet(`><v>0</v>`);
        for (const [t, v] of [
            ['b', '1'],
            ['str', 'Nee'],
            ['e', '#VALUE!'],
        ] as const) {
            const next = await patchOoxmlCachedValues(bytes, [
                { sheetPath: 'xl/worksheets/sheet1.xml', ref: 'A1', t, v },
            ]);
            const xml = await (await JSZip.loadAsync(next)).file('xl/worksheets/sheet1.xml')!.async('string');
            expect(xml).toContain(`t="${t}"`);
            expect(xml).toContain(`<v>${v}</v>`);
        }
    });

    it('patches self-closing cells without eating the next cell', async () => {
        const zip = new JSZip();
        zip.file(
            'xl/worksheets/sheet1.xml',
            `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" s="1"/><c r="B1"><v>9</v></c></row></sheetData></worksheet>`
        );
        const bytes = await zip.generateAsync({ type: 'arraybuffer' });
        const next = await patchOoxmlCachedValues(bytes, [
            { sheetPath: 'xl/worksheets/sheet1.xml', ref: 'A1', t: '', v: '0.2' },
        ]);
        const xml = await (await JSZip.loadAsync(next)).file('xl/worksheets/sheet1.xml')!.async('string');
        expect(xml).toContain('<v>0.2</v>');
        expect(xml).toContain('r="B1"');
        expect(xml).toContain('<v>9</v>');
        expect(xml).not.toMatch(/A1[\s\S]*B1[\s\S]*<\/c>\s*<\/c>/);
    });

    it('inserts a missing cell inside a new <row>', async () => {
        const zip = new JSZip();
        zip.file(
            'xl/worksheets/sheet1.xml',
            `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData></sheetData></worksheet>`
        );
        const bytes = await zip.generateAsync({ type: 'arraybuffer' });
        const next = await patchOoxmlCachedValues(bytes, [
            { sheetPath: 'xl/worksheets/sheet1.xml', ref: 'A4', t: 'str', v: 'Ja' },
        ]);
        const xml = await (await JSZip.loadAsync(next)).file('xl/worksheets/sheet1.xml')!.async('string');
        expect(xml).toContain('<row r="4">');
        expect(xml).toContain('r="A4"');
        expect(xml).toContain('t="str"');
        expect(xml).toContain('<v>Ja</v>');
        expect(xml).toContain('</row></sheetData>');
    });

    it('appends a missing cell into an existing row', async () => {
        const zip = new JSZip();
        zip.file(
            'xl/worksheets/sheet1.xml',
            `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="4"><c r="B4"><v>1</v></c></row></sheetData></worksheet>`
        );
        const bytes = await zip.generateAsync({ type: 'arraybuffer' });
        const next = await patchOoxmlCachedValues(bytes, [
            { sheetPath: 'xl/worksheets/sheet1.xml', ref: 'A4', t: 'str', v: 'Ja' },
        ]);
        const xml = await (await JSZip.loadAsync(next)).file('xl/worksheets/sheet1.xml')!.async('string');
        expect(xml).toMatch(/<row r="4">[\s\S]*r="B4"[\s\S]*r="A4"[\s\S]*<\/row>/);
        expect(xml).toContain('<v>Ja</v>');
    });

    it('preserves literal $& and $$ patterns without corrupting XML', async () => {
        const zip = new JSZip();
        zip.file(
            'xl/worksheets/sheet1.xml',
            `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="str"><v>old</v></c></row></sheetData></worksheet>`
        );
        const bytes = await zip.generateAsync({ type: 'arraybuffer' });
        const next = await patchOoxmlCachedValues(bytes, [
            { sheetPath: 'xl/worksheets/sheet1.xml', ref: 'A1', t: 'str', v: 'Price $& $$100' },
        ]);
        const xml = await (await JSZip.loadAsync(next)).file('xl/worksheets/sheet1.xml')!.async('string');
        expect(xml).toContain('<v>Price $&amp; $$100</v>');
        expect(xml).not.toContain('<v>old</v>');
    });

    it('handles self-closing <row .../> and self-closing <v/> without corrupting neighbor rows', async () => {
        const zip = new JSZip();
        zip.file(
            'xl/worksheets/sheet1.xml',
            `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="5" ht="15"/><row r="6"><c r="A6"><v/></c></row></sheetData></worksheet>`
        );
        const bytes = await zip.generateAsync({ type: 'arraybuffer' });
        const next = await patchOoxmlCachedValues(bytes, [
            { sheetPath: 'xl/worksheets/sheet1.xml', ref: 'B5', t: 'n', v: '42' },
            { sheetPath: 'xl/worksheets/sheet1.xml', ref: 'A6', t: 'n', v: '99' },
        ]);
        const xml = await (await JSZip.loadAsync(next)).file('xl/worksheets/sheet1.xml')!.async('string');
        expect(xml).toContain('<row r="5" ht="15"><c r="B5" t="n"><v>42</v></c></row>');
        expect(xml).toContain('<row r="6"><c t="n" r="A6"><v>99</v></c></row>');
    });
});
