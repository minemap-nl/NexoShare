import { describe, expect, it } from 'vitest';
import { gateOfficePreview, LEGACY_DOC_MESSAGE, LEGACY_PPT_MESSAGE } from './officePreviewGate';
import { ENCRYPTED_OFFICE_MESSAGE } from './detectEncryptedOffice';
import { SILURUS_DISABLED_MESSAGE } from './silurusKillSwitch';

describe('gateOfficePreview', () => {
    it('blocks when kill-switch config is set', () => {
        const r = gateOfficePreview({
            fileName: 'a.docx',
            kind: 'word',
            config: { disableSilurusPreview: true },
        });
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.message).toBe(SILURUS_DISABLED_MESSAGE);
    });

    it('blocks legacy .doc / .ppt', () => {
        expect(gateOfficePreview({ fileName: 'a.doc', kind: 'word' })).toEqual({
            ok: false,
            message: LEGACY_DOC_MESSAGE,
        });
        expect(gateOfficePreview({ fileName: 'a.ppt', kind: 'powerpoint' })).toEqual({
            ok: false,
            message: LEGACY_PPT_MESSAGE,
        });
    });

    it('blocks CFB magic', () => {
        const u8 = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]);
        const r = gateOfficePreview({
            fileName: 'a.docx',
            kind: 'word',
            bytes: u8.buffer,
        });
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.message).toBe(ENCRYPTED_OFFICE_MESSAGE);
    });

    it('allows modern packages', () => {
        const u8 = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
        expect(
            gateOfficePreview({ fileName: 'a.docx', kind: 'word', bytes: u8.buffer }).ok
        ).toBe(true);
    });
});
