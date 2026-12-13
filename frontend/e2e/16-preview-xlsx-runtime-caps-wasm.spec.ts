import { test, expect } from '@playwright/test';
import { mockAuthenticatedApp } from './helpers';
import { createPreviewEgressMonitor } from './previewNoEgress';
import * as XLSX from 'xlsx';
import { makeMinimalDocx } from '../src/preview-spike/makeMinimalDocx';

function bookBuf(wb: XLSX.WorkBook): Buffer {
    return Buffer.from(XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }) as Buffer);
}

async function mockOfficeShare(
    page: import('@playwright/test').Page,
    id: string,
    title: string,
    fileName: string,
    body: Buffer,
    mime: string,
    viewMode: 'list' | 'gallery' = 'list',
    sizeOverride?: number
) {
    const size = sizeOverride ?? body.byteLength;
    await page.route(
        (url) => url.pathname.startsWith(`/api/public/shares/${id}`),
        async (route) => {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    id,
                    name: title,
                    protected: false,
                    files: [
                        {
                            id: 1,
                            original_name: fileName,
                            size,
                            mime_type: mime,
                        },
                    ],
                    view_mode: viewMode,
                    effectiveViewMode: viewMode,
                    appName: 'Nexo Share E2E',
                }),
            });
        }
    );
    await page.route(
        (url) => url.pathname.includes(`/api/shares/${id}/files/`),
        async (route) => {
            await route.fulfill({
                status: 200,
                contentType: 'application/octet-stream',
                body,
                headers: { 'content-length': String(body.byteLength) },
            });
        }
    );
}

test.describe('XLSX runtime fail / mobile caps / wasm isolation / knownSize gallery', () => {
    test.describe.configure({ timeout: 120_000 });

    test('Worker/CSP failure → SheetJS fallback + download banner', async ({ page }) => {
        await mockAuthenticatedApp(page);
        await page.addInitScript(() => {
            // Simulate proxy CSP override: block WASM compile + blob workers.
            const wasmFail = () => {
                throw new Error(
                    'WebAssembly.instantiate: Content Security Policy blocked wasm-unsafe-eval'
                );
            };
            window.WebAssembly.instantiate = wasmFail as typeof WebAssembly.instantiate;
            window.WebAssembly.compile = wasmFail as typeof WebAssembly.compile;
            if (typeof window.WebAssembly.instantiateStreaming === 'function') {
                window.WebAssembly.instantiateStreaming =
                    wasmFail as typeof WebAssembly.instantiateStreaming;
            }
            window.Worker = class BrokenWorker {
                constructor(_scriptURL?: string | URL, _options?: WorkerOptions) {
                    throw new Error(
                        "Failed to construct 'Worker': Content Security Policy blocked worker-src"
                    );
                }
            } as unknown as typeof Worker;
        });

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['A'], [1], [2]]), 'S1');
        const body = bookBuf(wb);
        await mockOfficeShare(
            page,
            'xlsx-csp-fail',
            'XLSX CSP Fail',
            'fallback.xlsx',
            body,
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );

        await page.goto('/s/xlsx-csp-fail');
        await page.getByLabel('Preview fallback.xlsx').click();
        await expect(page.getByTestId('excel-runtime-fallback-banner')).toBeVisible({
            timeout: 90_000,
        });
        await expect(
            page.getByTestId('excel-runtime-fallback-banner').getByRole('button', { name: /Download/i })
        ).toBeVisible();
        await expect(page.locator('[data-preview-engine="sheetjs-xlsx"]')).toBeVisible();
    });

    test('mobile viewport: known-size over 10 MB never fetches', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await mockAuthenticatedApp(page);
        let fetched = false;
        await page.route(
            (url) => url.pathname.startsWith('/api/public/shares/xlsx-mobile-cap'),
            async (route) => {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        id: 'xlsx-mobile-cap',
                        name: 'XLSX Mobile Cap',
                        protected: false,
                        files: [
                            {
                                id: 1,
                                original_name: 'big-mobile.xlsx',
                                size: 12 * 1024 * 1024,
                                mime_type:
                                    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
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
            (url) => url.pathname.includes('/api/shares/xlsx-mobile-cap/files/'),
            async (route) => {
                fetched = true;
                await route.fulfill({ status: 200, body: Buffer.from([]) });
            }
        );
        await page.goto('/s/xlsx-mobile-cap');
        await page.getByLabel('Preview big-mobile.xlsx').click();
        await expect(page.getByText(/too large for preview \(max 10 MB\)/i)).toBeVisible({
            timeout: 20_000,
        });
        expect(fetched).toBe(false);
    });

    test('gallery view: known-size over excel cap never fetches', async ({ page }) => {
        await mockAuthenticatedApp(page);
        let fetched = false;
        await page.route(
            (url) => url.pathname.startsWith('/api/public/shares/xlsx-gal-cap'),
            async (route) => {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        id: 'xlsx-gal-cap',
                        name: 'XLSX Gallery Cap',
                        protected: false,
                        files: [
                            {
                                id: 1,
                                original_name: 'huge-gal.xlsx',
                                size: 30 * 1024 * 1024,
                                mime_type:
                                    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                            },
                        ],
                        view_mode: 'gallery',
                        effectiveViewMode: 'gallery',
                        appName: 'Nexo Share E2E',
                    }),
                });
            }
        );
        await page.route(
            (url) => url.pathname.includes('/api/shares/xlsx-gal-cap/files/'),
            async (route) => {
                fetched = true;
                await route.fulfill({ status: 200, body: Buffer.from([]) });
            }
        );
        await page.goto('/s/xlsx-gal-cap');
        await expect(page.getByRole('heading', { name: 'XLSX Gallery Cap' })).toBeVisible({
            timeout: 20_000,
        });
        // Gallery tiles use title attribute.
        await page.getByTitle('huge-gal.xlsx').click();
        await expect(page.getByText(/too large for preview \(max 25 MB\)/i)).toBeVisible({
            timeout: 20_000,
        });
        expect(fetched).toBe(false);
    });

    test('xlsx opens without loading docx_parser.wasm; docx without xlsx_parser.wasm', async ({
        page,
    }) => {
        await mockAuthenticatedApp(page);
        const wasmHits: string[] = [];
        page.on('request', (req) => {
            const u = req.url();
            if (/\.wasm(\?|$)/i.test(u)) wasmHits.push(u);
        });

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['iso'], [1]]), 'S1');
        const xlsxBody = bookBuf(wb);
        await mockOfficeShare(
            page,
            'wasm-xlsx-only',
            'WASM XLSX',
            'only.xlsx',
            xlsxBody,
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );

        await page.goto('/s/wasm-xlsx-only');
        const monitor = createPreviewEgressMonitor(page);
        monitor.start();
        await page.getByLabel('Preview only.xlsx').click();
        await expect(page.getByTestId('excel-preview-host')).not.toHaveClass(/invisible/, {
            timeout: 90_000,
        });
        await page.waitForTimeout(1200);
        monitor.stop();
        monitor.assertClean();

        const xlsxPhase = [...wasmHits];
        expect(
            xlsxPhase.some((u) => /xlsx_parser/i.test(u)),
            `expected xlsx_parser.wasm among ${xlsxPhase.join('\n')}`
        ).toBe(true);
        expect(
            xlsxPhase.some((u) => /docx_parser/i.test(u)),
            `docx_parser must not load for xlsx: ${xlsxPhase.join('\n')}`
        ).toBe(false);

        // Close preview and open a docx share in a fresh navigation.
        wasmHits.length = 0;
        const docx = Buffer.from(await makeMinimalDocx(['WASM isolation DOCX.']));
        await mockOfficeShare(
            page,
            'wasm-docx-only',
            'WASM DOCX',
            'only.docx',
            docx,
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        );
        await page.goto('/s/wasm-docx-only');
        await page.getByLabel('Preview only.docx').click();
        await expect(page.getByTestId('word-preview-host')).not.toHaveClass(/invisible/, {
            timeout: 90_000,
        });
        await page.waitForTimeout(1200);

        const docxPhase = [...wasmHits];
        expect(
            docxPhase.some((u) => /docx_parser/i.test(u)),
            `expected docx_parser.wasm among ${docxPhase.join('\n')}`
        ).toBe(true);
        expect(
            docxPhase.some((u) => /xlsx_parser/i.test(u)),
            `xlsx_parser must not load for docx: ${docxPhase.join('\n')}`
        ).toBe(false);
    });
});
