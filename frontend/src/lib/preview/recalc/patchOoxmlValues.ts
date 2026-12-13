import JSZip from 'jszip';
import { readZipEntryStringBounded } from '../safeZipRead';

const PATCH_MAX_XML_BYTES = 16 * 1024 * 1024;

export type PatchedCell = {
    sheetPath: string;
    ref: string;
    /** OOXML cell type */
    t: 'n' | 'str' | 'b' | 'e' | '';
    /** Inner text of <v> (already XML-escaped by caller or we escape) */
    v: string;
};

function xmlEscape(s: string): string {
    return s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

export function encodeCellPatch(value: unknown): { t: PatchedCell['t']; v: string } {
    if (value == null) return { t: '', v: '' };
    if (typeof value === 'boolean') return { t: 'b', v: value ? '1' : '0' };
    // Numbers: omit t= so Excel/Silurus keep the cell's number format (currency, etc.)
    if (typeof value === 'number' && Number.isFinite(value)) return { t: '', v: String(value) };
    if (value && typeof value === 'object' && 'error' in (value as object)) {
        let e = String((value as { error: string }).error);
        if (!e.startsWith('#')) e = `#${e}`;
        return { t: 'e', v: e };
    }
    return { t: 'str', v: String(value) };
}

function applyTypeAttr(openOrAttrs: string, t: PatchedCell['t'], asFullOpen: boolean): string {
    let open = asFullOpen ? openOrAttrs : `<c ${openOrAttrs.trim()}>`;
    if (/\bt="/i.test(open)) {
        open = t
            ? open.replace(/\bt="[^"]*"/i, `t="${t}"`)
            : open.replace(/\s*\bt="[^"]*"/i, '');
    } else if (t) {
        open = open.replace(/^(<c\b)/i, `$1 t="${t}"`);
    }
    return open.replace(/\s{2,}/g, ' ').replace(/\s+>/, '>');
}

function buildInner(inner: string, p: PatchedCell): string {
    const vXml = p.v === '' && !p.t ? '' : `<v>${xmlEscape(p.v)}</v>`;
    let next = inner;
    if (/<v\b/i.test(next)) {
        // Handle both paired <v>…</v> and self-closing <v/>; function replacer keeps $& / $$ literal.
        next = next.replace(/<v\b[^>]*?(?:\/>|>[\s\S]*?<\/v>)/i, () => vXml);
    } else if (vXml) {
        if (/<\/f>/i.test(next)) {
            next = next.replace(/<\/f>/i, () => `</f>${vXml}`);
        } else {
            next = vXml + next;
        }
    }
    if (p.t !== '' || vXml) {
        next = next.replace(/<is\b[^>]*>[\s\S]*?<\/is>/i, '');
    }
    return next;
}

function patchOneCell(xml: string, p: PatchedCell): string {
    const refEsc = p.ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    // Self-closing: <c r="A1" …/>  (must not use [^>]*…</c> which eats the next cell)
    const scRe = new RegExp(`<c\\b([^>]*\\br="${refEsc}"[^>]*)/>`, 'i');
    const sc = scRe.exec(xml);
    if (sc) {
        const open = applyTypeAttr(sc[1], p.t, false);
        const inner = buildInner('', p);
        const replacement = `${open}${inner}</c>`;
        return xml.slice(0, sc.index) + replacement + xml.slice(sc.index + sc[0].length);
    }

    // Paired: <c …>…</c>
    const cellRe = new RegExp(
        `<c\\b([^>]*\\br="${refEsc}"[^>]*?)>([\\s\\S]*?)<\\/c>`,
        'i'
    );
    const m = cellRe.exec(xml);
    if (m) {
        const open = applyTypeAttr(`<c ${m[1]}>`, p.t, true);
        const inner = buildInner(m[2], p);
        return xml.slice(0, m.index) + open + inner + '</c>' + xml.slice(m.index + m[0].length);
    }

    // Missing cell (empty editable input): insert inside a proper <row>.
    const vXml = p.v === '' && !p.t ? '' : `<v>${xmlEscape(p.v)}</v>`;
    if (!vXml) return xml;
    const rowMatch = /^[A-Za-z]+(\d+)$/.exec(p.ref);
    if (!rowMatch) return xml;
    const rowNum = rowMatch[1];
    const cellXml = `<c r="${p.ref}"${p.t ? ` t="${p.t}"` : ''}>${vXml}</c>`;

    // Self-closing <row r="N" …/> must be expanded before matching paired <row>…</row>.
    const scRowRe = new RegExp(`<row\\b([^>]*\\br="${rowNum}"[^>]*)/>`, 'i');
    const scRow = scRowRe.exec(xml);
    if (scRow) {
        return (
            xml.slice(0, scRow.index) +
            `<row${scRow[1]}>${cellXml}</row>` +
            xml.slice(scRow.index + scRow[0].length)
        );
    }

    // Prefer an existing paired <row r="N">…</row>
    const rowRe = new RegExp(`(<row\\b[^>]*\\br="${rowNum}"[^>]*?>)([\\s\\S]*?)(<\\/row>)`, 'i');
    const existingRow = rowRe.exec(xml);
    if (existingRow) {
        return (
            xml.slice(0, existingRow.index) +
            existingRow[1] +
            existingRow[2] +
            cellXml +
            existingRow[3] +
            xml.slice(existingRow.index + existingRow[0].length)
        );
    }

    // Or create a new row before </sheetData>
    if (/<\/sheetData>/i.test(xml)) {
        return xml.replace(/<\/sheetData>/i, () => `<row r="${rowNum}">${cellXml}</row></sheetData>`);
    }
    return xml;
}

/**
 * Patch worksheet cell cached values in-place in the ZIP.
 * Preserves `<f>` and styles; rewrites `t` on `<c>` and `<v>` contents.
 * Handles paired cells, self-closing `<c …/>`, and missing cells.
 */
export async function patchOoxmlCachedValues(
    originalBytes: ArrayBuffer,
    patches: PatchedCell[]
): Promise<ArrayBuffer> {
    const zip = await JSZip.loadAsync(originalBytes);
    const bySheet = new Map<string, PatchedCell[]>();
    for (const p of patches) {
        const list = bySheet.get(p.sheetPath) || [];
        list.push(p);
        bySheet.set(p.sheetPath, list);
    }

    for (const [path, list] of bySheet) {
        const file = zip.file(path);
        if (!file) continue;
        let xml = await readZipEntryStringBounded(file, PATCH_MAX_XML_BYTES);
        for (const p of list) {
            xml = patchOneCell(xml, p);
        }
        zip.file(path, xml);
    }

    return zip.generateAsync({ type: 'arraybuffer' });
}
