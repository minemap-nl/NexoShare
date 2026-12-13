import JSZip from 'jszip';
import { makeMinimalDocx } from './makeMinimalDocx';
import {
    W_NS,
    R_NS,
    anchoredDrawingXml,
    buildWordLikeDocx,
    inlineDrawingXml,
    largeJpegBytes,
    solidPngBytes,
    twoColTableXml,
} from './ooxmlKit';

export type SpikeFixtureId =
    | 'minimal'
    | 'layout'
    | 'images'
    | 'longPages'
    | 'corrupt'
    | 'encrypted'
    | 'huge'
    | 'mediumPerf'
    | 'altChunk'
    | 'trackedChanges'
    | 'docm';

export type SpikeFixture = {
    id: SpikeFixtureId;
    label: string;
    description: string;
    fileName: string;
    encryptedCfb?: boolean;
    build: () => Promise<ArrayBuffer>;
};

async function makeLayoutDocx(): Promise<ArrayBuffer> {
    return buildWordLikeDocx({
        headerText: 'NexoShare spike header',
        footerText: 'Page footer — spike',
        bodyInnerXml: `
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Spike layout sample</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Normal"/></w:pPr>
      <w:r><w:t>Plain paragraph with mixed </w:t></w:r>
      <w:r><w:rPr><w:i/></w:rPr><w:t>italic</w:t></w:r>
      <w:r><w:t> and </w:t></w:r>
      <w:r><w:rPr><w:b/></w:rPr><w:t>bold</w:t></w:r>
      <w:r><w:t> (Calibri 11 pt docDefaults).</w:t></w:r>
    </w:p>
    ${twoColTableXml('Col A', 'Col B', '1', '2')}
    <w:p><w:r><w:t>End of sample — A4, Calibri 11, tblGrid, header/footer.</w:t></w:r></w:p>`,
    });
}

async function makeImagesDocx(): Promise<ArrayBuffer> {
    // Large photo (~2–3 MB JPEG 3000×2000) shown small (~2" wide).
    const largeJpeg = largeJpegBytes(2.2 * 1024 * 1024);
    const behindPng = solidPngBytes(200, 60, 40);
    // 2 inches wide display: 2 * 914400 EMU
    const smallCx = 2 * 914400;
    const smallCy = Math.round(smallCx * (2000 / 3000));
    return buildWordLikeDocx({
        headerText: 'Images fixture header',
        footerText: 'Images fixture footer',
        media: [
            { name: 'photo-large.jpg', bytes: largeJpeg, relId: 'rIdImgInline' },
            { name: 'behind.png', bytes: behindPng, relId: 'rIdImgBehind' },
        ],
        bodyInnerXml: `
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Large photo (small display) + behind-text anchor</w:t></w:r></w:p>
    <w:p><w:r><w:t>Inline: 3000×2000 JPEG (~2–3 MB) rendered at ~2″ width:</w:t></w:r></w:p>
    <w:p>${inlineDrawingXml('rIdImgInline', smallCx, smallCy)}</w:p>
    <w:p><w:r><w:t>Anchored image behind the following paragraphs (behindDoc=1).</w:t></w:r>
      ${anchoredDrawingXml('rIdImgBehind', 3 * 914400, 2 * 914400, { behindDoc: true, name: 'BehindText' })}
    </w:p>
    <w:p><w:r><w:t>Text over the behind-doc image — should remain readable on top of the floating picture.</w:t></w:r></w:p>
    <w:p><w:r><w:t>More overlay text for wrap/behind fidelity checks on phone and desktop.</w:t></w:r></w:p>
    ${twoColTableXml('Photo', 'Behind', 'inline small', 'anchored behind')}`,
    });
}

async function makeLongPagesDocx(): Promise<ArrayBuffer> {
    const paras: string[] = [];
    paras.push(
        `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Long pagination sample (no manual page breaks)</w:t></w:r></w:p>`
    );
    for (let i = 1; i <= 1100; i++) {
        paras.push(
            `<w:p><w:pPr><w:pStyle w:val="Normal"/></w:pPr><w:r><w:t xml:space="preserve">Paragraph ${i}: The quick brown fox jumps over the lazy dog. Pagination should flow naturally across pages without explicit breaks.</w:t></w:r></w:p>`
        );
        if (i === 200) {
            paras.push(twoColTableXml('Mid-doc A', 'Mid-doc B', '3', '4'));
        }
    }
    return buildWordLikeDocx({
        headerText: 'Long-doc header — NexoShare spike',
        footerText: 'Long-doc footer',
        bodyInnerXml: paras.join(''),
    });
}

async function makeCorruptDocx(): Promise<ArrayBuffer> {
    const good = await makeMinimalDocx(['corrupt fixture']);
    return good.slice(0, Math.max(32, Math.floor(good.byteLength / 3)));
}

async function makeEncryptedCfbStub(): Promise<ArrayBuffer> {
    const buf = new Uint8Array(512);
    buf[0] = 0xd0;
    buf[1] = 0xcf;
    buf[2] = 0x11;
    buf[3] = 0xe0;
    buf[4] = 0xa1;
    buf[5] = 0xb1;
    buf[6] = 0x1a;
    buf[7] = 0xe1;
    return buf.buffer;
}

async function makeHugeDocx(): Promise<ArrayBuffer> {
    const pad = 'x'.repeat(200_000);
    const paragraphs = Array.from({ length: 40 }, (_, i) => `Huge paragraph ${i}: ${pad}`);
    return makeMinimalDocx(paragraphs);
}

async function makeMediumPerfDocx(): Promise<ArrayBuffer> {
    const chunk = 'Mm'.repeat(5000);
    const paragraphs = Array.from({ length: 1200 }, (_, i) => `Perf ${i}: ${chunk}`);
    const deflated = await makeMinimalDocx(paragraphs);
    const re = await JSZip.loadAsync(deflated);
    return re.generateAsync({ type: 'arraybuffer', compression: 'STORE' });
}

/**
 * altChunk HTML with an intentional script marker.
 * After mount, check `window.__SPIKE_ALTCHUNK_XSS` — must stay unset if HTML is inert.
 */
async function makeAltChunkDocx(): Promise<ArrayBuffer> {
    const zip = new JSZip();
    // Reuse Word-like package via build then inject altChunk parts
    const base = await buildWordLikeDocx({
        headerText: 'altChunk header',
        footerText: 'altChunk footer',
        bodyInnerXml: `<w:p><w:r><w:t>placeholder</w:t></w:r></w:p>`,
    });
    const z = await JSZip.loadAsync(base);
    z.file(
        '[Content_Types].xml',
        (await z.file('[Content_Types].xml')!.async('string')).replace(
            '</Types>',
            `<Default Extension="html" ContentType="text/html"/></Types>`
        )
    );
    const rels = await z.file('word/_rels/document.xml.rels')!.async('string');
    z.file(
        'word/_rels/document.xml.rels',
        rels.replace(
            '</Relationships>',
            `<Relationship Id="rIdHtml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/aFChunk" Target="afchunk.html"/>
</Relationships>`
        )
    );
    z.file(
        'word/afchunk.html',
        `<!DOCTYPE html><html><body>
<p id="altchunk-body">altChunk HTML body (safe text)</p>
<script>window.__SPIKE_ALTCHUNK_XSS = 'executed';</script>
<img src="x" onerror="window.__SPIKE_ALTCHUNK_XSS = (window.__SPIKE_ALTCHUNK_XSS||'') + '+onerror'"/>
</body></html>`
    );
    z.file(
        'word/document.xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}">
  <w:body>
    <w:p><w:r><w:t>Before altChunk</w:t></w:r></w:p>
    <w:altChunk r:id="rIdHtml"/>
    <w:p><w:r><w:t>After altChunk</w:t></w:r></w:p>
    <w:sectPr/>
  </w:body>
</w:document>`
    );
    return z.generateAsync({ type: 'arraybuffer' });
}

async function makeTrackedChangesDocx(): Promise<ArrayBuffer> {
    return buildWordLikeDocx({
        headerText: 'Tracked changes fixture',
        footerText: 'revisions',
        bodyInnerXml: `
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Tracked changes sample</w:t></w:r></w:p>
    <w:p>
      <w:r><w:t>Plain text before. </w:t></w:r>
      <w:ins w:id="0" w:author="Spike" w:date="2024-01-15T10:00:00Z">
        <w:r><w:rPr><w:color w:val="008000"/></w:rPr><w:t>Inserted phrase. </w:t></w:r>
      </w:ins>
      <w:del w:id="1" w:author="Spike" w:date="2024-01-15T10:01:00Z">
        <w:r><w:rPr><w:color w:val="FF0000"/></w:rPr><w:delText>Deleted phrase. </w:delText></w:r>
      </w:del>
      <w:r><w:t>Plain text after.</w:t></w:r>
    </w:p>`,
    });
}

async function makeDocm(): Promise<ArrayBuffer> {
    const bytes = await makeLayoutDocx();
    const z = await JSZip.loadAsync(bytes);
    const ct = await z.file('[Content_Types].xml')!.async('string');
    z.file(
        '[Content_Types].xml',
        ct.replace(
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
            'application/vnd.ms-word.document.macroEnabled.main+xml'
        )
    );
    // Stub vbaProject so package is macro-enabled shaped (viewer ignores macros).
    z.file('word/vbaProject.bin', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
    const rels = await z.file('word/_rels/document.xml.rels')!.async('string');
    if (!rels.includes('vbaProject')) {
        z.file(
            'word/_rels/document.xml.rels',
            rels.replace(
                '</Relationships>',
                `<Relationship Id="rIdVba" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/>
</Relationships>`
            )
        );
    }
    return z.generateAsync({ type: 'arraybuffer' });
}

export const SPIKE_FIXTURES: SpikeFixture[] = [
    {
        id: 'minimal',
        label: 'Minimal',
        description: 'Calibri 11 pt Word-like smoke',
        fileName: 'minimal.docx',
        build: () => makeMinimalDocx(['Hello from NexoShare DOCX spike.', 'Second paragraph.']),
    },
    {
        id: 'layout',
        label: 'Layout',
        description: 'Heading1, table, header/footer, Calibri 11 docDefaults',
        fileName: 'layout.docx',
        build: makeLayoutDocx,
    },
    {
        id: 'images',
        label: 'Images',
        description: '3000×2000 JPEG shown small + anchored behind text; A4/tblGrid',
        fileName: 'images.docx',
        build: makeImagesDocx,
    },
    {
        id: 'longPages',
        label: 'Long (20+ pp)',
        description: '1100 flowing paragraphs, header/footer, mid-doc table',
        fileName: 'long-pages.docx',
        build: makeLongPagesDocx,
    },
    {
        id: 'corrupt',
        label: 'Corrupt',
        description: 'Truncated package — must fail clearly',
        fileName: 'corrupt.docx',
        build: makeCorruptDocx,
    },
    {
        id: 'encrypted',
        label: 'Encrypted (CFB)',
        description: 'D0 CF 11 E0 — adapter precheck, not engine-scored',
        fileName: 'encrypted.docx',
        encryptedCfb: true,
        build: makeEncryptedCfbStub,
    },
    {
        id: 'huge',
        label: 'Huge runs',
        description: 'Pathological 40×200KB runs — Silurus quota stress',
        fileName: 'huge.docx',
        build: makeHugeDocx,
    },
    {
        id: 'mediumPerf',
        label: 'Perf ~12MB',
        description: 'Many medium paragraphs — Slow 4G / heap',
        fileName: 'medium-perf.docx',
        build: makeMediumPerfDocx,
    },
    {
        id: 'altChunk',
        label: 'altChunk',
        description: 'HTML altChunk with script+onerror probe',
        fileName: 'altchunk.docx',
        build: makeAltChunkDocx,
    },
    {
        id: 'trackedChanges',
        label: 'Tracked changes',
        description: 'w:ins / w:del with showTrackedChanges',
        fileName: 'tracked-changes.docx',
        build: makeTrackedChangesDocx,
    },
    {
        id: 'docm',
        label: 'Macro (.docm)',
        description: 'Macro-enabled package; macros ignored by viewer',
        fileName: 'layout.docm',
        build: makeDocm,
    },
];

export async function downloadFixtureBytes(id: SpikeFixtureId): Promise<{ fileName: string; bytes: ArrayBuffer }> {
    const f = SPIKE_FIXTURES.find((x) => x.id === id);
    if (!f) throw new Error(`Unknown fixture ${id}`);
    return { fileName: f.fileName, bytes: await f.build() };
}
