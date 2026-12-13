import JSZip from 'jszip';
import { readZipEntryStringBounded } from './safeZipRead';

const MAX_XML_ENTRY_BYTES = 16 * 1024 * 1024;
const MAX_XML_TOTAL_BYTES = 32 * 1024 * 1024;

/**
 * True when any worksheet cell has a formula (`<f>`) without a cached value (`<v>`).
 * Silurus never recalculates — callers should show a banner + download, not invent results.
 */
export async function hasFormulasWithoutCachedResults(bytes: ArrayBuffer): Promise<boolean> {
    let zip: JSZip;
    try {
        zip = await JSZip.loadAsync(bytes);
    } catch {
        return false;
    }

    const sheetFiles = Object.keys(zip.files).filter(
        (p) => /^xl\/worksheets\/[^/]+\.xml$/i.test(p) && !zip.files[p].dir
    );
    if (sheetFiles.length > 200) return false;

    let remaining = MAX_XML_TOTAL_BYTES;
    for (const path of sheetFiles) {
        if (remaining <= 0) break;
        let xml: string;
        try {
            xml = await readZipEntryStringBounded(
                zip.file(path)!,
                Math.min(MAX_XML_ENTRY_BYTES, remaining)
            );
        } catch {
            return false;
        }
        remaining -= xml.length;
        // Match cells that contain <f>…</f> and check sibling <v> inside the same <c>.
        const cellRe = /<c\b[^>]*>([\s\S]*?)<\/c>/gi;
        let m: RegExpExecArray | null;
        while ((m = cellRe.exec(xml))) {
            const inner = m[1];
            if (!/<f[\s>/]/i.test(inner)) continue;
            if (!/<v[\s>/]/i.test(inner)) return true;
        }
    }
    return false;
}
