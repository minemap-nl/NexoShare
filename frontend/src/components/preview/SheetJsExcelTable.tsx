import React, { useEffect, useMemo, useState } from 'react';
import { utils, type WorkBook } from 'xlsx';
import { SHEETJS_ROW_LIMIT } from '../../lib/preview/engines/excelSilurus';

type Props = {
    workbook: WorkBook;
    rowLimit?: number;
};

/**
 * SheetJS fallback rendered as React elements — no HTML string / dangerouslySetInnerHTML.
 */
export function SheetJsExcelTable({ workbook, rowLimit = SHEETJS_ROW_LIMIT }: Props) {
    const names = workbook.SheetNames;
    const [active, setActive] = useState(names[0] || '');

    useEffect(() => {
        if (!names.includes(active)) {
            setActive(names[0] || '');
        }
    }, [names, active]);

const SHEETJS_COL_LIMIT = 256;

    const { rows, truncated, colsTruncated } = useMemo(() => {
        const ws = workbook.Sheets[active];
        if (!ws) return { rows: [] as unknown[][], truncated: false, colsTruncated: false };
        let rangeOpt: string | undefined;
        let truncatedByRange = false;
        let truncatedCols = false;
        if (ws['!ref']) {
            try {
                const decoded = utils.decode_range(ws['!ref']);
                if (decoded.e.r - decoded.s.r + 1 > rowLimit) {
                    decoded.e.r = decoded.s.r + rowLimit - 1;
                    truncatedByRange = true;
                }
                if (decoded.e.c - decoded.s.c + 1 > SHEETJS_COL_LIMIT) {
                    decoded.e.c = decoded.s.c + SHEETJS_COL_LIMIT - 1;
                    truncatedCols = true;
                }
                if (truncatedByRange || truncatedCols) {
                    rangeOpt = utils.encode_range(decoded);
                }
            } catch {
                /* fall back to full range + slice */
            }
        }
        const all = utils.sheet_to_json(ws, {
            header: 1,
            defval: '',
            raw: false,
            ...(rangeOpt ? { range: rangeOpt } : {}),
        }) as unknown[][];
        const slicedRows = all.slice(0, rowLimit).map((r) =>
            Array.isArray(r) && r.length > SHEETJS_COL_LIMIT ? r.slice(0, SHEETJS_COL_LIMIT) : r
        );
        const rowsCut = truncatedByRange || all.length > rowLimit;
        const colsCut = truncatedCols || all.some((r) => Array.isArray(r) && r.length > SHEETJS_COL_LIMIT);
        return { rows: slicedRows, truncated: rowsCut, colsTruncated: colsCut };
    }, [workbook, active, rowLimit]);

    if (!names.length) {
        return <p className="p-4 text-sm text-neutral-600">This workbook has no sheets.</p>;
    }

    return (
        <div className="flex h-full w-full flex-col bg-white text-neutral-900" data-preview-engine="sheetjs-xlsx">
            <div
                className="flex shrink-0 flex-wrap gap-1 border-b border-neutral-200 bg-neutral-50 px-2 py-1.5"
                role="tablist"
                aria-label="Sheets"
            >
                {names.map((name) => (
                    <button
                        key={name}
                        type="button"
                        role="tab"
                        aria-selected={name === active}
                        onClick={() => setActive(name)}
                        className={`rounded px-2.5 py-1 text-xs font-medium transition ${
                            name === active
                                ? 'bg-teal-600 text-white'
                                : 'text-neutral-700 hover:bg-neutral-200'
                        }`}
                    >
                        {name}
                    </button>
                ))}
            </div>
            {(truncated || colsTruncated) && (
                <p
                    className="shrink-0 border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950"
                    role="status"
                >
                    {truncated && colsTruncated
                        ? `Showing the first ${rowLimit.toLocaleString()} rows and ${SHEETJS_COL_LIMIT} columns. Download the file to see the rest.`
                        : truncated
                          ? `Showing the first ${rowLimit.toLocaleString()} rows. Download the file to see the rest.`
                          : `Showing the first ${SHEETJS_COL_LIMIT} columns. Download the file to see the rest.`}
                </p>
            )}
            <div className="min-h-0 flex-1 overflow-auto p-2 custom-scrollbar">
                <table className="border-collapse text-left text-sm">
                    <tbody>
                        {rows.map((row, ri) => (
                            <tr key={ri} className={ri % 2 === 0 ? 'bg-white' : 'bg-neutral-50'}>
                                {(row as unknown[]).map((cell, ci) => (
                                    <td
                                        key={ci}
                                        className="border border-neutral-200 px-2 py-1 whitespace-nowrap"
                                    >
                                        {cell == null || cell === ''
                                            ? ''
                                            : typeof cell === 'object'
                                              ? String(cell)
                                              : String(cell)}
                                    </td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
