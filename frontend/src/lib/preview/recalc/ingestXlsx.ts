import JSZip from 'jszip';
import { normalizeExcelFormula } from './normalizeFormula';
import { formulaXmlLooksLikeSpill, findBlockedFunctions } from './blocked';
import { cellRef, lettersToColIndex, parseCellRef } from './colRef';
import { readZipEntryStringBounded } from '../safeZipRead';

const RECALC_MAX_XML_ENTRY_BYTES = 16 * 1024 * 1024;
const RECALC_MAX_XML_TOTAL_BYTES = 32 * 1024 * 1024;

export type IngestedCellValue =
    | number
    | string
    | boolean
    | { error: string }
    | null;

export type IngestedCell = {
    ref: string;
    formula?: string;
    /** Cached / constant value from the file */
    value: IngestedCellValue;
    /** OOXML t attribute when present */
    t?: string;
};

export type SheetValidation = {
    sqref: string;
    type?: string;
    formula1?: string;
    formula2?: string;
};

export type IngestedSheet = {
    name: string;
    path: string;
    cells: Record<string, IngestedCell>;
    validations: SheetValidation[];
};

export type IngestResult = {
    sheets: IngestedSheet[];
    formulaCount: number;
    cellCount: number;
    inputRefs: { sheet: string; ref: string }[];
    hasSpill: boolean;
    hasExternal: boolean;
    hasMacroVba: boolean;
    blockedFunctions: string[];
    /** xlcalc BookInput-shaped sheets */
    bookInput: {
        sheets: { name: string; cells: Record<string, { value?: unknown; formula?: string }> }[];
    };
    cached: {
        sheets: { name: string; cells: Record<string, { value: unknown }> }[];
    };
};

function decodeXmlEntities(s: string): string {
    return s
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, '&');
}

function parseSharedStrings(xml: string): string[] {
    const out: string[] = [];
    const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/gi;
    let m: RegExpExecArray | null;
    while ((m = siRe.exec(xml))) {
        const parts: string[] = [];
        const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
        let tm: RegExpExecArray | null;
        while ((tm = tRe.exec(m[1]))) parts.push(decodeXmlEntities(tm[1]));
        out.push(parts.join(''));
    }
    return out;
}

/**
 * Resolve workbook tab order via workbook.xml + workbook.xml.rels.
 * Never pair sheet names by zip `sheetN.xml` numeric sort — Excel tab order
 * follows r:id relationships (reorderable tabs).
 */
async function resolveWorkbookSheets(
    zip: JSZip
): Promise<{ path: string; name: string }[]> {
    const fallback = () =>
        Object.keys(zip.files)
            .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
            .sort((a, b) => {
                const na = Number(/sheet(\d+)/i.exec(a)?.[1] ?? 0);
                const nb = Number(/sheet(\d+)/i.exec(b)?.[1] ?? 0);
                return na - nb;
            })
            .map((path, i) => ({ path, name: `Sheet${i + 1}` }));

    const wbFile = zip.file('xl/workbook.xml');
    if (!wbFile) return fallback();

    const wbXml = await readZipEntryStringBounded(wbFile, RECALC_MAX_XML_ENTRY_BYTES);
    const relsFile = zip.file('xl/_rels/workbook.xml.rels');
    const ridToPath = new Map<string, string>();
    if (relsFile) {
        const relsXml = await readZipEntryStringBounded(relsFile, RECALC_MAX_XML_ENTRY_BYTES);
        const relRe = /<Relationship\b[^>]*>/gi;
        let rm: RegExpExecArray | null;
        while ((rm = relRe.exec(relsXml))) {
            const tag = rm[0];
            const id = attr(tag, 'Id');
            const target = attr(tag, 'Target');
            if (!id || !target) continue;
            if (!/worksheet/i.test(target)) continue;
            let path = target.replace(/\\/g, '/').replace(/^\.\//, '');
            if (path.startsWith('/')) path = path.slice(1);
            if (!path.toLowerCase().startsWith('xl/')) path = `xl/${path}`;
            ridToPath.set(id, path);
        }
    }

    const ordered: { path: string; name: string }[] = [];
    const sheetRe = /<sheet\b[^>]*>/gi;
    let sm: RegExpExecArray | null;
    while ((sm = sheetRe.exec(wbXml))) {
        const tag = sm[0];
        const name = attr(tag, 'name') || `Sheet${ordered.length + 1}`;
        const rid = attr(tag, 'r:id') || attr(tag, 'id');
        const path = rid ? ridToPath.get(rid) : undefined;
        if (path && zip.file(path)) {
            ordered.push({ path, name });
        }
    }
    return ordered.length > 0 ? ordered : fallback();
}

function attr(tag: string, name: string): string | undefined {
    const m = new RegExp(`\\b${name}="([^"]*)"`, 'i').exec(tag);
    return m ? decodeXmlEntities(m[1]) : undefined;
}

function parseCachedValue(
    t: string | undefined,
    vRaw: string | undefined,
    is: string | undefined,
    shared: string[]
): IngestedCellValue {
    if (is != null) {
        const texts: string[] = [];
        const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
        let m: RegExpExecArray | null;
        while ((m = tRe.exec(is))) texts.push(decodeXmlEntities(m[1]));
        return texts.join('');
    }
    if (vRaw == null) return null;
    const v = decodeXmlEntities(vRaw);
    const tt = (t || '').toLowerCase();
    if (tt === 's') {
        const idx = Number(v);
        return Number.isFinite(idx) ? shared[idx] ?? '' : '';
    }
    if (tt === 'b') return v === '1' || v.toLowerCase() === 'true';
    if (tt === 'e') return { error: v.startsWith('#') ? v : `#${v}` };
    if (tt === 'str' || tt === 'inlineStr') return v;
    if (v === '') return null;
    const n = Number(v);
    if (tt === 'n' || tt === '' || tt === 'd') {
        return Number.isFinite(n) ? n : v;
    }
    return Number.isFinite(n) ? n : v;
}

function toXlcalcValue(v: IngestedCellValue): unknown {
    if (v == null) return null;
    if (typeof v === 'object' && 'error' in v) return { error: String(v.error).replace(/^#/, '') };
    return v;
}

function parseValidations(sheetXml: string): SheetValidation[] {
    const out: SheetValidation[] = [];
    const block = /<dataValidation\b([^>]*)>([\s\S]*?)<\/dataValidation>/gi;
    let m: RegExpExecArray | null;
    while ((m = block.exec(sheetXml))) {
        const head = m[1];
        const inner = m[2];
        const sqref = attr(`<x ${head}>`, 'sqref') || '';
        const type = attr(`<x ${head}>`, 'type');
        const f1 = /<formula1\b[^>]*>([\s\S]*?)<\/formula1>/i.exec(inner)?.[1];
        const f2 = /<formula2\b[^>]*>([\s\S]*?)<\/formula2>/i.exec(inner)?.[1];
        out.push({
            sqref,
            type,
            formula1: f1 ? decodeXmlEntities(f1) : undefined,
            formula2: f2 ? decodeXmlEntities(f2) : undefined,
        });
    }
    // self-closing
    const sc = /<dataValidation\b([^>]*)\/>/gi;
    while ((m = sc.exec(sheetXml))) {
        const head = m[1];
        out.push({
            sqref: attr(`<x ${head}>`, 'sqref') || '',
            type: attr(`<x ${head}>`, 'type'),
        });
    }
    return out;
}

export async function ingestXlsxForRecalc(bytes: ArrayBuffer): Promise<IngestResult> {
    const zip = await JSZip.loadAsync(bytes);
    const hasMacroVba = Boolean(zip.file('xl/vbaProject.bin'));
    const wbEntry = zip.file('xl/workbook.xml');
    const wbText = wbEntry ? await readZipEntryStringBounded(wbEntry, RECALC_MAX_XML_ENTRY_BYTES) : '';
    const hasExternal =
        Object.keys(zip.files).some((p) => /^xl\/externalLinks\//i.test(p)) ||
        /externalReference/i.test(wbText);

    const sharedXml = zip.file('xl/sharedStrings.xml');
    const shared = sharedXml
        ? parseSharedStrings(await readZipEntryStringBounded(sharedXml, RECALC_MAX_XML_ENTRY_BYTES))
        : [];

    const order = await resolveWorkbookSheets(zip);

    const sheets: IngestedSheet[] = [];
    let formulaCount = 0;
    let cellCount = 0;
    let hasSpill = false;
    const allFormulas: string[] = [];
    let remainingXmlBudget = RECALC_MAX_XML_TOTAL_BYTES;

    for (const { path, name } of order) {
        const file = zip.file(path);
        if (!file) continue;
        const xml = await readZipEntryStringBounded(
            file,
            Math.min(RECALC_MAX_XML_ENTRY_BYTES, Math.max(1, remainingXmlBudget))
        );
        remainingXmlBudget -= xml.length;
        const cells: Record<string, IngestedCell> = Object.create(null);
        // Self-closing `<c …/>` must not use `>`-open matching: `[^>]*` would eat the `/`
        // and then pair with a later `</c>`, swallowing following cells (e.g. A7 after D6/>).
        const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gi;
        let cm: RegExpExecArray | null;
        while ((cm = cellRe.exec(xml))) {
            const head = cm[1];
            const inner = cm[2] ?? '';
            const rRaw = attr(`<c ${head}>`, 'r');
            if (!rRaw || !parseCellRef(rRaw)) continue;
            const r = rRaw.toUpperCase();
            const t = attr(`<c ${head}>`, 't');
            const fMatch = /<f\b([^>]*)(?:\/>|>([\s\S]*?)<\/f>)/i.exec(inner);
            let formula: string | undefined;
            if (fMatch) {
                const fHead = fMatch[1] || '';
                const fBody = fMatch[2] ?? '';
                if (formulaXmlLooksLikeSpill(`<f ${fHead}>`)) hasSpill = true;
                formula = normalizeExcelFormula(decodeXmlEntities(fBody));
                if (formula) {
                    formulaCount++;
                    allFormulas.push(formula);
                }
            }
            const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/i.exec(inner);
            const isMatch = /<is\b[^>]*>([\s\S]*?)<\/is>/i.exec(inner);
            const value = parseCachedValue(t, vMatch?.[1], isMatch?.[1], shared);
            // Skip empty self-closing style-only cells (no value/formula)
            if (value == null && !formula && !inner) continue;
            cellCount++;
            cells[r] = { ref: r, formula, value, t };
        }
        sheets.push({
            name,
            path,
            cells,
            validations: parseValidations(xml),
        });
    }

    const inputRefs: { sheet: string; ref: string }[] = [];
    for (const sh of sheets) {
        for (const c of Object.values(sh.cells)) {
            if (!c.formula) inputRefs.push({ sheet: sh.name, ref: c.ref });
        }
    }

    const bookInput = {
        sheets: sheets.map((sh) => ({
            name: sh.name,
            cells: Object.fromEntries(
                Object.values(sh.cells).map((c) => {
                    if (c.formula) return [c.ref, { formula: c.formula }];
                    return [c.ref, { value: toXlcalcValue(c.value) }];
                })
            ),
        })),
    };

    const cached = {
        sheets: sheets.map((sh) => ({
            name: sh.name,
            cells: Object.fromEntries(
                Object.values(sh.cells)
                    .filter((c) => c.formula)
                    .map((c) => [c.ref, { value: toXlcalcValue(c.value) }])
            ),
        })),
    };

    return {
        sheets,
        formulaCount,
        cellCount,
        inputRefs,
        hasSpill,
        hasExternal,
        hasMacroVba,
        blockedFunctions: findBlockedFunctions(allFormulas),
        bookInput,
        cached,
    };
}

/** Soft cap for validation sqref expansion (DoS / OOM on A1:XFD1048576). */
const MAX_SQREF_EXPAND = 10_000;

/**
 * Expand sqref like "A4" or "A4:A10 B2" into cell refs (simple rectangular).
 * Oversized ranges are skipped entirely rather than partially expanded.
 */
export function expandSqref(sqref: string, maxCells = MAX_SQREF_EXPAND): string[] {
    const out: string[] = [];
    for (const part of sqref.trim().split(/\s+/)) {
        if (!part) continue;
        const [a, b] = part.replace(/\$/g, '').split(':');
        if (!b) {
            if (!/^([A-Za-z]{1,3})(\d{1,7})$/.test(a)) continue;
            if (out.length >= maxCells) return out;
            out.push(a.toUpperCase());
            continue;
        }
        const pa = /^([A-Za-z]{1,3})(\d{1,7})$/.exec(a);
        const pb = /^([A-Za-z]{1,3})(\d{1,7})$/.exec(b);
        if (!pa || !pb) continue;
        const c0 = lettersToColIndex(pa[1]);
        const c1 = lettersToColIndex(pb[1]);
        const r0 = Number(pa[2]);
        const r1 = Number(pb[2]);
        const rows = Math.abs(r1 - r0) + 1;
        const cols = Math.abs(c1 - c0) + 1;
        if (rows * cols > maxCells || out.length + rows * cols > maxCells) {
            // Crafted full-grid validation — ignore rather than hang the tab.
            continue;
        }
        for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++) {
            for (let c = Math.min(c0, c1); c <= Math.max(c0, c1); c++) {
                out.push(cellRef(r, c));
            }
        }
    }
    return out;
}
