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

function parseIpv6ToHextets(raw: string): number[] | null {
    // Strip optional zone id (e.g. %eth0, %25lo)
    const noZone = raw.split('%')[0]!;
    if (!noZone.includes(':')) return null;

    // Handle embedded dotted IPv4 tail (e.g. ::ffff:127.0.0.1 or ::127.0.0.1)
    let work = noZone;
    const lastColon = work.lastIndexOf(':');
    const tail = work.slice(lastColon + 1);
    if (tail.includes('.')) {
        const parts = tail.split('.');
        if (parts.length !== 4) return null;
        const octets: number[] = [];
        for (const p of parts) {
            if (!/^\d{1,3}$/.test(p) || (p.length > 1 && p.startsWith('0'))) return null;
            const n = Number(p);
            if (!Number.isInteger(n) || n < 0 || n > 255) return null;
            octets.push(n);
        }
        const hi = ((octets[0]! << 8) | octets[1]!).toString(16);
        const lo = ((octets[2]! << 8) | octets[3]!).toString(16);
        work = `${work.slice(0, lastColon + 1)}${hi}:${lo}`;
    }

    const halves = work.split('::');
    if (halves.length > 2) return null;
    const left = halves[0] ? halves[0].split(':') : [];
    const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
    const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
    if (missing < 0 || (halves.length === 1 && left.length !== 8)) return null;

    const full = [...left, ...Array(missing).fill('0'), ...right];
    if (full.length !== 8) return null;

    const hextets: number[] = [];
    for (const seg of full) {
        if (!/^[0-9a-f]{1,4}$/i.test(seg)) return null;
        hextets.push(parseInt(seg, 16));
    }
    return hextets;
}

function hextetsToIpv4(hi: number, lo: number): string {
    return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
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
    if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(h)) {
        h = h.split(':')[0]!;
    }

    if (h === 'localhost' || h.endsWith('.localhost')) return true;

    const ipv4Match = /^(\d{1,3})(?:\.(\d{1,3})){3}$/.exec(h);
    if (ipv4Match) {
        const octets = h.split('.');
        for (const o of octets) {
            if (o.length > 1 && o.startsWith('0')) return true;
            const n = Number(o);
            if (!Number.isInteger(n) || n < 0 || n > 255) return true;
        }
        const [a, b] = octets.map(Number);
        if (a === 0) return true; // 0.0.0.0/8
        if (a === 10) return true; // 10.0.0.0/8
        if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
        if (a === 127) return true; // 127.0.0.0/8
        if (a === 169 && b === 254) return true; // link-local / cloud metadata
        if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
        if (a === 192 && b === 168) return true; // 192.168.0.0/16
        if (a === 198 && (b === 18 || b === 19)) return true; // RFC 2544 benchmarking
        if (a >= 224) return true; // multicast (224/4) & reserved/broadcast (240/4)
        return false;
    }

    if (h.includes(':')) {
        const hextets = parseIpv6ToHextets(h);
        if (!hextets) return true; // malformed IPv6 → fail closed
        const [h0, h1, h2, h3, h4, h5, h6, h7] = hextets;
        const allZeroFirst6 = h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0;
        const allZeroFirst5 = h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0;

        // Unspecified ::/128 & loopback ::1/128
        if (allZeroFirst6 && h6 === 0 && (h7 === 0 || h7 === 1)) return true;
        // IPv4-compatible IPv6 ::/96 (WHATWG normalizes ::127.0.0.1 → ::7f00:1)
        if (allZeroFirst6) return isBlockedWebhookIp(hextetsToIpv4(h6, h7));
        // IPv4-mapped IPv6 ::ffff:0:0/96
        if (allZeroFirst5 && h5 === 0xffff) return isBlockedWebhookIp(hextetsToIpv4(h6, h7));
        // IPv4-translated SIIT ::ffff:0:0:0/96
        if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0xffff && h5 === 0) {
            return isBlockedWebhookIp(hextetsToIpv4(h6, h7));
        }
        // NAT64 well-known 64:ff9b::/96 & local-use 64:ff9b:1::/48
        if (h0 === 0x0064 && h1 === 0xff9b) {
            if (h2 === 1) return true;
            if (h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) {
                return isBlockedWebhookIp(hextetsToIpv4(h6, h7));
            }
        }
        // ULA fc00::/7 (fc00..fdff)
        if ((h0 & 0xfe00) === 0xfc00) return true;
        // Link-local fe80::/10 (fe80..febf)
        if ((h0 & 0xffc0) === 0xfe80) return true;
        // Multicast ff00::/8
        if ((h0 & 0xff00) === 0xff00) return true;
        return false;
    }

    return false;
}

export function looksLikeIpLiteral(host: string): boolean {
    const bare = host.trim().replace(/^\[|\]$/g, '');
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(bare)) return true;
    if (bare.includes(':')) return true; // IPv6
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
        let settled = false;
        const finish = (fn: () => void) => {
            if (settled) return;
            settled = true;
            clearTimeout(deadline);
            fn();
        };

        const reqOpts: https.RequestOptions = {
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
            timeout: timeoutMs,
        };
        // TLS SNI must remain the original DNS hostname (never an IP literal per RFC 6066).
        const bareHost = url.hostname.replace(/^\[|\]$/g, '');
        if (url.protocol === 'https:' && !looksLikeIpLiteral(bareHost)) {
            reqOpts.servername = bareHost;
        }

        const req = lib.request(reqOpts, (res: IncomingMessage) => {
            const code = res.statusCode ?? 0;
            // Discard response body immediately — avoids unbounded draining / slow-loris.
            res.destroy();
            finish(() => {
                if (code >= 300 && code < 400) {
                    reject(new WebhookSecurityError('Webhook redirects are not allowed'));
                    return;
                }
                resolve({ statusCode: code });
            });
        });

        const deadline = setTimeout(() => {
            req.destroy();
            finish(() => reject(new WebhookSecurityError('Webhook request timed out')));
        }, timeoutMs);

        req.on('timeout', () => {
            req.destroy();
            finish(() => reject(new WebhookSecurityError('Webhook request timed out')));
        });
        req.on('error', (err) => {
            finish(() => reject(new WebhookSecurityError(err.message || 'Webhook request failed')));
        });

        req.write(body);
        req.end();
    });
}
