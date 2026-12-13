import JSZip from 'jszip';

export const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
export const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const CT_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';
export const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
export const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
export const WP_NS = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
export const PIC_NS = 'http://schemas.openxmlformats.org/drawingml/2006/picture';

export function escapeXml(s: string): string {
    return s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/** Word-like Normal + docDefaults: Calibri 11 pt (sz=22 half-points). */
export function wordLikeStylesXml(): string {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="${W_NS}">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/>
        <w:sz w:val="22"/>
        <w:szCs w:val="22"/>
        <w:lang w:val="nl-NL" w:eastAsia="nl-NL" w:bidi="ar-SA"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:after="160" w:line="276" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:qFormat/>
    <w:rPr>
      <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>
      <w:sz w:val="22"/>
      <w:szCs w:val="22"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:spacing w:before="240" w:after="120"/></w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>
      <w:b/>
      <w:sz w:val="32"/>
      <w:szCs w:val="32"/>
    </w:rPr>
  </w:style>
</w:styles>`;
}

export function packageRels(): string {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${REL_NS}">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
}

export function contentTypes(extraDefaults: string, overrides: string): string {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="${CT_NS}">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  ${extraDefaults}
  ${overrides}
</Types>`;
}

/** A4 in twips (ISO 216): 11906 × 16838. */
export const A4_W_TWIPS = 11906;
export const A4_H_TWIPS = 16838;

export function sectPrWithHeaderFooter(headerId = 'rIdH', footerId = 'rIdF'): string {
    return `<w:sectPr>
  <w:pgSz w:w="${A4_W_TWIPS}" w:h="${A4_H_TWIPS}"/>
  <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720"/>
  <w:headerReference w:type="default" r:id="${headerId}"/>
  <w:footerReference w:type="default" r:id="${footerId}"/>
</w:sectPr>`;
}

/** Two-column table with explicit tblGrid (Word-like). Widths in twentieths of a point. */
export function twoColTableXml(a: string, b: string, c: string, d: string): string {
    return `<w:tbl>
  <w:tblPr>
    <w:tblW w:w="9026" w:type="dxa"/>
    <w:tblBorders>
      <w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/>
      <w:left w:val="single" w:sz="4" w:space="0" w:color="000000"/>
      <w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/>
      <w:right w:val="single" w:sz="4" w:space="0" w:color="000000"/>
      <w:insideH w:val="single" w:sz="4" w:space="0" w:color="000000"/>
      <w:insideV w:val="single" w:sz="4" w:space="0" w:color="000000"/>
    </w:tblBorders>
  </w:tblPr>
  <w:tblGrid>
    <w:gridCol w:w="4513"/>
    <w:gridCol w:w="4513"/>
  </w:tblGrid>
  <w:tr>
    <w:tc><w:tcPr><w:tcW w:w="4513" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>${escapeXml(a)}</w:t></w:r></w:p></w:tc>
    <w:tc><w:tcPr><w:tcW w:w="4513" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>${escapeXml(b)}</w:t></w:r></w:p></w:tc>
  </w:tr>
  <w:tr>
    <w:tc><w:tcPr><w:tcW w:w="4513" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>${escapeXml(c)}</w:t></w:r></w:p></w:tc>
    <w:tc><w:tcPr><w:tcW w:w="4513" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>${escapeXml(d)}</w:t></w:r></w:p></w:tc>
  </w:tr>
</w:tbl>`;
}

/** ~2–3 MB JPEG at 3000×2000 (browser canvas); displayed small via drawing extent. */
export function largeJpegBytes(targetBytes = 2.2 * 1024 * 1024): Uint8Array {
    if (typeof document === 'undefined') return solidPngBytes(40, 80, 160);
    const c = document.createElement('canvas');
    c.width = 3000;
    c.height = 2000;
    const ctx = c.getContext('2d');
    if (!ctx) return solidPngBytes(40, 80, 160);
    const g = ctx.createLinearGradient(0, 0, 3000, 2000);
    g.addColorStop(0, '#1e3a5f');
    g.addColorStop(0.5, '#3d7ea6');
    g.addColorStop(1, '#c4a35a');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 3000, 2000);
    for (let i = 0; i < 80; i++) {
        ctx.fillStyle = `hsla(${(i * 17) % 360},60%,50%,0.35)`;
        ctx.beginPath();
        ctx.arc((i * 137) % 3000, (i * 97) % 2000, 40 + (i % 60), 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 96px Calibri, sans-serif';
    ctx.fillText('NexoShare large photo 3000×2000', 120, 1000);

    let quality = 0.92;
    let out = dataUrlToBytes(c.toDataURL('image/jpeg', quality));
    // Nudge quality to land near target size without another full paint.
    while (out.byteLength > targetBytes * 1.15 && quality > 0.4) {
        quality -= 0.08;
        out = dataUrlToBytes(c.toDataURL('image/jpeg', quality));
    }
    while (out.byteLength < targetBytes * 0.7 && quality < 0.95) {
        quality += 0.05;
        out = dataUrlToBytes(c.toDataURL('image/jpeg', quality));
    }
    return out;
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
    const data = dataUrl.split(',')[1] || '';
    const bin = atob(data);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

/** Tiny 64×40 PNG (blue block) — no external deps. */
export function tinyPngBytes(): Uint8Array {
    const b64 =
        'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAhUlEQVR4nO3YMQ0AIAwEwQ1/6kEFh4Q0JGf2A5hJ7rYAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwF0N4gAB6b0Y0QAAAABJRU5ErkJggg==';
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

/** Better recognizable 2×2 red/blue PNG via raw IHDR — use a hand-built minimal PNG. */
export function solidPngBytes(r: number, g: number, b: number): Uint8Array {
    // 8×8 solid PNG generated offline-style; fall back to tinyPng if needed.
    // Use canvas when available (browser spike); otherwise tiny placeholder.
    if (typeof document !== 'undefined') {
        const c = document.createElement('canvas');
        c.width = 120;
        c.height = 80;
        const ctx = c.getContext('2d');
        if (ctx) {
            ctx.fillStyle = `rgb(${r},${g},${b})`;
            ctx.fillRect(0, 0, 120, 80);
            ctx.fillStyle = '#fff';
            ctx.font = '14px sans-serif';
            ctx.fillText('IMG', 40, 48);
            const data = c.toDataURL('image/png').split(',')[1];
            const bin = atob(data);
            const out = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
            return out;
        }
    }
    return tinyPngBytes();
}

export function inlineDrawingXml(embedId: string, cxEmu = 914400, cyEmu = 609600): string {
    return `<w:r>
  <w:drawing>
    <wp:inline xmlns:wp="${WP_NS}" xmlns:a="${A_NS}" xmlns:pic="${PIC_NS}" distT="0" distB="0" distL="0" distR="0">
      <wp:extent cx="${cxEmu}" cy="${cyEmu}"/>
      <wp:docPr id="1" name="InlinePicture"/>
      <a:graphic>
        <a:graphicData uri="${PIC_NS}">
          <pic:pic>
            <pic:nvPicPr><pic:cNvPr id="0" name="inline.png"/><pic:cNvPicPr/></pic:nvPicPr>
            <pic:blipFill><a:blip r:embed="${embedId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
            <pic:spPr>
              <a:xfrm><a:off x="0" y="0"/><a:ext cx="${cxEmu}" cy="${cyEmu}"/></a:xfrm>
              <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
            </pic:spPr>
          </pic:pic>
        </a:graphicData>
      </a:graphic>
    </wp:inline>
  </w:drawing>
</w:r>`;
}

export function anchoredDrawingXml(
    embedId: string,
    cxEmu = 914400,
    cyEmu = 609600,
    opts?: { behindDoc?: boolean; name?: string }
): string {
    const behind = opts?.behindDoc ? '1' : '0';
    const wrap = opts?.behindDoc
        ? `<wp:wrapNone/>`
        : `<wp:wrapSquare wrapText="bothSides"/>`;
    return `<w:r>
  <w:drawing>
    <wp:anchor xmlns:wp="${WP_NS}" xmlns:a="${A_NS}" xmlns:pic="${PIC_NS}"
      distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="251658240"
      behindDoc="${behind}" locked="0" layoutInCell="1" allowOverlap="1">
      <wp:simplePos x="0" y="0"/>
      <wp:positionH relativeFrom="column"><wp:posOffset>457200</wp:posOffset></wp:positionH>
      <wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>
      <wp:extent cx="${cxEmu}" cy="${cyEmu}"/>
      ${wrap}
      <wp:docPr id="2" name="${opts?.name ?? 'AnchoredPicture'}"/>
      <a:graphic>
        <a:graphicData uri="${PIC_NS}">
          <pic:pic>
            <pic:nvPicPr><pic:cNvPr id="0" name="anchored.jpg"/><pic:cNvPicPr/></pic:nvPicPr>
            <pic:blipFill><a:blip r:embed="${embedId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
            <pic:spPr>
              <a:xfrm><a:off x="0" y="0"/><a:ext cx="${cxEmu}" cy="${cyEmu}"/></a:xfrm>
              <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
            </pic:spPr>
          </pic:pic>
        </a:graphicData>
      </a:graphic>
    </wp:anchor>
  </w:drawing>
</w:r>`;
}

export type BuildDocxOptions = {
    bodyInnerXml: string;
    headerText?: string;
    footerText?: string;
    media?: { name: string; bytes: Uint8Array; relId: string }[];
    extraDocRels?: string;
    extraContentTypes?: string;
};

export async function buildWordLikeDocx(opts: BuildDocxOptions): Promise<ArrayBuffer> {
    const zip = new JSZip();
    const mediaDefaults = opts.media?.length
        ? `<Default Extension="png" ContentType="image/png"/>
  <Default Extension="jpeg" ContentType="image/jpeg"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>`
        : '';
    zip.file(
        '[Content_Types].xml',
        contentTypes(
            mediaDefaults,
            `
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
  <Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
  ${opts.extraContentTypes ?? ''}`
        )
    );
    zip.folder('_rels')!.file('.rels', packageRels());

    const mediaRels =
        opts.media?.map(
            (m) =>
                `<Relationship Id="${m.relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.name}"/>`
        ) ?? [];

    zip.folder('word')!.folder('_rels')!.file(
        'document.xml.rels',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${REL_NS}">
  <Relationship Id="rIdH" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>
  <Relationship Id="rIdF" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
  <Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  ${mediaRels.join('\n  ')}
  ${opts.extraDocRels ?? ''}
</Relationships>`
    );

    zip.folder('word')!.file('styles.xml', wordLikeStylesXml());
    zip.folder('word')!.file(
        'header1.xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="${W_NS}"><w:p><w:pPr><w:pStyle w:val="Normal"/></w:pPr><w:r><w:t>${escapeXml(opts.headerText ?? 'NexoShare header')}</w:t></w:r></w:p></w:hdr>`
    );
    zip.folder('word')!.file(
        'footer1.xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="${W_NS}"><w:p><w:r><w:t>${escapeXml(opts.footerText ?? 'NexoShare footer')}</w:t></w:r></w:p></w:ftr>`
    );

    for (const m of opts.media ?? []) {
        zip.folder('word')!.folder('media')!.file(m.name, m.bytes);
    }

    zip.folder('word')!.file(
        'document.xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}">
  <w:body>
    ${opts.bodyInnerXml}
    ${sectPrWithHeaderFooter()}
  </w:body>
</w:document>`
    );

    return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
}
