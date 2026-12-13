import { test, expect } from '@playwright/test';
import { mockAuthenticatedApp } from './helpers';

test.describe('Auto-gallery lightbox', () => {
    test('gallery mode renders image grid and opens a preview', async ({ page }) => {
        await mockAuthenticatedApp(page);

        await page.route(
            (url) => url.pathname.startsWith('/api/public/shares/gallery-demo'),
            async (route) => {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        id: 'gallery-demo',
                        name: 'Gallery',
                        protected: false,
                        files: [
                            { id: 11, original_name: 'a.jpg', size: 1200, mime_type: 'image/jpeg' },
                            { id: 12, original_name: 'b.jpg', size: 1400, mime_type: 'image/jpeg' },
                            { id: 13, original_name: 'c.png', size: 900, mime_type: 'image/png' },
                        ],
                        view_mode: 'gallery',
                        effectiveViewMode: 'gallery',
                        appName: 'Nexo Share E2E',
                    }),
                });
            }
        );

        await page.route(
            (url) => url.pathname.includes('/api/shares/gallery-demo/files/'),
            async (route) => {
                const jpeg = Buffer.from(
                    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGcP//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAQUCf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQMBAT8Bf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQIBAT8Bf//Z',
                    'base64'
                );
                await route.fulfill({ status: 200, contentType: 'image/jpeg', body: jpeg });
            }
        );

        await page.goto('/s/gallery-demo');
        await expect(page.getByRole('heading', { name: 'Gallery' })).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTitle('a.jpg')).toBeVisible();
        await page.getByTitle('a.jpg').click();
        await expect(page.locator('.fixed.inset-0').first()).toBeVisible({ timeout: 10_000 });
    });
});
