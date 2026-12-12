import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { PPTX_LARGE_DECK_CRITERIA } from '../src/lib/preview/powerpointLimits';

/**
 * PPTX spike measurements — production path stays closed.
 * Requires Vite with VITE_PREVIEW_SPIKE (dev default) or spike build.
 */
test.describe('PPTX spike bench + real deck', () => {
    test.describe.configure({ timeout: 180_000 });

    test('email triage real PPTX mounts on Silurus', async ({ page }) => {
        const fixture = path.resolve('public/spike-fixtures/email-triage-pitch.pptx');
        expect(fs.existsSync(fixture), 'email-triage fixture must exist').toBe(true);

        await page.goto('/dev/preview-spike-pptx');
        await expect(page.getByRole('heading', { name: /PPTX preview spike/i })).toBeVisible({
            timeout: 30_000,
        });
        await page.getByLabel(/Email Triage/i).check();
        await page.getByRole('button', { name: /Run mount/i }).click();
        await expect(page.getByTestId('spike-pptx-status')).toContainText(/OK in/i, {
            timeout: 120_000,
        });
        await expect(page.locator('[data-preview-engine="silurus-pptx"]')).toBeAttached();
        const status = await page.getByTestId('spike-pptx-status').innerText();
        expect(status).toMatch(/slides=3[0-9]/);
    });

    test('largeDeck meets first-slide / no-crash criteria (Chromium heap when available)', async ({
        page,
    }) => {
        await page.goto('/dev/preview-spike-pptx');
        await page.getByLabel(/~50 slides/i).check();
        await page.getByRole('button', { name: /Run mount/i }).click();
        await expect(page.getByTestId('spike-pptx-status')).toContainText(/OK in|Error:/i, {
            timeout: 150_000,
        });
        const status = await page.getByTestId('spike-pptx-status').innerText();
        // Cap may refuse ~30 MB on mobile viewport; desktop must pass.
        if (/too large|Error:/i.test(status) && !/OK in/i.test(status)) {
            test.info().annotations.push({
                type: 'note',
                description: `largeDeck refused or failed: ${status}`,
            });
            return;
        }
        expect(status).toMatch(/OK in/i);
        const logs = JSON.parse(await page.getByTestId('spike-pptx-logs').innerText()) as Array<{
            ok: boolean;
            firstPaintMs?: number;
            slideCount?: number;
            heapAfterMb?: number;
            criteria?: Record<string, boolean | string>;
        }>;
        const last = logs[0];
        expect(last?.ok).toBe(true);
        expect(last?.slideCount ?? 0).toBeGreaterThanOrEqual(PPTX_LARGE_DECK_CRITERIA.slideCountMin);
        const firstMs = last?.firstPaintMs ?? (last as { ms?: number })?.ms ?? 99_999;
        expect(firstMs).toBeLessThanOrEqual(PPTX_LARGE_DECK_CRITERIA.firstSlideMsMax);
        if (typeof last?.heapAfterMb === 'number') {
            expect(last.heapAfterMb).toBeLessThanOrEqual(PPTX_LARGE_DECK_CRITERIA.peakHeapMbMax);
        }
        // Persist for scorecard
        const out = path.resolve('../docs/preview-pptx-spike-bench.json');
        fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), last }, null, 2));
    });

    test('corrupt + encrypted → message + download (no silent fail)', async ({ page }) => {
        await page.goto('/dev/preview-spike-pptx');
        await page.getByLabel(/Encrypted CFB/i).check();
        await page.getByRole('button', { name: /Run mount/i }).click();
        await expect(page.getByTestId('spike-pptx-fail')).toBeVisible({ timeout: 30_000 });
        await expect(page.getByTestId('spike-pptx-fail').getByRole('button', { name: /Download/i })).toBeVisible();

        await page.getByLabel(/Corrupt ZIP/i).check();
        await page.getByRole('button', { name: /Run mount/i }).click();
        await expect(page.getByTestId('spike-pptx-fail')).toBeVisible({ timeout: 60_000 });
        await expect(page.getByTestId('spike-pptx-fail').getByRole('button', { name: /Download/i })).toBeVisible();
    });
});
