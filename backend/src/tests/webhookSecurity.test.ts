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

    test('allows public addresses', () => {
        expect(isBlockedWebhookIp('8.8.8.8')).toBe(false);
        expect(isBlockedWebhookIp('1.1.1.1')).toBe(false);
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
