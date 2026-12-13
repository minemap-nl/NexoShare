import JSZip from 'jszip';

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

    for (const path of sheetFiles) {
        const xml = await zip.file(path)!.async('string');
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
