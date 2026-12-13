/**
 * Share lifecycle notifications: email + SSRF-safe webhook dispatch.
 * Events: first_view | first_download | recipient_upload | expiry_soon
 */

import type { Pool } from 'pg';
import { safeWebhookPost, WebhookSecurityError } from './webhookSecurity';

export type NotifyEvent = 'first_view' | 'first_download' | 'recipient_upload' | 'expiry_soon';

export type ShareNotifyRow = {
    id: string;
    name?: string | null;
    user_id: number;
    webhook_url?: string | null;
    notify_first_view?: boolean | null;
    notify_first_download?: boolean | null;
    notify_recipient_upload?: boolean | null;
    notify_expiry?: boolean | null;
};

type SendEmailFn = (
    to: string,
    subject: string,
    rawMessage: string,
    ctaLink?: string,
    ctaText?: string
) => Promise<boolean>;

type LogAuditFn = (
    userId: number | null,
    action: string,
    resourceType: string,
    resourceId: string,
    req: unknown,
    details?: unknown
) => Promise<void>;

export type NotifyDeps = {
    pool: Pool;
    sendEmail: SendEmailFn;
    logAudit?: LogAuditFn;
    getBaseUrl: (req?: unknown) => string;
    req?: unknown;
    /** When true (DEMO_MODE), outbound webhook HTTP requests are suppressed. */
    demoMode?: boolean;
};

function eventEnabled(share: ShareNotifyRow, event: NotifyEvent): boolean {
    switch (event) {
        case 'first_view':
            return share.notify_first_view === true;
        case 'first_download':
            return share.notify_first_download === true;
        case 'recipient_upload':
            return share.notify_recipient_upload === true;
        case 'expiry_soon':
            // Soft-expiry defaults on unless explicitly disabled.
            return share.notify_expiry !== false;
        default:
            return false;
    }
}

function eventLabel(event: NotifyEvent): string {
    switch (event) {
        case 'first_view':
            return 'first viewed';
        case 'first_download':
            return 'first downloaded';
        case 'recipient_upload':
            return 'received a recipient upload';
        case 'expiry_soon':
            return 'expires within 24 hours';
        default:
            return event;
    }
}

function escapeBasic(s: string): string {
    return s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * Fire email + webhook for a share event. Errors are logged; never thrown to callers.
 */
export async function dispatchShareNotification(
    deps: NotifyDeps,
    share: ShareNotifyRow,
    event: NotifyEvent,
    extra?: { extendUrl?: string; detailHtml?: string; fileCount?: number }
): Promise<void> {
    if (!eventEnabled(share, event)) return;

    const shareName = (share.name || 'Share').toString();
    const baseUrl = deps.getBaseUrl(deps.req);
    const dashboardLink = `${baseUrl}/`;
    const ctaLink = extra?.extendUrl || dashboardLink;
    const ctaText = extra?.extendUrl ? 'Extend share' : 'Open Nexo Share';

    try {
        const creator = await deps.pool.query('SELECT email FROM users WHERE id = $1', [share.user_id]);
        const email = creator.rows[0]?.email as string | undefined;
        if (email) {
            const detail =
                extra?.detailHtml ||
                `<p>Your share <strong>${escapeBasic(shareName)}</strong> was ${eventLabel(event)}.</p>`;
            await deps.sendEmail(
                email,
                event === 'expiry_soon'
                    ? `Share "${shareName}" expires soon`
                    : `Share "${shareName}" — ${eventLabel(event)}`,
                detail,
                ctaLink,
                ctaText
            );
        }
    } catch (e: any) {
        console.error(`Share notify email failed (${event}/${share.id}):`, e?.message || e);
    }

    const webhookUrl = typeof share.webhook_url === 'string' ? share.webhook_url.trim() : '';
    if (!webhookUrl) return;
    if (deps.demoMode) {
        console.log(`[DEMO] Webhook not sent — Event: ${event}, Share: ${share.id}`);
        return;
    }

    const payload = {
        event,
        shareId: share.id,
        shareName,
        timestamp: new Date().toISOString(),
        extendUrl: extra?.extendUrl ?? null,
        fileCount: extra?.fileCount ?? null,
    };

    try {
        await safeWebhookPost(webhookUrl, payload);
        if (deps.logAudit) {
            await deps.logAudit(share.user_id, 'webhook.dispatched', 'share', share.id, deps.req as any, {
                event,
            });
        }
    } catch (e: any) {
        const msg = e instanceof WebhookSecurityError ? e.message : e?.message || String(e);
        console.error(`Webhook failed (${event}/${share.id}):`, msg);
        if (deps.logAudit) {
            await deps.logAudit(share.user_id, 'webhook.failed', 'share', share.id, deps.req as any, {
                event,
                error: msg,
            });
        }
    }
}

/** Mark first view (once) and notify. Safe on every public share page load. */
export async function recordFirstView(deps: NotifyDeps, shareId: string): Promise<void> {
    const res = await deps.pool.query(
        `UPDATE shares
         SET first_viewed_at = COALESCE(first_viewed_at, NOW())
         WHERE id = $1 AND first_viewed_at IS NULL AND notify_first_view = TRUE
         RETURNING id, name, user_id, webhook_url, notify_first_view, notify_first_download,
                   notify_recipient_upload, notify_expiry`,
        [shareId]
    );
    if (res.rows.length === 0) return;
    await dispatchShareNotification(deps, res.rows[0], 'first_view');
}

/** Mark first download (once) and notify. */
export async function recordFirstDownload(deps: NotifyDeps, shareId: string): Promise<void> {
    const res = await deps.pool.query(
        `UPDATE shares
         SET first_downloaded_at = COALESCE(first_downloaded_at, NOW())
         WHERE id = $1 AND first_downloaded_at IS NULL AND notify_first_download = TRUE
         RETURNING id, name, user_id, webhook_url, notify_first_view, notify_first_download,
                   notify_recipient_upload, notify_expiry`,
        [shareId]
    );
    if (res.rows.length === 0) return;
    await dispatchShareNotification(deps, res.rows[0], 'first_download');
}
