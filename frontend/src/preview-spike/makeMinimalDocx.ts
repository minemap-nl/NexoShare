import {
    W_NS,
    buildWordLikeDocx,
    escapeXml,
} from './ooxmlKit';

/** Build a Word-like .docx (Calibri 11 pt docDefaults) for spike / automated checks. */
export async function makeMinimalDocx(paragraphs: string[]): Promise<ArrayBuffer> {
    const body = paragraphs
        .map(
            (t) =>
                `<w:p><w:pPr><w:pStyle w:val="Normal"/></w:pPr><w:r><w:t xml:space="preserve">${escapeXml(t)}</w:t></w:r></w:p>`
        )
        .join('');
    return buildWordLikeDocx({
        bodyInnerXml: body,
        headerText: 'NexoShare spike',
        footerText: 'minimal',
    });
}

export { escapeXml, W_NS };
