import { expandSqref } from './ingestXlsx';
import type { IngestResult } from './ingestXlsx';

/** A1 or A1:A10, optional sheet prefix `'Name'!` or Name! */
const REF_TOKEN =
    /(?:(?:'([^']+)'|([A-Za-z_][\w.]*))!)?(\$?[A-Za-z]{1,3}\$?\d{1,7}(?::\$?[A-Za-z]{1,3}\$?\d{1,7})?)/g;

export type FormulaRefHit = {
    /** null = same sheet as the formula */
    sheet: string | null;
    refs: string[];
};

/** Parse A1 / ranges from a formula; expands ranges (capped via expandSqref). */
export function parseFormulaRefs(formula: string): FormulaRefHit[] {
    const out: FormulaRefHit[] = [];
    REF_TOKEN.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = REF_TOKEN.exec(formula))) {
        const sheet = m[1] ?? m[2] ?? null;
        const range = m[3].replace(/\$/g, '');
        const refs = expandSqref(range).map((r) => r.toUpperCase());
        if (refs.length) out.push({ sheet, refs });
    }
    return out;
}

/** Collect same-sheet A1 refs that formulas read (ranges expanded). */
export function refsUsedByFormulas(formulas: Iterable<string>): Set<string> {
    const out = new Set<string>();
    for (const f of formulas) {
        for (const hit of parseFormulaRefs(f)) {
            if (hit.sheet != null) continue; // cross-sheet handled in buildEditableRefs
            for (const r of hit.refs) out.add(r);
        }
    }
    return out;
}

/**
 * Editable = non-formula cell that either has a list validation,
 * or is referenced by at least one formula (same-sheet or cross-sheet).
 */
export function buildEditableRefs(ingest: IngestResult): Map<string, Set<string>> {
    const bySheet = new Map<string, Set<string>>();
    const sheetByName = new Map(ingest.sheets.map((s) => [s.name, s]));
    for (const sh of ingest.sheets) bySheet.set(sh.name, new Set());

    const markEditable = (sheetName: string, ref: string) => {
        const sh = sheetByName.get(sheetName);
        const set = bySheet.get(sheetName);
        if (!sh || !set) return;
        const cell = sh.cells[ref] ?? sh.cells[ref.toUpperCase()];
        if (cell?.formula) return;
        set.add(ref.toUpperCase());
    };

    for (const sh of ingest.sheets) {
        for (const v of sh.validations) {
            if (v.type && v.type !== 'list') continue;
            for (const r of expandSqref(v.sqref)) markEditable(sh.name, r);
        }

        for (const c of Object.values(sh.cells)) {
            if (!c.formula) continue;
            for (const hit of parseFormulaRefs(c.formula)) {
                const target = hit.sheet ?? sh.name;
                for (const ref of hit.refs) markEditable(target, ref);
            }
        }
    }
    return bySheet;
}
