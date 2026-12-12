import { test, expect } from '@playwright/test';
import { mockAuthenticatedApp } from './helpers';
import { createPreviewEgressMonitor } from './previewNoEgress';

test.describe('Preview no-egress harness', () => {
    test('opening an image preview does not hit external origins', async ({ page }) => {
        await mockAuthenticatedApp(page);

        await page.route(
            (url) => url.pathname.startsWith('/api/public/shares/egress-demo'),
            async (route) => {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        id: 'egress-demo',
                        name: 'Egress Demo',
                        protected: false,
                        files: [
                            { id: 1, original_name: 'photo.jpg', size: 1200, mime_type: 'image/jpeg' },
                        ],
                        view_mode: 'gallery',
                        effectiveViewMode: 'gallery',
                        appName: 'Nexo Share E2E',
                    }),
                });
            }
        );

        await page.route(
            (url) => url.pathname.includes('/api/shares/egress-demo/files/'),
            async (route) => {
                const jpeg = Buffer.from(
                    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGcP//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAQUCf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQMBAT8Bf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQIBAT8Bf//Z',
                    'base64'
                );
                await route.fulfill({ status: 200, contentType: 'image/jpeg', body: jpeg });
            }
        );

        await page.goto('/s/egress-demo');
        await expect(page.getByRole('heading', { name: 'Egress Demo' })).toBeVisible({ timeout: 20_000 });

        const monitor = createPreviewEgressMonitor(page);
        monitor.start();
        await page.getByTitle('photo.jpg').click();
        await expect(page.locator('.fixed.inset-0').first()).toBeVisible({ timeout: 10_000 });
        // Allow lazy chunks + image decode to settle.
        await page.waitForTimeout(1500);
        monitor.stop();
        monitor.assertClean();
    });

    test('isAllowedPreviewOrigin rejects CDNs', async () => {
        const { isAllowedPreviewOrigin } = await import('./previewNoEgress');
        const app = 'http://127.0.0.1:5173';
        expect(isAllowedPreviewOrigin('http://127.0.0.1:5173/assets/x.js', app)).toBe(true);
        expect(isAllowedPreviewOrigin('blob:http://127.0.0.1:5173/abc', app)).toBe(true);
        expect(isAllowedPreviewOrigin('https://fonts.googleapis.com/css', app)).toBe(false);
        expect(isAllowedPreviewOrigin('https://cdn.jsdelivr.net/npm/x', app)).toBe(false);
        expect(isAllowedPreviewOrigin('https://unpkg.com/x', app)).toBe(false);
    });
});
