import { describe, expect, test } from 'bun:test';
import {
    buildContentSecurityPolicy,
    extractHttpOrigins,
    originFromBrandingUrl,
    parseExtraConnectOriginsFromEnv,
    sanitizeFrameAncestors,
} from '../lib/cspPolicy';

describe('cspPolicy', () => {
    test('originFromBrandingUrl accepts https and rejects relative paths', () => {
        expect(originFromBrandingUrl('https://audio.famretera.nl/web_images/logo.png')).toBe(
            'https://audio.famretera.nl'
        );
        expect(originFromBrandingUrl('/api/uploads/system/logo.png')).toBeNull();
        expect(originFromBrandingUrl('javascript:alert(1)')).toBeNull();
        expect(originFromBrandingUrl('')).toBeNull();
    });

    test('extractHttpOrigins deduplicates and includes OIDC issuer', () => {
        const origins = extractHttpOrigins(
            [
                'https://audio.famretera.nl/a.png',
                'https://audio.famretera.nl/b.png',
                '/api/uploads/system/x.png',
            ],
            'https://auth.example.com/realms/nexo'
        );
        expect(origins).toEqual(['https://audio.famretera.nl', 'https://auth.example.com']);
    });

    test('buildContentSecurityPolicy includes branding origin in connect-src and default-src', () => {
        const csp = buildContentSecurityPolicy({
            brandingUrls: ['https://audio.famretera.nl/web_images/login-logo-klein.png'],
        });
        expect(csp).toContain('connect-src');
        expect(csp).toContain('default-src');
        expect(csp).toContain('https://audio.famretera.nl');
        expect(csp).not.toContain('https://fonts.googleapis.com');
        expect(csp).not.toContain('https://fonts.gstatic.com');
        expect(csp).toContain("font-src 'self' data:");
        expect(csp).toContain("img-src 'self' data: blob: https:");
    });

    test('buildContentSecurityPolicy without branding keeps fonts self-hosted only', () => {
        const csp = buildContentSecurityPolicy({ brandingUrls: [] });
        expect(csp).not.toContain('https://fonts.googleapis.com');
        expect(csp).not.toContain('https://fonts.gstatic.com');
        expect(csp).toContain("font-src 'self' data:");
        expect(csp).not.toContain('https://audio.famretera.nl');
    });

    test('includes wasm-unsafe-eval and worker-src self+blob for Silurus WASM viewers', () => {
        const csp = buildContentSecurityPolicy();
        expect(csp).toContain("'wasm-unsafe-eval'");
        expect(csp).toContain("worker-src 'self' blob:");
    });

    test("default CSP includes frame-ancestors 'none'", () => {
        expect(buildContentSecurityPolicy()).toContain("frame-ancestors 'none'");
        expect(buildContentSecurityPolicy({ frameAncestors: '   ' })).toContain("frame-ancestors 'none'");
    });

    test('custom frameAncestors is emitted', () => {
        const csp = buildContentSecurityPolicy({ frameAncestors: 'https://a.com https://b.com' });
        expect(csp).toContain('frame-ancestors https://a.com https://b.com');
        expect(csp).not.toContain("frame-ancestors 'none'");
        expect(buildContentSecurityPolicy({ frameAncestors: '*' })).toContain('frame-ancestors *');
    });

    test('sanitizeFrameAncestors defaults to * when empty/unset', () => {
        expect(sanitizeFrameAncestors(undefined)).toBe('*');
        expect(sanitizeFrameAncestors('')).toBe('*');
        expect(sanitizeFrameAncestors('   ')).toBe('*');
    });

    test('sanitizeFrameAncestors keeps valid sources and normalizes origins', () => {
        expect(sanitizeFrameAncestors('https://a.com https://b.com/path')).toBe('https://a.com https://b.com');
        expect(sanitizeFrameAncestors("'self', http://localhost:3000")).toBe("'self' http://localhost:3000");
        expect(sanitizeFrameAncestors('https://*.example.com')).toBe('https://*.example.com');
        expect(sanitizeFrameAncestors('https://a.com *')).toBe('*');
    });

    test('sanitizeFrameAncestors rejects injection and bad schemes', () => {
        expect(sanitizeFrameAncestors("javascript:alert(1) data:text/html ftp://x.com")).toBe("'none'");
        expect(sanitizeFrameAncestors("https://a.com; script-src 'unsafe-inline'")).toBe("'none'");
        expect(sanitizeFrameAncestors("https://a.com https://b.com;x")).toBe('https://a.com');
        expect(sanitizeFrameAncestors("'unsafe-inline'")).toBe("'none'");
        expect(sanitizeFrameAncestors('https://a.com;')).toBe("'none'");
    });

    test('parseExtraConnectOriginsFromEnv parses comma-separated origins', () => {
        const extras = parseExtraConnectOriginsFromEnv(
            'https://audio.famretera.nl, https://cdn.example.com'
        );
        expect(extras).toContain('https://audio.famretera.nl');
        expect(extras).toContain('https://cdn.example.com');
    });
});
