import { test, expect } from '@playwright/test';

/**
 * CSP must keep Silurus working: wasm-unsafe-eval + blob workers.
 * Runs against Docker / production-like baseURL (not Vite, which often has no CSP).
 */
const docker = process.env.E2E_DOCKER === '1';
const hasBase = !!process.env.E2E_BASE_URL;

test.describe('Silurus CSP header regression', () => {
    test.skip(!docker && !hasBase, 'Set E2E_DOCKER=1 (or E2E_BASE_URL to a Node/Docker app)');

    test("document CSP includes 'wasm-unsafe-eval' and worker-src 'self' blob:", async ({
        request,
        baseURL,
    }) => {
        expect(baseURL).toBeTruthy();
        const res = await request.get(`${baseURL}/`);
        expect(res.ok()).toBeTruthy();
        const csp = res.headers()['content-security-policy'] || '';
        expect(csp, 'missing Content-Security-Policy').toBeTruthy();
        expect(csp).toContain("'wasm-unsafe-eval'");
        expect(csp).toContain("worker-src 'self' blob:");
    });
});
