import * as XLSX from 'xlsx';
import JSZip from 'jszip';

export type XlsxSpikeFixtureId =
    | 'multiSheet'
    | 'large100k'
    | 'mergedDatesCurrency'
    | 'withChart'
    | 'formulasNoCache'
    | 'encryptedCfb'
    | 'legacyXls';

export type XlsxSpikeFixture = {
    id: XlsxSpikeFixtureId;
    label: string;
    description: string;
    fileName: string;
    silurusEligible: boolean;
    build: () => Promise<ArrayBuffer>;
};

function bookToArrayBuffer(wb: XLSX.WorkBook, bookType: XLSX.BookType = 'xlsx'): ArrayBuffer {
    const out = XLSX.write(wb, { bookType, type: 'array' }) as Uint8Array;
    return out.slice().buffer;
}

async function makeMultiSheet(): Promise<ArrayBuffer> {
    const wb = XLSX.utils.book_new();
    const a = XLSX.utils.aoa_to_sheet([
        ['Sheet A', 'Value'],
        ['row1', 10],
        ['row2', 20],
    ]);
    const b = XLSX.utils.aoa_to_sheet([
        ['Sheet B', 'Note'],
        ['hello', 'world'],
    ]);
    const c = XLSX.utils.aoa_to_sheet([['Third sheet only title']]);
    XLSX.utils.book_append_sheet(wb, a, 'Alpha');
    XLSX.utils.book_append_sheet(wb, b, 'Beta');
    XLSX.utils.book_append_sheet(wb, c, 'Gamma');
    return bookToArrayBuffer(wb);
}

async function makeLarge100k(): Promise<ArrayBuffer> {
    // Prefer prebuilt asset (browser AOA of 100k rows is too slow for the spike UI).
    try {
        const res = await fetch('/spike-fixtures/large-100k.xlsx', { cache: 'force-cache' });
        if (res.ok) return await res.arrayBuffer();
    } catch {
        /* fall through */
    }
    const wb = XLSX.utils.book_new();
    const rows: (string | number)[][] = [['id', 'name', 'amount', 'flag']];
    for (let i = 1; i <= 20_000; i++) {
        rows.push([i, `Item ${i}`, Math.round((i % 97) * 1.25 * 100) / 100, i % 2 === 0 ? 'Y' : 'N']);
    }
    const ws = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, 'Big');
    return bookToArrayBuffer(wb);
}

async function makeMergedDatesCurrency(): Promise<ArrayBuffer> {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
        ['Report', '', 'Period'],
        ['Merged title spans A1:B1', '', ''],
        ['Date', 'Amount EUR', 'Note'],
        [new Date(Date.UTC(2024, 5, 15)), 1234.56, 'invoice'],
        [new Date(Date.UTC(2024, 11, 1)), 99.9, 'credit'],
    ]);
    if (!ws['!merges']) ws['!merges'] = [];
    ws['!merges'].push({ s: { r: 0, c: 0 }, e: { r: 0, c: 1 } });
    if (ws['A4']) ws['A4'].z = 'yyyy-mm-dd';
    if (ws['A5']) ws['A5'].z = 'yyyy-mm-dd';
    if (ws['B4']) ws['B4'].z = '€#,##0.00';
    if (ws['B5']) ws['B5'].z = '€#,##0.00';
    XLSX.utils.book_append_sheet(wb, ws, 'Finance');
    return bookToArrayBuffer(wb);
}

/** Minimal chart drawing part grafted onto a SheetJS workbook. */
async function makeWithChart(): Promise<ArrayBuffer> {
    const base = await makeMultiSheet();
    const z = await JSZip.loadAsync(base);
    const sheet1 = await z.file('xl/worksheets/sheet1.xml')!.async('string');
    if (!sheet1.includes('drawing')) {
        z.file(
            'xl/worksheets/sheet1.xml',
            sheet1.replace(
                '</worksheet>',
                `<drawing r:id="rIdChart"/>
</worksheet>`
            )
        );
    }
    const relsPath = 'xl/worksheets/_rels/sheet1.xml.rels';
    const existingRels = z.file(relsPath) ? await z.file(relsPath)!.async('string') : null;
    const rels =
        existingRels ||
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
</Relationships>`;
    z.file(
        relsPath,
        rels.replace(
            '</Relationships>',
            `<Relationship Id="rIdChart" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>
</Relationships>`
        )
    );
    z.file(
        'xl/drawings/drawing1.xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"
 xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
 xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"
 xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <xdr:twoCellAnchor>
    <xdr:from><xdr:col>3</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>
    <xdr:to><xdr:col>10</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>16</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>
    <xdr:graphicFrame>
      <xdr:nvGraphicFramePr>
        <xdr:cNvPr id="2" name="Chart 1"/>
        <xdr:cNvGraphicFramePr/>
      </xdr:nvGraphicFramePr>
      <xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>
      <a:graphic>
        <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">
          <c:chart r:id="rId1"/>
        </a:graphicData>
      </a:graphic>
    </xdr:graphicFrame>
    <xdr:clientData/>
  </xdr:twoCellAnchor>
</xdr:wsDr>`
    );
    z.file(
        'xl/drawings/_rels/drawing1.xml.rels',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/>
</Relationships>`
    );
    z.file(
        'xl/charts/chart1.xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"
 xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <c:chart>
    <c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Spike chart</a:t></a:r></a:p></c:rich></c:tx></c:title>
    <c:plotArea>
      <c:barChart>
        <c:grouping val="clustered"/>
        <c:ser>
          <c:idx val="0"/><c:order val="0"/>
          <c:tx><c:strRef><c:f>Alpha!$B$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>Value</c:v></c:pt></c:strCache></c:strRef></c:tx>
          <c:cat><c:strRef><c:f>Alpha!$A$2:$A$3</c:f><c:strCache><c:ptCount val="2"/><c:pt idx="0"><c:v>row1</c:v></c:pt><c:pt idx="1"><c:v>row2</c:v></c:pt></c:strCache></c:strRef></c:cat>
          <c:val><c:numRef><c:f>Alpha!$B$2:$B$3</c:f><c:numCache><c:ptCount val="2"/><c:pt idx="0"><c:v>10</c:v></c:pt><c:pt idx="1"><c:v>20</c:v></c:pt></c:numCache></c:numRef></c:val>
        </c:ser>
        <c:axId val="1"/><c:axId val="2"/>
      </c:barChart>
      <c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:crossAx val="2"/></c:catAx>
      <c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:crossAx val="1"/></c:valAx>
    </c:plotArea>
  </c:chart>
</c:chartSpace>`
    );
    const ct = await z.file('[Content_Types].xml')!.async('string');
    if (!ct.includes('chart1.xml')) {
        z.file(
            '[Content_Types].xml',
            ct.replace(
                '</Types>',
                `<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>
<Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>
</Types>`
            )
        );
    }
    return z.generateAsync({ type: 'arraybuffer' });
}

/** Formulas present but `<v>` cached results stripped — Silurus shows blank / formula text only. */
async function makeFormulasNoCache(): Promise<ArrayBuffer> {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
        ['A', 'B', 'Sum'],
        [2, 3, { f: 'A2+B2' }],
        [10, 5, { f: 'A3*B3' }],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Calc');
    const buf = bookToArrayBuffer(wb);
    const z = await JSZip.loadAsync(buf);
    const sheet = await z.file('xl/worksheets/sheet1.xml')!.async('string');
    // Remove cached <v>…</v> next to formulas so results are missing.
    const stripped = sheet.replace(/<c([^>]*\bt="str")?[^>]*>[\s\S]*?<f>[\s\S]*?<\/f>[\s\S]*?<\/c>/g, (cell) =>
        cell.replace(/<v>[\s\S]*?<\/v>/g, '')
    );
    z.file('xl/worksheets/sheet1.xml', stripped);
    return z.generateAsync({ type: 'arraybuffer' });
}

async function makeEncryptedCfb(): Promise<ArrayBuffer> {
    const u8 = new Uint8Array(512);
    u8[0] = 0xd0;
    u8[1] = 0xcf;
    u8[2] = 0x11;
    u8[3] = 0xe0;
    u8[4] = 0xa1;
    u8[5] = 0xb1;
    u8[6] = 0x1a;
    u8[7] = 0xe1;
    return u8.buffer;
}

async function makeLegacyXls(): Promise<ArrayBuffer> {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
        ['Legacy', 'XLS'],
        [1, 2],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    return bookToArrayBuffer(wb, 'xls');
}

export const XLSX_SPIKE_FIXTURES: XlsxSpikeFixture[] = [
    {
        id: 'multiSheet',
        label: 'Multi-sheet',
        description: '3 sheets — tab switching',
        fileName: 'multi.xlsx',
        silurusEligible: true,
        build: makeMultiSheet,
    },
    {
        id: 'large100k',
        label: '~100k rows',
        description: 'Single sheet 100k data rows — memory / first paint',
        fileName: 'large-100k.xlsx',
        silurusEligible: true,
        build: makeLarge100k,
    },
    {
        id: 'mergedDatesCurrency',
        label: 'Merge + dates/€',
        description: 'Merged cells, date + currency formats',
        fileName: 'merged-dates.xlsx',
        silurusEligible: true,
        build: makeMergedDatesCurrency,
    },
    {
        id: 'withChart',
        label: 'Chart',
        description: 'Bar chart drawing part',
        fileName: 'chart.xlsx',
        silurusEligible: true,
        build: makeWithChart,
    },
    {
        id: 'formulasNoCache',
        label: 'Formulas (no cache)',
        description: 'f without v — Silurus cannot compute',
        fileName: 'formulas-nocache.xlsx',
        silurusEligible: true,
        build: makeFormulasNoCache,
    },
    {
        id: 'encryptedCfb',
        label: 'Encrypted CFB',
        description: 'D0 CF 11 E0 precheck — not engine-scored',
        fileName: 'encrypted.xlsx',
        silurusEligible: false,
        build: makeEncryptedCfb,
    },
    {
        id: 'legacyXls',
        label: 'Legacy .xls',
        description: 'SheetJS path only',
        fileName: 'legacy.xls',
        silurusEligible: false,
        build: makeLegacyXls,
    },
];
