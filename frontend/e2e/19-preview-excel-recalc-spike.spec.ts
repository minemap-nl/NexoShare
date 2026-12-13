import { test, expect } from '@playwright/test';
import { mockAuthenticatedApp } from './helpers';
import { createPreviewEgressMonitor } from './previewNoEgress';
import * as XLSX from 'xlsx';

/** Synthetic workbook — no personal fixtures. */
function bookBuf(): Buffer {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
        ['in', 'out'],
        [2, { f: 'A2*3', v: 6, t: 'n' }],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Blad1');
    return Buffer.from(XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }) as Buffer);
}

test.describe('Excel recalc (no egress)', () => {
    test.describe.configure({ timeout: 120_000 });

    test('edit-capable workbook: no egress while preview open', async ({ page }) => {
        await mockAuthenticatedApp(page);
        const body = bookBuf();
        await page.route(
            (url) => url.pathname.startsWith('/api/public/shares/recalc-spike'),
            async (route) => {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        id: 'recalc-spike',
                        name: 'Recalc Spike',
                        protected: false,
                        files: [
                            {
                                id: 1,
                                original_name: 'rekentool.xlsx',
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
            (url) => url.pathname.includes('/api/shares/recalc-spike/files/'),
            async (route) => {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/octet-stream',
                    body,
                    headers: { 'content-length': String(body.byteLength) },
                });
            }
        );

        await page.goto('/s/recalc-spike');
        const monitor = createPreviewEgressMonitor(page);
        monitor.start();
        await page.getByLabel('Preview rekentool.xlsx').click();
        await expect(page.getByTestId('excel-preview-host')).not.toHaveClass(/invisible/, {
            timeout: 90_000,
        });
        await expect(page.getByTestId('excel-recalc-edit-banner')).toBeVisible({
            timeout: 30_000,
        });
        monitor.assertClean();
        monitor.stop();
    });
});
