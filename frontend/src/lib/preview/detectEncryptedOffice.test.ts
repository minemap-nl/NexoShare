import { describe, expect, it } from 'vitest';
import { isOleCfbPackage } from './detectEncryptedOffice';

describe('isOleCfbPackage', () => {
    it('detects D0 CF 11 E0', () => {
        const u = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0x00, 0x00]);
        expect(isOleCfbPackage(u.buffer)).toBe(true);
    });

    it('rejects ZIP/OOXML PK header', () => {
        const u = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]);
        expect(isOleCfbPackage(u.buffer)).toBe(false);
    });

    it('rejects short buffers', () => {
        expect(isOleCfbPackage(new Uint8Array([0xd0, 0xcf]).buffer)).toBe(false);
    });
});
