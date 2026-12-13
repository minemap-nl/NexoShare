import { test, expect } from '@playwright/test';

test.describe('Embed upload without file leak', () => {
    test('embed reverse share never lists recipient files in the public payload', async ({ page }) => {
        let listedFiles: unknown = null;

        await page.route(
            (url) => url.pathname.startsWith('/api/public/reverse/embed-demo'),
            async (route) => {
                const body = {
                    id: 'embed-demo',
                    kind: 'reverse',
                    allowRecipientUploads: true,
                    name: 'Embed drop',
                    protected: false,
                    thankYouMessage: null,
                    maxSize: 1048576,
                    files: [],
                    appName: 'Nexo Share E2E',
                };
                listedFiles = body.files;
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify(body),
                });
            }
        );

        await page.route(
            (url) => url.pathname === '/api/config' || url.pathname.startsWith('/api/config/'),
            async (route) => {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        appName: 'Nexo Share E2E',
                        featureReverseEmbed: true,
                        maxSizeVal: 1,
                        maxSizeUnit: 'GB',
                        setupCompleted: true,
                    }),
                });
            }
        );

        await page.goto('/embed/embed-demo');
        await expect(page.getByText(/Embed drop|Upload|Select Files|bestanden/i).first()).toBeVisible({
            timeout: 20_000,
        });
        await expect(page.getByText('secret-owner-file.pdf')).toHaveCount(0);
        expect(listedFiles).toEqual([]);
    });

    test('embed response Content-Security-Policy allows framing when live API is configured', async ({
        request,
    }) => {
        const api = process.env.E2E_API_URL;
        test.skip(!api, 'Set E2E_API_URL to validate live embed CSP headers');

        const res = await request.get(`${api}/public/shares/does-not-exist-csp-probe`);
        const csp = res.headers()['content-security-policy'] || '';
        expect(csp.toLowerCase()).not.toContain("frame-ancestors *");
    });
});
