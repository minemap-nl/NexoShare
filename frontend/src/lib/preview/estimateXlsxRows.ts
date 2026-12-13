import JSZip from 'jszip';
import { readZipEntryStringBounded, ZipInflateLimitError } from './safeZipRead';
import { PreviewCapError } from './types';

/** Max inflated bytes per worksheet XML and total across workbook when pre-scanning extent. */
const MAX_XML_ENTRY_BYTES = 20 * 1024 * 1024;
const MAX_XML_TOTAL_BYTES = 40 * 1024 * 1024;

export type XlsxSheetExtent = {
    maxRows: number;
    maxCols: number;
    /** Conservative product of maxRows × maxCols across the widest sheet. */
    maxCells: number;
};

function colLettersToIndex(letters: string): number {
    let n = 0;
    const s = letters.toUpperCase();
    for (let i = 0; i < s.length; i++) {
        n = n * 26 + (s.charCodeAt(i) - 64);
    }
    return n;
}

function parseA1(ref: string): { row: number; col: number } | null {
    const m = ref.trim().match(/^([A-Za-z]+)(\d+)$/);
    if (!m) return null;
    const col = colLettersToIndex(m[1]);
    const row = parseInt(m[2], 10);
    if (!Number.isFinite(row) || !Number.isFinite(col)) return null;
    return { row, col };
}

/**
 * Best-effort max row/col/cell extent across worksheets via `<dimension ref="…">`.
 */
export async function estimateXlsxExtent(bytes: ArrayBuffer): Promise<XlsxSheetExtent | null> {
    try {
        const zip = await JSZip.loadAsync(bytes.slice(0));
        let maxRows = 0;
        let maxCols = 0;
        let maxCells = 0;
        const sheets = Object.keys(zip.files).filter((p) =>
            /^xl\/worksheets\/[^/]+\.xml$/i.test(p)
        );
        if (!sheets.length) return null;
        if (sheets.length > 200) {
            throw new PreviewCapError(
                'This spreadsheet has too many worksheets for preview (max 200). Download the file to open it locally.',
                MAX_XML_TOTAL_BYTES
            );
        }
        let remaining = MAX_XML_TOTAL_BYTES;
        for (const path of sheets) {
            if (remaining <= 0) {
                throw new PreviewCapError(
                    'This spreadsheet expands beyond safe preview memory limits. Download the file to open it locally.',
                    MAX_XML_TOTAL_BYTES
                );
            }
            const xml = await readZipEntryStringBounded(
                zip.file(path)!,
                Math.min(MAX_XML_ENTRY_BYTES, remaining)
            );
            remaining -= xml.length;
            const dim = xml.match(/<dimension[^>]*\bref="([^"]+)"/i);
            if (dim) {
                const end = dim[1].includes(':') ? dim[1].split(':')[1] : dim[1];
                const parsed = parseA1(end);
                if (parsed) {
                    maxRows = Math.max(maxRows, parsed.row);
                    maxCols = Math.max(maxCols, parsed.col);
                    maxCells = Math.max(maxCells, parsed.row * parsed.col);
                }
                continue;
            }
            let localRows = 0;
            let localCols = 0;
            const re = /\br="([A-Za-z]+)(\d+)"/g;
            let m: RegExpExecArray | null;
            while ((m = re.exec(xml))) {
                const col = colLettersToIndex(m[1]);
                const row = parseInt(m[2], 10);
                if (row > localRows) localRows = row;
                if (col > localCols) localCols = col;
            }
            maxRows = Math.max(maxRows, localRows);
            maxCols = Math.max(maxCols, localCols);
            maxCells = Math.max(maxCells, localRows * localCols);
        }
        if (maxRows <= 0 && maxCols <= 0) return null;
        return { maxRows, maxCols, maxCells };
    } catch (e) {
        if (e instanceof PreviewCapError) throw e;
        if (e instanceof ZipInflateLimitError) {
            throw new PreviewCapError(
                'This spreadsheet expands beyond safe preview memory limits. Download the file to open it locally.',
                MAX_XML_TOTAL_BYTES
            );
        }
        return null;
    }
}

/** @deprecated prefer estimateXlsxExtent */
export async function estimateXlsxMaxRows(bytes: ArrayBuffer): Promise<number | null> {
    const ext = await estimateXlsxExtent(bytes);
    return ext?.maxRows ?? null;
}

export function excelRowCapMessage(maxRows: number, mobile: boolean): string {
    const device = mobile ? ' on this device' : '';
    return `This spreadsheet has too many rows for preview${device} (max ${maxRows.toLocaleString()}). Download the file to open it locally.`;
}

export function excelCellCapMessage(maxCells: number, mobile: boolean): string {
    const device = mobile ? ' on this device' : '';
    return `This spreadsheet is too dense for preview${device} (max ${maxCells.toLocaleString()} cells). Download the file to open it locally.`;
}
