import { fileExtension } from '../previewFileType';
import {
    ENCRYPTED_OFFICE_MESSAGE,
    isOleCfbPackage,
} from './detectEncryptedOffice';
import {
    isSilurusPreviewDisabled,
    SILURUS_DISABLED_MESSAGE,
    type SilurusKillSwitchConfig,
} from './silurusKillSwitch';

export type OfficeKind = 'word' | 'excel' | 'powerpoint';

export const LEGACY_DOC_MESSAGE =
    'Preview is not available for legacy .doc files. Download the file to open it in Word or convert it to .docx.';

export const LEGACY_PPT_MESSAGE =
    'Preview is not available for legacy .ppt files. Download the file to open it in PowerPoint or convert it to .pptx.';

/**
 * Shared pre-mount gates for Office viewers: kill-switch, legacy extension, CFB/encrypted.
 */
export function gateOfficePreview(opts: {
    fileName: string;
    kind: OfficeKind;
    bytes?: ArrayBuffer;
    config?: SilurusKillSwitchConfig | null;
}): { ok: true } | { ok: false; message: string } {
    if (isSilurusPreviewDisabled(opts.config)) {
        return { ok: false, message: SILURUS_DISABLED_MESSAGE };
    }

    const ext = fileExtension(opts.fileName);
    if (opts.kind === 'word' && ext === 'doc') {
        return { ok: false, message: LEGACY_DOC_MESSAGE };
    }
    if (opts.kind === 'powerpoint' && ext === 'ppt') {
        return { ok: false, message: LEGACY_PPT_MESSAGE };
    }

    if (opts.bytes && isOleCfbPackage(opts.bytes)) {
        return { ok: false, message: ENCRYPTED_OFFICE_MESSAGE };
    }

    return { ok: true };
}
