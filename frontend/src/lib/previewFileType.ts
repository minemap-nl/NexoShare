/** Shared preview routing for FilePreviewModal and archive entry previews. */

export type PreviewKind =
    | 'restricted'
    | 'html'
    | 'image'
    | 'video'
    | 'audio'
    | 'pdf'
    | 'excel'
    | 'word'
    | 'powerpoint'
    | 'text'
    | 'archive'
    | 'unknown';

const RESTRICTED = new Set(['xhtml', 'svg', 'xml', 'php']);
const HTML = new Set(['html', 'htm']);
const IMAGE = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp']);
const VIDEO = new Set(['mp4', 'webm', 'ogg', 'mov', 'avi', 'mkv']);
const AUDIO = new Set(['mp3', 'wav', 'flac', 'm4a', 'aac']);
const EXCEL = new Set(['xlsx', 'xlsm', 'xls', 'csv', 'ods']);
const WORD = new Set(['docx', 'doc', 'docm']);
const POWERPOINT = new Set(['pptx', 'ppt']);
const TEXT = new Set([
    'txt', 'md', 'json', 'js', 'ts', 'tsx', 'jsx', 'css', 'yaml', 'yml', 'sql', 'py', 'sh', 'bat', 'env', 'log',
]);
const ARCHIVE = new Set(['zip']);

export function fileExtension(fileName: string): string {
    const base = fileName.split(/[/\\]/).pop() || fileName;
    const i = base.lastIndexOf('.');
    return i >= 0 ? base.slice(i + 1).toLowerCase() : '';
}

export function getPreviewKind(fileName: string, mimeType?: string): PreviewKind {
    const ext = fileExtension(fileName);

    if (RESTRICTED.has(ext)) return 'restricted';
    if (HTML.has(ext)) return 'html';
    if (IMAGE.has(ext)) return 'image';
    if (VIDEO.has(ext)) return 'video';
    if (AUDIO.has(ext)) return 'audio';
    if (ext === 'pdf') return 'pdf';
    if (EXCEL.has(ext)) return 'excel';
    if (WORD.has(ext)) return 'word';
    if (POWERPOINT.has(ext)) return 'powerpoint';
    if (TEXT.has(ext)) return 'text';
    if (ARCHIVE.has(ext) || mimeType === 'application/zip' || mimeType === 'application/x-zip-compressed') {
        return 'archive';
    }

    if (mimeType?.startsWith('image/')) return 'image';
    if (mimeType?.startsWith('video/')) return 'video';
    if (mimeType?.startsWith('audio/')) return 'audio';
    if (mimeType?.startsWith('text/')) return 'text';

    return 'unknown';
}
