import { test, expect } from '@playwright/test';
import { mockAuthenticatedApp } from './helpers';
import { createPreviewEgressMonitor } from './previewNoEgress';
import { makeMinimalDocx } from '../src/preview-spike/makeMinimalDocx';
import * as XLSX from 'xlsx';
import fs from 'fs';
import path from 'path';

function bookBuf(wb: XLSX.WorkBook): Buffer {
    return Buffer.from(XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }) as Buffer);
}

async function mockShare(
    page: import('@playwright/test').Page,
    id: string,
    title: string,
    fileName: string,
    body: Buffer,
    mime: string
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
                            mime_type: mime,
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

test.describe('Office production path', () => {
    test.describe.configure({ timeout: 120_000 });

    test('kill-switch: disableSilurusPreview → message + download, no Silurus host', async ({
        page,
    }) => {
        await mockAuthenticatedApp(page, { disableSilurusPreview: true });
        const docx = Buffer.from(await makeMinimalDocx(['Kill switch doc.']));
        await mockShare(
            page,
            'kill-docx',
            'Kill DOCX',
            'kill.docx',
            docx,
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        );
        await page.goto('/s/kill-docx');
        await page.getByLabel('Preview kill.docx').click();
        await expect(page.getByText(/Office preview is temporarily disabled/i)).toBeVisible({
            timeout: 20_000,
        });
        await expect(page.getByRole('button', { name: /Download/i }).first()).toBeVisible();
        await expect(page.locator('[data-preview-engine="silurus-docx"]')).toHaveCount(0);
    });

    test('PPTX production: email triage fixture mounts without egress', async ({ page }) => {
        await mockAuthenticatedApp(page);
        const fixture = path.resolve('public/spike-fixtures/email-triage-pitch.pptx');
        test.skip(!fs.existsSync(fixture), 'email-triage fixture missing');
        const body = fs.readFileSync(fixture);
        await mockShare(
            page,
            'pptx-prod',
            'PPTX Prod',
            'pitch.pptx',
            body,
            'application/vnd.openxmlformats-officedocument.presentationml.presentation'
        );
        await page.goto('/s/pptx-prod');
        const monitor = createPreviewEgressMonitor(page);
        monitor.start();
        await page.getByLabel('Preview pitch.pptx').click();
        await expect(page.getByTestId('pptx-preview-host')).not.toHaveClass(/invisible/, {
            timeout: 90_000,
        });
        await expect(page.locator('[data-preview-engine="silurus-pptx"]')).toBeAttached();
        await page.waitForTimeout(1000);
        monitor.stop();
        monitor.assertClean();
    });

    test('legacy .ppt → message + download', async ({ page }) => {
        await mockAuthenticatedApp(page);
        const body = Buffer.from('not-a-real-ppt');
        await mockShare(page, 'ppt-legacy', 'PPT Legacy', 'old.ppt', body, 'application/vnd.ms-powerpoint');
        await page.goto('/s/ppt-legacy');
        await page.getByLabel('Preview old.ppt').click();
        await expect(page.getByText(/not available for legacy \.ppt/i)).toBeVisible({
            timeout: 20_000,
        });
    });

    test('xlsx still mounts with Silurus when kill-switch off', async ({ page }) => {
        await mockAuthenticatedApp(page);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['A'], [1]]), 'S1');
        const body = bookBuf(wb);
        await mockShare(
            page,
            'xlsx-prod-ok',
            'XLSX OK',
            'ok.xlsx',
            body,
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
        await page.goto('/s/xlsx-prod-ok');
        await page.getByLabel('Preview ok.xlsx').click();
        await expect(page.getByTestId('excel-preview-host')).not.toHaveClass(/invisible/, {
            timeout: 90_000,
        });
        await expect(page.locator('[data-preview-engine="silurus-xlsx"]')).toBeAttached();
    });
});
