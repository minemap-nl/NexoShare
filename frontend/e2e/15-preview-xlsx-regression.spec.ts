import { test, expect } from '@playwright/test';
import { mockAuthenticatedApp } from './helpers';
import { createPreviewEgressMonitor } from './previewNoEgress';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { buildFormatsAndCfFixture } from '../src/lib/preview/xlsxFormatsFixture';

function bookBuf(wb: XLSX.WorkBook): Buffer {
    return Buffer.from(XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }) as Buffer);
}

async function formulasNoCacheBuf(): Promise<Buffer> {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.aoa_to_sheet([
            ['A', 'B'],
            [2, { f: 'A2+1' }],
        ]),
        'Calc'
    );
    const z = await JSZip.loadAsync(bookBuf(wb));
    const sheet = await z.file('xl/worksheets/sheet1.xml')!.async('string');
    z.file(
        'xl/worksheets/sheet1.xml',
        sheet.replace(/<c([^>]*)>([\s\S]*?<f>[\s\S]*?<\/f>)([\s\S]*?)<\/c>/g, (_m, a, mid, rest) => {
            return `<c${a}>${mid}${String(rest).replace(/<v>[\s\S]*?<\/v>/g, '')}</c>`;
        })
    );
    return Buffer.from(await z.generateAsync({ type: 'nodebuffer' }));
}

async function mockXlsxShare(
    page: import('@playwright/test').Page,
    id: string,
    title: string,
    fileName: string,
    body: Buffer
) {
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
                            size: body.byteLength,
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

test.describe('XLSX production regression', () => {
    test.describe.configure({ timeout: 120_000 });

    test('Silurus multi-sheet xlsx: no egress, mounts', async ({ page }) => {
        await mockAuthenticatedApp(page);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['A'], [1]]), 'One');
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['B'], [2]]), 'Two');
        const body = bookBuf(wb);
        await mockXlsxShare(page, 'xlsx-multi', 'XLSX Multi', 'multi.xlsx', body);

        await page.goto('/s/xlsx-multi');
        await expect(page.getByRole('heading', { name: 'XLSX Multi' })).toBeVisible({
            timeout: 20_000,
        });
        const monitor = createPreviewEgressMonitor(page);
        monitor.start();
        await page.getByLabel('Preview multi.xlsx').click();
        await expect(page.getByTestId('excel-preview-host')).not.toHaveClass(/invisible/, {
            timeout: 90_000,
        });
        await expect(page.locator('[data-preview-engine="silurus-xlsx"]')).toBeAttached();
        await page.waitForTimeout(800);
        monitor.stop();
        monitor.assertClean();
    });

    test('formula banner when <f> without <v>', async ({ page }) => {
        await mockAuthenticatedApp(page);
        const body = await formulasNoCacheBuf();
        await mockXlsxShare(page, 'xlsx-fml', 'XLSX Formulas', 'nocache.xlsx', body);
        await page.goto('/s/xlsx-fml');
        await page.getByLabel('Preview nocache.xlsx').click();
        await expect(page.getByTestId('excel-formula-banner')).toBeVisible({ timeout: 60_000 });
        await expect(page.getByTestId('excel-formula-banner').getByRole('button', { name: /Download/i })).toBeVisible();
    });

    test('SheetJS .xls path uses React table engine', async ({ page }) => {
        await mockAuthenticatedApp(page);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Legacy'], [1]]), 'S1');
        const body = Buffer.from(XLSX.write(wb, { bookType: 'xls', type: 'buffer' }) as Buffer);

        await page.route(
            (url) => url.pathname.startsWith('/api/public/shares/xls-legacy'),
            async (route) => {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        id: 'xls-legacy',
                        name: 'XLS Legacy',
                        protected: false,
                        files: [
                            {
                                id: 1,
                                original_name: 'legacy.xls',
                                size: body.byteLength,
                                mime_type: 'application/vnd.ms-excel',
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
            (url) => url.pathname.includes('/api/shares/xls-legacy/files/'),
            async (route) => {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/octet-stream',
                    body,
                    headers: { 'content-length': String(body.byteLength) },
                });
            }
        );

        await page.goto('/s/xls-legacy');
        await page.getByLabel('Preview legacy.xls').click();
        await expect(page.getByTestId('excel-preview-host')).not.toHaveClass(/invisible/, {
            timeout: 60_000,
        });
        await expect(page.locator('[data-preview-engine="sheetjs-xlsx"]')).toBeVisible();
        await expect(page.getByRole('tab', { name: 'S1' })).toBeVisible();
    });

    test('formats fixture mounts without egress', async ({ page }) => {
        await mockAuthenticatedApp(page);
        const body = Buffer.from(await buildFormatsAndCfFixture());
        await mockXlsxShare(page, 'xlsx-fmt', 'XLSX Formats', 'formats.xlsx', body);
        await page.goto('/s/xlsx-fmt');
        await expect(page.getByRole('heading', { name: 'XLSX Formats' })).toBeVisible({
            timeout: 20_000,
        });
        const monitor = createPreviewEgressMonitor(page);
        monitor.start();
        await page.getByLabel('Preview formats.xlsx').click();
        await expect(page.getByTestId('excel-preview-host')).not.toHaveClass(/invisible/, {
            timeout: 90_000,
        });
        await page.waitForTimeout(800);
        monitor.stop();
        monitor.assertClean();
    });

    test('known-size over excel cap never fetches', async ({ page }) => {
        await mockAuthenticatedApp(page);
        let fetched = false;
        await page.route(
            (url) => url.pathname.startsWith('/api/public/shares/xlsx-cap'),
            async (route) => {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        id: 'xlsx-cap',
                        name: 'XLSX Cap',
                        protected: false,
                        files: [
                            {
                                id: 1,
                                original_name: 'huge.xlsx',
                                size: 30 * 1024 * 1024,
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
            (url) => url.pathname.includes('/api/shares/xlsx-cap/files/'),
            async (route) => {
                fetched = true;
                await route.fulfill({ status: 200, body: Buffer.from([]) });
            }
        );
        await page.goto('/s/xlsx-cap');
        await page.getByLabel('Preview huge.xlsx').click();
        await expect(page.getByText(/too large for preview \(max 25 MB\)/i)).toBeVisible({
            timeout: 20_000,
        });
        expect(fetched).toBe(false);
    });
});
