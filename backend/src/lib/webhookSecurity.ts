/**
 * SSRF-safe webhook delivery with DNS-rebinding protection.
 *
 * Flow: parse URL → optional WEBHOOK_ALLOWLIST → DNS resolve → validate every
 * address against private/link-local/loopback ranges → connect directly to a
 * validated IP while preserving Host + TLS SNI. Redirects are rejected; timeout 5s.
 */

import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import type { IncomingMessage } from 'node:http';

export class WebhookSecurityError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'WebhookSecurityError';
    }
}

const DEFAULT_TIMEOUT_MS = 5000;

/** Parse comma-separated WEBHOOK_ALLOWLIST hostnames (case-insensitive). */
export function parseWebhookAllowlist(raw: string | undefined | null): string[] {
    if (!raw || typeof raw !== 'string') return [];
    return raw
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
}

/**
 * True when the address is private, loopback, link-local, or otherwise unsafe
 * for outbound webhooks (unless the hostname is explicitly allowlisted).
 */
export function isBlockedWebhookIp(host: string | null | undefined): boolean {
    if (!host || typeof host !== 'string') return true;
    let h = host.trim().toLowerCase();

    if (h.startsWith('[') && h.includes(']')) {
        const end = h.indexOf(']');
        h = h.slice(1, end);
    }
    if (h.includes('.') && h.includes(':') && !h.includes('::')) {
        h = h.split(':')[0]!;
    }

    const ipv4Match = /^(\d{1,3})(?:\.(\d{1,3})){3}$/.exec(h);
    if (ipv4Match) {
        const octets = h.split('.');
        for (const o of octets) {
            if (o.length > 1 && o.startsWith('0')) return true;
            const n = Number(o);
            if (!Number.isInteger(n) || n < 0 || n > 255) return true;
        }
        h = octets.map((o) => String(Number(o))).join('.');
    }

    if (h === '169.254.169.254') return true;
    if (h.startsWith('fe80:')) return true;
    if (h.includes('fd00:ec2')) return true;

    if (h === 'localhost') return true;
    if (h === '0.0.0.0') return true;
    if (h === '::1' || h === '::') return true;

    if (h.startsWith('127.')) return true;
    if (h.startsWith('10.')) return true;
    if (h.startsWith('192.168.')) return true;
    if (h.startsWith('169.254.')) return true;

    if (h.startsWith('172.')) {
        const parts = h.split('.');
        if (parts.length > 1) {
            const second = parseInt(parts[1], 10);
            if (second >= 16 && second <= 31) return true;
        }
    }

    const v4MappedDotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(h);
    if (v4MappedDotted) return isBlockedWebhookIp(v4MappedDotted[1]);

    const v4MappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(h);
    if (v4MappedHex) {
        const hi = parseInt(v4MappedHex[1], 16);
        const lo = parseInt(v4MappedHex[2], 16);
        if (Number.isFinite(hi) && Number.isFinite(lo)) {
            const dotted = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
            return isBlockedWebhookIp(dotted);
        }
        return true;
    }

    if (h.startsWith('fc') || h.startsWith('fd')) return true;

    return false;
}

function looksLikeIpLiteral(host: string): boolean {
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return true;
    if (host.includes(':')) return true; // IPv6
    return false;
}

export type SafeWebhookPostOptions = {
    /** Override env WEBHOOK_ALLOWLIST. */
    allowlist?: string[];
    timeoutMs?: number;
    /** Injected for tests. */
    lookup?: typeof dns.lookup;
    /** Injected for tests — receives the final request options. */
    requestImpl?: (
        url: URL,
        connectIp: string,
        family: number,
        body: Buffer,
        timeoutMs: number
    ) => Promise<{ statusCode: number }>;
};

/**
 * Validate URL + DNS, then POST JSON to a resolved public IP (Host/SNI preserved).
 * Rejects redirects (3xx). Throws WebhookSecurityError on policy violations.
 */
export async function safeWebhookPost(
    urlStr: string,
    payload: unknown,
    opts: SafeWebhookPostOptions = {}
): Promise<{ statusCode: number }> {
    let url: URL;
    try {
        url = new URL(urlStr);
    } catch {
        throw new WebhookSecurityError('Invalid webhook URL');
    }

    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new WebhookSecurityError('Webhook URL must be http or https');
    }
    if (url.username || url.password) {
        throw new WebhookSecurityError('Webhook URL must not include credentials');
    }

    const allowlist =
        opts.allowlist ?? parseWebhookAllowlist(process.env.WEBHOOK_ALLOWLIST);
    const hostname = url.hostname.toLowerCase();
    const hostAllowlisted = allowlist.length > 0 && allowlist.includes(hostname);

    if (allowlist.length > 0 && !hostAllowlisted) {
        throw new WebhookSecurityError('Webhook host is not in WEBHOOK_ALLOWLIST');
    }

    const lookupFn = opts.lookup ?? dns.lookup;
    let addresses: { address: string; family: number }[];

    if (looksLikeIpLiteral(hostname)) {
        addresses = [{ address: hostname.replace(/^\[|\]$/g, ''), family: hostname.includes(':') ? 6 : 4 }];
    } else {
        try {
            const resolved = await lookupFn(hostname, { all: true, verbatim: true });
            addresses = Array.isArray(resolved)
                ? resolved.map((r) => ({ address: r.address, family: r.family }))
                : [{ address: (resolved as any).address, family: (resolved as any).family }];
        } catch {
            throw new WebhookSecurityError('DNS lookup failed');
        }
    }

    if (!addresses.length) {
        throw new WebhookSecurityError('DNS lookup returned no addresses');
    }

    // Anti-rebinding: every resolved address must be acceptable.
    for (const a of addresses) {
        if (isBlockedWebhookIp(a.address) && !hostAllowlisted) {
            throw new WebhookSecurityError('Webhook target resolves to a private or blocked address');
        }
    }

    const chosen = addresses[0]!;
    const body = Buffer.from(JSON.stringify(payload ?? {}), 'utf8');
    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    if (opts.requestImpl) {
        return opts.requestImpl(url, chosen.address, chosen.family, body, timeoutMs);
    }

    return postToValidatedIp(url, chosen.address, chosen.family, body, timeoutMs);
}

function hostHeaderValue(url: URL): string {
    // Preserve non-default ports in Host.
    if (url.port) return url.host;
    return url.hostname;
}

function postToValidatedIp(
    url: URL,
    connectIp: string,
    family: number,
    body: Buffer,
    timeoutMs: number
): Promise<{ statusCode: number }> {
    return new Promise((resolve, reject) => {
        const lib = url.protocol === 'https:' ? https : http;
        const port = url.port ? parseInt(url.port, 10) : url.protocol === 'https:' ? 443 : 80;

        const req = lib.request(
            {
                host: connectIp,
                family: family === 6 ? 6 : 4,
                port,
                path: `${url.pathname}${url.search}`,
                method: 'POST',
                headers: {
                    Host: hostHeaderValue(url),
                    'Content-Type': 'application/json',
                    'Content-Length': body.length,
                    'User-Agent': 'NexoShare-Webhook/1.0',
                    Accept: 'application/json, text/plain, */*',
                },
                // TLS SNI must remain the original hostname (not the IP).
                servername: url.hostname,
                timeout: timeoutMs,
                // Do not follow redirects — unset agent defaults that might.
            },
            (res: IncomingMessage) => {
                res.resume();
                const code = res.statusCode ?? 0;
                if (code >= 300 && code < 400) {
                    reject(new WebhookSecurityError('Webhook redirects are not allowed'));
                    return;
                }
                resolve({ statusCode: code });
            }
        );

        req.on('timeout', () => {
            req.destroy();
            reject(new WebhookSecurityError('Webhook request timed out'));
        });
        req.on('error', (err) => {
            reject(new WebhookSecurityError(err.message || 'Webhook request failed'));
        });

        req.write(body);
        req.end();
    });
}
