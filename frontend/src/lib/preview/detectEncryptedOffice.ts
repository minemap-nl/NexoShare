/** OLE Compound File (CFB) magic — password-protected / encrypted Office packages. */
const CFB_MAGIC = [0xd0, 0xcf, 0x11, 0xe0] as const;

export function isOleCfbPackage(bytes: ArrayBuffer | ArrayBufferView): boolean {
    const u =
        bytes instanceof ArrayBuffer
            ? new Uint8Array(bytes)
            : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (u.byteLength < 4) return false;
    return (
        u[0] === CFB_MAGIC[0] &&
        u[1] === CFB_MAGIC[1] &&
        u[2] === CFB_MAGIC[2] &&
        u[3] === CFB_MAGIC[3]
    );
}

export const ENCRYPTED_OFFICE_MESSAGE =
    'This file appears to be an encrypted Office document. Preview is not available — download the file and open it in Microsoft Office with the password.';
