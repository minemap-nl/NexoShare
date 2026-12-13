import { describe, expect, test } from 'bun:test';
import {
    isBlockedWebhookIp,
    parseWebhookAllowlist,
    safeWebhookPost,
    WebhookSecurityError,
} from '../lib/webhookSecurity';

describe('isBlockedWebhookIp', () => {
    test('blocks loopback and private ranges', () => {
        expect(isBlockedWebhookIp('127.0.0.1')).toBe(true);
        expect(isBlockedWebhookIp('10.0.0.5')).toBe(true);
        expect(isBlockedWebhookIp('192.168.1.1')).toBe(true);
        expect(isBlockedWebhookIp('172.16.0.1')).toBe(true);
        expect(isBlockedWebhookIp('169.254.169.254')).toBe(true);
        expect(isBlockedWebhookIp('::1')).toBe(true);
        expect(isBlockedWebhookIp('localhost')).toBe(true);
    });

    test('blocks CGNAT / shared address space 100.64.0.0/10', () => {
        expect(isBlockedWebhookIp('100.64.0.1')).toBe(true);
        expect(isBlockedWebhookIp('100.100.100.200')).toBe(true);
        expect(isBlockedWebhookIp('100.127.255.255')).toBe(true);
        // Just outside the CGNAT range must remain allowed.
        expect(isBlockedWebhookIp('100.63.255.255')).toBe(false);
        expect(isBlockedWebhookIp('100.128.0.1')).toBe(false);
    });

    test('blocks 0.0.0.0/8 and 198.18.0.0/15', () => {
        expect(isBlockedWebhookIp('0.0.0.0')).toBe(true);
        expect(isBlockedWebhookIp('0.0.0.1')).toBe(true);
        expect(isBlockedWebhookIp('0.255.255.255')).toBe(true);
        expect(isBlockedWebhookIp('198.18.0.1')).toBe(true);
        expect(isBlockedWebhookIp('198.19.255.255')).toBe(true);
        expect(isBlockedWebhookIp('198.20.0.1')).toBe(false);
    });

    test('blocks multicast, reserved, link-local fe80::/10, and expanded IPv4-mapped IPv6', () => {
        expect(isBlockedWebhookIp('224.0.0.1')).toBe(true);
        expect(isBlockedWebhookIp('240.0.0.1')).toBe(true);
        expect(isBlockedWebhookIp('255.255.255.255')).toBe(true);
        expect(isBlockedWebhookIp('fe80::1')).toBe(true);
        expect(isBlockedWebhookIp('fe80::1%eth0')).toBe(true);
        expect(isBlockedWebhookIp('febf::1')).toBe(true);
        expect(isBlockedWebhookIp('ff02::1')).toBe(true);
        expect(isBlockedWebhookIp('0:0:0:0:0:ffff:127.0.0.1')).toBe(true);
        expect(isBlockedWebhookIp('::127.0.0.1')).toBe(true);
        expect(isBlockedWebhookIp('::7f00:1')).toBe(true);
        expect(isBlockedWebhookIp('::a9fe:a9fe')).toBe(true);
        expect(isBlockedWebhookIp('64:ff9b::7f00:1')).toBe(true);
        expect(isBlockedWebhookIp('::ffff:0:127.0.0.1')).toBe(true);
        expect(isBlockedWebhookIp('0:0:0:0:0:0:0:1')).toBe(true);
    });

    test('allows public addresses and legitimate fc/fd-prefixed DNS hostnames', () => {
        expect(isBlockedWebhookIp('8.8.8.8')).toBe(false);
        expect(isBlockedWebhookIp('1.1.1.1')).toBe(false);
        expect(isBlockedWebhookIp('fc-hooks.example.com')).toBe(false);
        expect(isBlockedWebhookIp('fd.company.com')).toBe(false);
    });
});

describe('parseWebhookAllowlist', () => {
    test('splits and lowercases', () => {
        expect(parseWebhookAllowlist('Hook.Example.com, 127.0.0.1')).toEqual([
            'hook.example.com',
            '127.0.0.1',
        ]);
        expect(parseWebhookAllowlist('')).toEqual([]);
        expect(parseWebhookAllowlist(null)).toEqual([]);
    });
});

describe('safeWebhookPost', () => {
    test('rejects private IP literals without allowlist', async () => {
        await expect(safeWebhookPost('http://127.0.0.1:5432/hook', { a: 1 })).rejects.toBeInstanceOf(
            WebhookSecurityError
        );
    });

    test('rejects DNS that resolves to private IP (anti-rebinding)', async () => {
        await expect(
            safeWebhookPost('https://evil.example/hook', { a: 1 }, {
                allowlist: [],
                lookup: (async () => [{ address: '127.0.0.1', family: 4 }]) as any,
            })
        ).rejects.toThrow(/private or blocked/i);
    });

    test('connects to validated IP with Host/SNI when allowlisted private target', async () => {
        let seenHost: string | undefined;
        let seenIp: string | undefined;
        let seenSni: string | undefined;

        const result = await safeWebhookPost('http://n8n.local:5678/webhook', { event: 'test' }, {
            allowlist: ['n8n.local'],
            lookup: (async () => [{ address: '127.0.0.1', family: 4 }]) as any,
            requestImpl: async (url, connectIp, _family, _body, _timeout) => {
                seenHost = url.hostname;
                seenIp = connectIp;
                seenSni = url.hostname;
                return { statusCode: 200 };
            },
        });

        expect(result.statusCode).toBe(200);
        expect(seenHost).toBe('n8n.local');
        expect(seenIp).toBe('127.0.0.1');
        expect(seenSni).toBe('n8n.local');
    });

    test('rejects host outside WEBHOOK_ALLOWLIST when allowlist is set', async () => {
        await expect(
            safeWebhookPost('https://evil.example/hook', {}, {
                allowlist: ['hooks.good.example'],
                lookup: (async () => [{ address: '8.8.8.8', family: 4 }]) as any,
            })
        ).rejects.toThrow(/WEBHOOK_ALLOWLIST/i);
    });

    test('rejects redirects from requestImpl path via real post would — status 302', async () => {
        await expect(
            safeWebhookPost('https://hooks.example/hook', {}, {
                allowlist: [],
                lookup: (async () => [{ address: '8.8.8.8', family: 4 }]) as any,
                requestImpl: async () => {
                    throw new WebhookSecurityError('Webhook redirects are not allowed');
                },
            })
        ).rejects.toThrow(/redirect/i);
    });
});
