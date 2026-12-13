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
        // Flat share without folders must NOT show the "Show all" toggle chip.
        await expect(page.getByRole('button', { name: /Show all/i })).toHaveCount(0);

        await page.getByTitle('a.jpg').click();
        await expect(page.locator('.fixed.inset-0').first()).toBeVisible({ timeout: 10_000 });
        // Lightbox navigation moves to the next image.
        await page.getByRole('button', { name: 'Next item' }).click();
        await expect(page.getByRole('heading', { name: 'b.jpg' })).toBeVisible();
    });

    test('folders appear above media, non-media below, and All media flattens across folders', async ({ page }) => {
        await mockAuthenticatedApp(page);

        await page.route(
            (url) => url.pathname.startsWith('/api/public/shares/mixed-gallery'),
            async (route) => {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        id: 'mixed-gallery',
                        name: 'Holiday 2026',
                        protected: false,
                        files: [
                            { id: 1, original_name: 'cover.jpg', size: 240000, mime_type: 'image/jpeg', width: 1600, height: 1000 },
                            { id: 2, original_name: 'Offerte.pdf', size: 120000, mime_type: 'application/pdf' },
                            { id: 3, original_name: 'Trip/beach.jpg', size: 320000, mime_type: 'image/jpeg', width: 1200, height: 1600 },
                            { id: 4, original_name: 'Trip/clip.mp4', size: 1500000, mime_type: 'video/mp4' },
                            { id: 5, original_name: 'Trip/notes.txt', size: 1024, mime_type: 'text/plain' },
                        ],
                        view_mode: 'gallery',
                        effectiveViewMode: 'gallery',
                        appName: 'Nexo Share E2E',
                    }),
                });
            }
        );

        await page.route(
            (url) => url.pathname.includes('/api/shares/mixed-gallery/files/'),
            async (route) => {
                const jpeg = Buffer.from(
                    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGcP//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAQUCf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQMBAT8Bf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQIBAT8Bf//Z',
                    'base64'
                );
                await route.fulfill({ status: 200, contentType: 'image/jpeg', body: jpeg });
            }
        );

        await page.goto('/s/mixed-gallery');
        await expect(page.getByRole('heading', { name: 'Holiday 2026' })).toBeVisible({ timeout: 20_000 });

        // At root: only root folder, root media, and root non-media are shown (NOT Trip/beach.jpg yet).
        const folderSection = page.getByRole('region', { name: 'Folders' });
        const mediaSection = page.getByRole('region', { name: 'Media' });
        const filesSection = page.getByRole('region', { name: 'Files' });
        await expect(folderSection).toBeVisible();
        await expect(mediaSection).toBeVisible();
        await expect(filesSection).toBeVisible();
        await expect(page.getByTitle('cover.jpg')).toBeVisible();
        await expect(page.getByTitle('Offerte.pdf')).toBeVisible();
        await expect(page.getByTitle('beach.jpg')).toHaveCount(0);

        // Verify vertical order: Folders above Media above Files.
        const [folderBox, mediaBox, filesBox] = await Promise.all([
            folderSection.boundingBox(),
            mediaSection.boundingBox(),
            filesSection.boundingBox(),
        ]);
        expect(folderBox!.y).toBeLessThan(mediaBox!.y);
        expect(mediaBox!.y).toBeLessThan(filesBox!.y);

        // Enter the Trip folder: see Trip/beach.jpg and Trip/notes.txt, not root cover.jpg.
        await page.getByRole('button', { name: /Trip/ }).click();
        await expect(page.getByTitle('beach.jpg')).toBeVisible();
        await expect(page.getByTitle('notes.txt')).toBeVisible();
        await expect(page.getByTitle('cover.jpg')).toHaveCount(0);

        // Activate "Show all" flat mode: shows ALL media AND non-media files across all folders without folders.
        await page.getByRole('button', { name: /Show all/i }).click();
        await expect(page.getByTitle('cover.jpg')).toBeVisible();
        await expect(page.getByTitle('beach.jpg')).toBeVisible();
        await expect(page.getByTitle('clip.mp4')).toBeVisible();
        await expect(page.getByTitle('Offerte.pdf')).toBeVisible();
        await expect(page.getByTitle('notes.txt')).toBeVisible();
        await expect(page.getByRole('region', { name: 'Folders' })).toHaveCount(0);

        // Selection floating bar appears when selecting an item, and Shift+click selects a range.
        await page.getByRole('button', { name: 'Select cover.jpg' }).click();
        await expect(page.getByText('1 selected')).toBeVisible();
        await page.getByRole('button', { name: 'Select clip.mp4' }).click({ modifiers: ['Shift'] });
        await expect(page.getByText('3 selected')).toBeVisible();

        // Cross-folder search finds files inside subfolders immediately.
        const search = page.getByRole('searchbox', { name: 'Search files in share' });
        await search.fill('notes');
        await expect(page.getByTitle('notes.txt')).toBeVisible();
        await expect(page.getByTitle('cover.jpg')).toHaveCount(0);

        // Switching to the new List view preserves search results, flat mode, and selection count.
        await page.getByRole('button', { name: 'List view' }).click();
        await expect(page.getByTitle('notes.txt')).toBeVisible();
        await expect(page.getByText('3 selected')).toBeVisible();
        await search.fill('');
        // Flat mode is preserved in List view too: all 5 files visible without folder rows.
        await expect(page.getByTitle('cover.jpg')).toBeVisible();
        await expect(page.getByTitle('beach.jpg')).toBeVisible();
        await expect(page.getByTitle('Offerte.pdf')).toBeVisible();
    });

    test('renders safe sandboxed HTML preview with scripts blocked', async ({ page }) => {
        await mockAuthenticatedApp(page);

        await page.route(
            (url) => url.pathname.startsWith('/api/public/shares/html-demo'),
            async (route) => {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        id: 'html-demo',
                        name: 'HTML Report',
                        message: 'Quarterly summary\nLine 2\nLine 3\nLine 4 with extra details so expand toggle can appear cleanly.',
                        protected: false,
                        files: [
                            { id: 1, original_name: 'report.html', size: 1200, mime_type: 'text/html' },
                        ],
                        view_mode: 'list',
                        effectiveViewMode: 'list',
                        appName: 'Nexo Share E2E',
                    }),
                });
            }
        );

        await page.route(
            (url) => url.pathname.endsWith('/api/ui/payload'),
            async (route) => {
                const html = '<h1>Safe Report</h1><script>window.__pwned = true;</script>';
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({ t: 'application/octet-stream', d: Buffer.from(html).toString('base64') }),
                });
            }
        );

        await page.goto('/s/html-demo');
        await expect(page.getByRole('heading', { name: 'HTML Report' })).toBeVisible({ timeout: 20_000 });
        await page.getByTitle('report.html').click();
        const iframe = page.locator('iframe[title="Sandboxed HTML preview"]');
        await expect(iframe).toBeVisible({ timeout: 10_000 });
        await expect(iframe).toHaveAttribute('sandbox', '');
        const srcdoc = await iframe.getAttribute('srcdoc');
        expect(srcdoc).toContain('Safe Report');
        expect(srcdoc?.toLowerCase()).not.toContain('<script');
    });
});
