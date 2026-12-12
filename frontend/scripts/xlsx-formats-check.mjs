/** Bun/Node check: Silurus cellText for EUR / NL date / percent + colorScale. */
import { buildFormatsAndCfFixture } from '../src/lib/preview/xlsxFormatsFixture.ts';

const bytes = await buildFormatsAndCfFixture();
const { XlsxWorkbook } = await import('@silurus/ooxml/xlsx');
const wb = await XlsxWorkbook.load(bytes);
const ws = await wb.getWorksheet(0);

const textAt = (rowIndex1, col1) => {
    const row = ws.rows.find((r) => r.index === rowIndex1);
    const cell = row?.cells.find((c) => c.col === col1);
    if (!cell) throw new Error(`missing r${rowIndex1}c${col1}`);
    return wb.cellText(ws, cell);
};

const results = {
    eur: textAt(2, 2),
    date: textAt(3, 2),
    pct: textAt(4, 2),
    colorScale: ws.conditionalFormats
        .flatMap((b) => b.rules)
        .find((r) => r.type === 'colorScale'),
};

if (results.eur !== '€1.234,56') throw new Error(`EUR got ${results.eur}`);
if (results.date !== '15-06-2024') throw new Error(`date got ${results.date}`);
if (results.pct !== '12,50%') throw new Error(`pct got ${results.pct}`);
if (!results.colorScale || results.colorScale.stops?.length !== 3) {
    throw new Error('colorScale missing');
}

console.log(JSON.stringify(results, null, 2));
wb.destroy();
