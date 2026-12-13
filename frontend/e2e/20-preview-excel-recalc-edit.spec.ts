import { test, expect, type Page } from '@playwright/test';
import { mockAuthenticatedApp } from './helpers';
import { createPreviewEgressMonitor } from './previewNoEgress';
import * as XLSX from 'xlsx';

/**
 * Synthetic rekentool (generated in-process — no personal workbooks in the repo).
 * Edits go through the formula bar; __NEXO_RECALC__ is only used as a locator/assert helper.
 */

type Hook = {
    getCellCenter: (ref: string) => { x: number; y: number } | null;
    getCellValue: (ref: string) => unknown;
};

function bookBuf(): Buffer {
    const wb = XLSX.utils.book_new();
    // A2 input, B2 = A2*10 (cached v), C2 label (not formula-referenced → not editable)
    const ws = XLSX.utils.aoa_to_sheet([
        ['in', 'out', 'note'],
        [2, { f: 'A2*10', v: 20, t: 'n' }, 'locked-label'],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Blad1');
    return Buffer.from(XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }) as Buffer);
}

async function hook(page: Page): Promise<Hook> {
    await expect
        .poll(async () =>
            page.evaluate(() =>
                Boolean((window as unknown as { __NEXO_RECALC__?: Hook }).__NEXO_RECALC__)
            )
        )
        .toBe(true);
    return {
        getCellCenter: (ref) =>
            page.evaluate(
                (r) =>
                    (window as unknown as { __NEXO_RECALC__: Hook }).__NEXO_RECALC__.getCellCenter(
                        r
                    ),
                ref
            ),
        getCellValue: (ref) =>
            page.evaluate(
                (r) =>
                    (window as unknown as { __NEXO_RECALC__: Hook }).__NEXO_RECALC__.getCellValue(r),
                ref
            ),
    };
}

async function clickCell(page: Page, ref: string) {
    const api = await hook(page);
    const pt = await api.getCellCenter(ref);
    expect(pt, `cell ${ref} center`).toBeTruthy();
    await page.mouse.click(pt!.x, pt!.y);
}

async function mockShare(page: Page, body: Buffer) {
    await page.route(
        (url) => url.pathname.startsWith('/api/public/shares/recalc-edit'),
        async (route) => {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    id: 'recalc-edit',
                    name: 'Recalc Edit',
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
        (url) => url.pathname.includes('/api/shares/recalc-edit/files/'),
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

test.describe('Excel recalc — synthetic edit flow', () => {
    test.describe.configure({ timeout: 180_000 });

    test('number edit remounts dependents; formula cell stays locked', async ({ page }) => {
        await mockAuthenticatedApp(page);
        const body = bookBuf();
        await mockShare(page, body);

        await page.goto('/s/recalc-edit');
        const monitor = createPreviewEgressMonitor(page);
        monitor.start();
        await page.getByLabel('Preview rekentool.xlsx').click();
        await expect(page.getByTestId('excel-recalc-edit-banner')).toBeVisible({
            timeout: 90_000,
        });
        await expect(page.getByTestId('excel-recalc-formula-bar')).toBeVisible();

        await clickCell(page, 'A2');
        await expect(page.getByTestId('excel-recalc-name-box')).toHaveText('A2');
        const input = page.getByTestId('excel-recalc-input');
        await expect(input).toBeVisible();
        await input.click();
        await input.fill('5');
        await input.press('Enter');
        await expect(page.getByTestId('excel-recalc-input-error')).toHaveCount(0);

        const api = await hook(page);
        await expect
            .poll(async () => api.getCellValue('B2'), { timeout: 60_000 })
            .toBe(50);

        await clickCell(page, 'B2');
        await expect(page.getByTestId('excel-recalc-formula-hint')).toBeVisible();
        await expect(page.getByTestId('excel-recalc-input')).toHaveCount(0);

        monitor.assertClean();
        monitor.stop();
    });

    test('invalid locale input shows error and does not commit', async ({ page }) => {
        await mockAuthenticatedApp(page);
        const body = bookBuf();
        await mockShare(page, body);

        await page.goto('/s/recalc-edit');
        await page.getByLabel('Preview rekentool.xlsx').click();
        await expect(page.getByTestId('excel-recalc-edit-banner')).toBeVisible({
            timeout: 90_000,
        });

        await clickCell(page, 'A2');
        const input = page.getByTestId('excel-recalc-input');
        await input.click();
        await input.fill('niet-een-getal');
        await input.press('Enter');
        await expect(page.getByTestId('excel-recalc-input-error')).toBeVisible();

        const api = await hook(page);
        expect(await api.getCellValue('B2')).toBe(20);
    });
});
