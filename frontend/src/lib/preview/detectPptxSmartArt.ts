import JSZip from 'jszip';
import { readZipEntryStringBounded } from './safeZipRead';

const MAX_SLIDE_XML_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_XML_BYTES = 32 * 1024 * 1024;

/**
 * Slides (1-based numbers) that reference SmartArt / diagram markup.
 * Used to surface a visible notice — never rely on a silent empty canvas.
 */
export async function detectPptxSmartArtSlideNumbers(
    bytes: ArrayBuffer
): Promise<number[]> {
    try {
        const zip = await JSZip.loadAsync(bytes.slice(0));
        const hits = new Set<number>();

        const diagramParts = Object.keys(zip.files).filter((p) =>
            /^ppt\/diagrams\//i.test(p)
        );
        const hasDiagramParts = diagramParts.length > 0;

        const slides = Object.keys(zip.files)
            .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
            .sort((a, b) => {
                const na = parseInt(a.match(/slide(\d+)/i)?.[1] || '0', 10);
                const nb = parseInt(b.match(/slide(\d+)/i)?.[1] || '0', 10);
                return na - nb;
            });

        let remaining = MAX_TOTAL_XML_BYTES;
        for (const path of slides.slice(0, 300)) {
            if (remaining <= 0) break;
            const num = parseInt(path.match(/slide(\d+)/i)?.[1] || '0', 10);
            if (!num) continue;
            const xml = await readZipEntryStringBounded(
                zip.file(path)!,
                Math.min(MAX_SLIDE_XML_BYTES, remaining)
            );
            remaining -= xml.length;
            if (
                /dgm:|smartArt|diagram|dsp:drawing/i.test(xml) ||
                (hasDiagramParts && /a:graphicData[^>]+dgm|http:\/\/schemas\.openxmlformats\.org\/drawingml\/2006\/diagram/i.test(xml))
            ) {
                hits.add(num);
                continue;
            }
            const relsPath = `ppt/slides/_rels/slide${num}.xml.rels`;
            const rels = zip.file(relsPath);
            if (rels && remaining > 0) {
                const relXml = await readZipEntryStringBounded(
                    rels,
                    Math.min(MAX_SLIDE_XML_BYTES, remaining)
                );
                remaining -= relXml.length;
                if (/diagram|smartArt|dgm/i.test(relXml)) hits.add(num);
            }
        }

        return [...hits].sort((a, b) => a - b);
    } catch {
        return [];
    }
}
