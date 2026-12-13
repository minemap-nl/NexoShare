import { test, expect } from '@playwright/test';
import { mockAuthenticatedApp } from './helpers';
import { createPreviewEgressMonitor } from './previewNoEgress';
import { makeMinimalDocx } from '../src/preview-spike/makeMinimalDocx';

/**
 * Against a real Docker image (E2E_BASE_URL → container):
 * - hashed .wasm → application/wasm + immutable cache + Content-Encoding gzip
 * - DOCX production preview: no egress + no CSP violations
 *
 * Skip when E2E_DOCKER≠1 (local Vite still covered by 06/09).
 */
const docker = process.env.E2E_DOCKER === '1';

test.describe('Docker image: wasm headers + DOCX no-egress', () => {
    test.skip(!docker, 'Set E2E_DOCKER=1 and E2E_BASE_URL to the container');

    test('hashed .wasm is application/wasm, compressed, immutable', async ({ request, baseURL }) => {
        expect(baseURL).toBeTruthy();
        const index = await request.get(`${baseURL}/`);
        expect(index.ok()).toBeTruthy();
        const html = await index.text();
        const wasmMatch = html.match(/\/assets\/[^"' ]+\.wasm/) || html.match(/assets\/[^"' ]+\.wasm/);
        // Also discover via JS chunk that imports wasm — fall back to asset listing probe
        let wasmPath = wasmMatch?.[0];
        if (!wasmPath) {
            const assetsIdx = await request.get(`${baseURL}/assets/`);
            // Express may 404 dir listing; scan index-linked scripts for wasm URL
            const scriptUrls = [...html.matchAll(/\/assets\/[^"' ]+\.js/g)].map((m) => m[0]);
            for (const script of scriptUrls.slice(0, 12)) {
                const js = await (await request.get(`${baseURL}${script}`)).text();
                const m = js.match(/\/assets\/[^"'\\\s]+\.wasm|assets\/[^"'\\\s]+\.wasm/);
                if (m) {
                    wasmPath = m[0].startsWith('/') ? m[0] : `/${m[0]}`;
                    break;
                }
            }
        }
        expect(wasmPath, 'expected a hashed .wasm asset in the production build').toBeTruthy();
        if (!wasmPath!.startsWith('/')) wasmPath = `/${wasmPath}`;

        const res = await request.get(`${baseURL}${wasmPath}`, {
            headers: { 'Accept-Encoding': 'gzip' },
        });
        expect(res.ok()).toBeTruthy();
        const ct = (res.headers()['content-type'] || '').toLowerCase();
        expect(ct).toContain('application/wasm');
        const cache = res.headers()['cache-control'] || '';
        expect(cache).toMatch(/immutable/i);
        expect(cache).toMatch(/max-age=31536000/);
        const encoding = (res.headers()['content-encoding'] || '').toLowerCase();
        expect(encoding).toMatch(/gzip|br/);
    });

    test('Word preview on share: no egress, no CSP violations', async ({ page }) => {
        await mockAuthenticatedApp(page);
        const docx = Buffer.from(await makeMinimalDocx(['Docker DOCX regression.']));

        const cspViolations: string[] = [];
        page.on('console', (msg) => {
            const t = msg.text();
            if (/content security policy|csp/i.test(t)) cspViolations.push(t);
        });
        page.on('pageerror', (err) => {
            if (/content security policy|csp/i.test(err.message)) cspViolations.push(err.message);
        });

        await page.route(
            (url) => url.pathname.startsWith('/api/public/shares/docx-docker'),
            async (route) => {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        id: 'docx-docker',
                        name: 'DOCX Docker',
                        protected: false,
                        files: [
                            {
                                id: 1,
                                original_name: 'sample.docx',
                                size: docx.byteLength,
                                mime_type:
                                    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                            },
                        ],
                        view_mode: 'list',
                        effectiveViewMode: 'list',
                        appName: 'Nexo Share E2E',
                    }),
                });
            }
        );

        await page.route(
            (url) => url.pathname.includes('/api/shares/docx-docker/files/'),
            async (route) => {
                await route.fulfill({
                    status: 200,
                    contentType:
                        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                    body: docx,
                    headers: { 'content-length': String(docx.byteLength) },
                });
            }
        );

        await page.goto('/s/docx-docker');
        await expect(page.getByRole('heading', { name: 'DOCX Docker' })).toBeVisible({
            timeout: 20_000,
        });

        const monitor = createPreviewEgressMonitor(page);
        monitor.start();
        await page.getByLabel(/Preview sample\.docx/i).click();
        await expect(page.getByTestId('word-preview-host')).not.toHaveClass(/invisible/, {
            timeout: 90_000,
        });
        await expect(page.locator('[data-preview-engine="silurus-docx"]')).toBeAttached();
        await page.waitForTimeout(2000);
        monitor.stop();
        monitor.assertClean();
        expect(cspViolations, cspViolations.join('\n')).toEqual([]);
    });
});
