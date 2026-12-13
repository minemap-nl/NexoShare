/**
 * Authorization for GET /uploads/:fileId/status.
 * Upload tokens must not learn other guests' scan results on the same share.
 */

export type UploadStatusToken = {
    shareId: string;
    fileIds?: string[];
    jti?: string;
};

export type UploadStatusFileRow = {
    share_id: string;
    uploaded_by_recipient?: boolean | null;
    upload_token_jti?: string | null;
};

export function canAccessUploadStatus(
    token: UploadStatusToken,
    fileId: string,
    row: UploadStatusFileRow
): boolean {
    if (!token?.shareId || row.share_id !== token.shareId) return false;
    if (token.fileIds?.includes(fileId)) return true;
    if (
        row.uploaded_by_recipient === true &&
        typeof token.jti === 'string' &&
        token.jti.length > 0 &&
        typeof row.upload_token_jti === 'string' &&
        row.upload_token_jti.length > 0 &&
        token.jti === row.upload_token_jti
    ) {
        return true;
    }
    return false;
}
