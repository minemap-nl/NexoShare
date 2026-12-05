import { isBlindDropShare as isBlindDropFlags, type ShareCapabilityFlags } from './shareCapabilities';

/**
 * Blind Drop (Fase 4C): a share with allow_recipient_uploads accepts guest uploads only.
 * Everything that would reveal uploaded content (list, download, preview, thumbnail, zip) is owner-only.
 * Guest upload endpoints (upload-token, TUS, /uploads/:fileId/status) are intentionally NOT gated.
 */
export function isBlindDropShare(row: ShareCapabilityFlags | null | undefined): boolean {
    return isBlindDropFlags(row);
}

/** True when public/non-owner access to content must be refused. */
export function shouldDenyBlindDropAccess(
    row: ShareCapabilityFlags | null | undefined,
    isOwner: boolean
): boolean {
    return isBlindDropShare(row) && !isOwner;
}

type DenyResponse = {
    status(code: number): DenyResponse;
    send(body?: unknown): unknown;
    json(body?: unknown): unknown;
};

/** 403 for blind-drop content routes. Plain text by default; JSON for API-style callers. */
export function denyBlindDropPublic(res: DenyResponse, format: 'text' | 'json' = 'text'): void {
    if (format === 'json') {
        res.status(403).json({ error: 'Forbidden' });
        return;
    }
    res.status(403).send('Forbidden');
}

/**
 * Documentation of the route surface (also asserted in tests): which routes refuse non-owners on a
 * blind-drop share, and which stay open for guests.
 */
export const BLIND_DROP_DENIED_ROUTES = [
    'GET /api/public/shares/:id (files:[] only, no file metadata)',
    'POST /api/shares/:id/verify (files:[] only)',
    'ALL /api/shares/:id/files/:fileId (download, inline preview, HEAD, Range)',
    'POST /api/shares/:id/preview-file/:fileId',
    'POST /api/ui/payload',
    'GET /api/shares/:id/files/:fileId/thumbnail',
    'GET /api/shares/:id/download (zip)',
] as const;

export const BLIND_DROP_GUEST_ROUTES = [
    'POST /api/public/shares/:id/upload-token',
    'ALL /api/uploads/tus (upload-scoped token)',
    'GET /api/uploads/:fileId/status',
    'GET /api/public/reverse/:id',
    'POST /api/public/reverse/:id/verify|init|chunk|finalize',
] as const;
