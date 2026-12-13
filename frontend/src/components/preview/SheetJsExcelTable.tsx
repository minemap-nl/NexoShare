import React, { useMemo, useState } from 'react';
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

    const { rows, truncated } = useMemo(() => {
        const ws = workbook.Sheets[active];
        if (!ws) return { rows: [] as unknown[][], truncated: false };
        const all = utils.sheet_to_json(ws, {
            header: 1,
            defval: '',
            raw: false,
        }) as unknown[][];
        if (all.length <= rowLimit) return { rows: all, truncated: false };
        return { rows: all.slice(0, rowLimit), truncated: true };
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
            {truncated && (
                <p
                    className="shrink-0 border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950"
                    role="status"
                >
                    Showing the first {rowLimit.toLocaleString()} rows. Download the file to see the rest.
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
