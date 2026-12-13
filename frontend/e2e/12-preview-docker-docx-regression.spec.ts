import { test, expect } from '@playwright/test';
import { mockAuthenticatedApp } from './helpers';
import { createPreviewEgressMonitor } from './previewNoEgress';
import { SPIKE_FIXTURES } from '../src/preview-spike/fixtures';

/**
 * DOCX production regression against Docker image (WordPreview path, not /dev spike).
 * Requires E2E_DOCKER=1 and E2E_BASE_URL pointing at the container.
 */
const docker = process.env.E2E_DOCKER === '1';

async function mockDocxShare(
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
                                fileName.endsWith('.docm')
                                    ? 'application/vnd.ms-word.document.macroEnabled.12'
                                    : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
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

test.describe('Docker DOCX production regression', () => {
    test.skip(!docker, 'Set E2E_DOCKER=1 and E2E_BASE_URL to the container');
    test.describe.configure({ timeout: 120_000 });

    test('layout fixture: no egress, download from t=0, Silurus mounts', async ({ page }) => {
        await mockAuthenticatedApp(page);
        const fixture = SPIKE_FIXTURES.find((f) => f.id === 'layout')!;
        const body = Buffer.from(await fixture.build());
        await mockDocxShare(page, 'docx-layout', 'Layout Share', fixture.fileName, body);

        const csp: string[] = [];
        page.on('console', (m) => {
            if (/content security policy|csp/i.test(m.text())) csp.push(m.text());
        });

        await page.goto('/s/docx-layout');
        await expect(page.getByRole('heading', { name: 'Layout Share' })).toBeVisible({
            timeout: 20_000,
        });

        const monitor = createPreviewEgressMonitor(page);
        monitor.start();
        await page.getByLabel(`Preview ${fixture.fileName}`).click();
        // Download available while loading / ready
        await expect(page.getByRole('button', { name: /download/i }).first()).toBeVisible({
            timeout: 10_000,
        });
        await expect(page.getByTestId('word-preview-host')).not.toHaveClass(/invisible/, {
            timeout: 90_000,
        });
        await expect(page.locator('[data-preview-engine="silurus-docx"]')).toBeAttached();
        await page.waitForTimeout(1500);
        monitor.stop();
        monitor.assertClean();
        expect(csp).toEqual([]);
    });

    test('tracked changes + docm mount without egress', async ({ page }) => {
        await mockAuthenticatedApp(page);

        for (const id of ['trackedChanges', 'docm'] as const) {
            const fixture = SPIKE_FIXTURES.find((f) => f.id === id)!;
            const body = Buffer.from(await fixture.build());
            const shareId = `docx-${id}`;
            await mockDocxShare(page, shareId, fixture.label, fixture.fileName, body);

            await page.goto(`/s/${shareId}`);
            await expect(page.getByRole('heading', { name: fixture.label })).toBeVisible({
                timeout: 20_000,
            });
            const monitor = createPreviewEgressMonitor(page);
            monitor.start();
            await page.getByLabel(`Preview ${fixture.fileName}`).click();
            await expect(page.getByTestId('word-preview-host')).not.toHaveClass(/invisible/, {
                timeout: 90_000,
            });
            await expect(page.locator('[data-preview-engine="silurus-docx"]')).toBeAttached();
            await page.waitForTimeout(1000);
            monitor.stop();
            monitor.assertClean();
            await page.keyboard.press('Escape');
        }
    });
});
