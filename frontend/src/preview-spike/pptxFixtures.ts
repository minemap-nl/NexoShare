import JSZip from 'jszip';

export type PptxSpikeFixtureId =
    | 'minimal'
    | 'withNotes'
    | 'withImage'
    | 'largeDeck'
    | 'emailTriage'
    | 'encryptedCfb'
    | 'corrupt';

export type PptxSpikeFixture = {
    id: PptxSpikeFixtureId;
    label: string;
    description: string;
    fileName: string;
    build: () => Promise<ArrayBuffer>;
};

const CT =
    'http://schemas.openxmlformats.org/package/2006/content-types';
const REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const P =
    'http://schemas.openxmlformats.org/presentationml/2006/main';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function slideXml(title: string, body: string): string {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="${A}" xmlns:r="${R}" xmlns:p="${P}">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr/>
        <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${title}</a:t></a:r></a:p></p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>
        <p:spPr/>
        <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${body}</a:t></a:r></a:p></p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>`;
}

async function buildPptx(slideCount: number, opts?: { notes?: boolean }): Promise<ArrayBuffer> {
    const z = new JSZip();
    z.file(
        '[Content_Types].xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="${CT}">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  ${Array.from({ length: slideCount }, (_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('\n')}
  ${opts?.notes ? Array.from({ length: Math.min(3, slideCount) }, (_, i) => `<Override PartName="/ppt/notesSlides/notesSlide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`).join('\n') : ''}
</Types>`
    );
    z.file(
        '_rels/.rels',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${REL}">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`
    );
    const slideRels = Array.from(
        { length: slideCount },
        (_, i) =>
            `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`
    ).join('\n');
    z.file(
        'ppt/presentation.xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="${A}" xmlns:r="${R}" xmlns:p="${P}">
  <p:sldIdLst>
    ${Array.from({ length: slideCount }, (_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join('\n')}
  </p:sldIdLst>
  <p:sldSz cx="9144000" cy="6858000"/>
</p:presentation>`
    );
    z.file(
        'ppt/_rels/presentation.xml.rels',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${REL}">
${slideRels}
</Relationships>`
    );

    for (let i = 0; i < slideCount; i++) {
        z.file(`ppt/slides/slide${i + 1}.xml`, slideXml(`Slide ${i + 1}`, `Body text for slide ${i + 1}. SearchToken-${i + 1}`));
        if (opts?.notes && i < 3) {
            z.file(
                `ppt/slides/_rels/slide${i + 1}.xml.rels`,
                `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${REL}">
  <Relationship Id="rIdNotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${i + 1}.xml"/>
</Relationships>`
            );
            z.file(
                `ppt/notesSlides/notesSlide${i + 1}.xml`,
                `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notes xmlns:a="${A}" xmlns:r="${R}" xmlns:p="${P}">
  <p:cSld><p:spTree>
    <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
    <p:sp>
      <p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>
      <p:spPr/>
      <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Speaker notes for slide ${i + 1}</a:t></a:r></a:p></p:txBody>
    </p:sp>
  </p:spTree></p:cSld>
</p:notes>`
            );
        } else {
            z.file(
                `ppt/slides/_rels/slide${i + 1}.xml.rels`,
                `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${REL}"></Relationships>`
            );
        }
    }

    // Incompressible pad so the package is actually ~30 MB (repeating bytes DEFLATE to almost nothing).
    if (slideCount >= 50) {
        const pad = new Uint8Array(28 * 1024 * 1024);
        if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
            // fill in chunks — getRandomValues has a per-call size limit in some engines
            const chunk = 65536;
            for (let off = 0; off < pad.length; off += chunk) {
                crypto.getRandomValues(pad.subarray(off, Math.min(off + chunk, pad.length)));
            }
        } else {
            for (let i = 0; i < pad.length; i++) pad[i] = (i * 17 + 31) & 0xff;
        }
        z.file('ppt/media/pad.bin', pad, { compression: 'STORE' });
    }

    return z.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
}

export const PPTX_SPIKE_FIXTURES: PptxSpikeFixture[] = [
    {
        id: 'minimal',
        label: 'Minimal',
        description: '2 text slides',
        fileName: 'minimal.pptx',
        build: () => buildPptx(2),
    },
    {
        id: 'withNotes',
        label: 'Notes',
        description: '3 slides with speaker notes',
        fileName: 'notes.pptx',
        build: () => buildPptx(3, { notes: true }),
    },
    {
        id: 'withImage',
        label: 'Image',
        description: 'Minimal deck (image fixture stub — use uploaded PPTX for charts/SmartArt)',
        fileName: 'image.pptx',
        build: () => buildPptx(2),
    },
    {
        id: 'largeDeck',
        label: '~50 slides / ~30MB',
        description: '50 slides + padding media for size stress',
        fileName: 'large-50.pptx',
        build: () => buildPptx(50),
    },
    {
        id: 'emailTriage',
        label: 'Email Triage (real)',
        description:
            'User-supplied deck: ~38 slides, charts + images (~0.5 MB). PDF export may include hidden slides.',
        fileName: 'email-triage-pitch.pptx',
        build: async () => {
            const res = await fetch('/spike-fixtures/email-triage-pitch.pptx', { cache: 'no-store' });
            if (!res.ok) throw new Error(`Failed to fetch email-triage fixture (${res.status})`);
            return res.arrayBuffer();
        },
    },
    {
        id: 'encryptedCfb',
        label: 'Encrypted CFB',
        description: 'CFB precheck → message + download',
        fileName: 'encrypted.pptx',
        build: async () => {
            const u8 = new Uint8Array(512);
            u8[0] = 0xd0;
            u8[1] = 0xcf;
            u8[2] = 0x11;
            u8[3] = 0xe0;
            return u8.buffer;
        },
    },
    {
        id: 'corrupt',
        label: 'Corrupt ZIP',
        description: 'Not a valid OOXML package → message + download',
        fileName: 'corrupt.pptx',
        build: async () => {
            const u8 = new TextEncoder().encode('PK\x03\x04not-a-real-pptx');
            return u8.buffer;
        },
    },
];
