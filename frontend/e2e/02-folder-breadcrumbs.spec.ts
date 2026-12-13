import { test, expect } from '@playwright/test';
import { mockAuthenticatedApp } from './helpers';

test.describe('Folder breadcrumbs', () => {
    test('FileBrowser shows breadcrumb when navigating into a folder', async ({ page }) => {
        await mockAuthenticatedApp(page);

        await page.route(
            (url) => url.pathname.startsWith('/api/public/shares/demo-folder'),
            async (route) => {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        id: 'demo-folder',
                        name: 'Folder share',
                        protected: false,
                        files: [
                            { id: 1, original_name: 'Docs/readme.txt', size: 12 },
                            { id: 2, original_name: 'Docs/notes.txt', size: 8 },
                            { id: 3, original_name: 'photo.jpg', size: 100 },
                        ],
                        view_mode: 'list',
                        effectiveViewMode: 'list',
                        appName: 'Nexo Share E2E',
                    }),
                });
            }
        );

        await page.goto('/s/demo-folder');
        await expect(page.getByRole('heading', { name: 'Folder share' })).toBeVisible({ timeout: 20_000 });

        const docs = page.getByText('Docs', { exact: true }).first();
        await expect(docs).toBeVisible({ timeout: 10_000 });
        await docs.click();
        await expect(page.getByText('All files')).toBeVisible();
        await expect(page.getByText('readme.txt')).toBeVisible();
    });
});
