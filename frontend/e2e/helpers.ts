import { expect, type Page, type Route } from '@playwright/test';

const demoUser = {
    id: 1,
    email: 'e2e@nexoshare.test',
    name: 'E2E Admin',
    is_admin: true,
    totp_enabled: false,
};

const defaultConfig = {
    appName: 'Nexo Share E2E',
    featureLiveShares: true,
    featureReverseEmbed: true,
    featureReadableSlugs: true,
    featureWebhooks: true,
    allowNeverExpire: true,
    maxSizeVal: 10,
    maxSizeUnit: 'GB',
    chunkSizeVal: 20,
    chunkSizeUnit: 'MB',
    shareIdLength: 12,
    defaultExpirationVal: 1,
    defaultExpirationUnit: 'Weeks',
    clamavEnabled: false,
    setupCompleted: true,
    require2FA: false,
    disableSilurusPreview: false,
};

function json(data: unknown, status = 200) {
    return {
        status,
        contentType: 'application/json',
        body: JSON.stringify(data),
    };
}

/** Only match backend API paths — never Vite modules under /src/api/. */
function isBackendApi(url: URL): boolean {
    return url.pathname === '/api' || url.pathname.startsWith('/api/');
}

/** Stub session + config so Dashboard/UploadView render without a real backend. */
export async function mockAuthenticatedApp(page: Page, configOverrides: Record<string, unknown> = {}) {
    const cfg = { ...defaultConfig, ...configOverrides };

    await page.route((url) => isBackendApi(url), async (route: Route) => {
        const { pathname } = new URL(route.request().url());
        const method = route.request().method();

        if (pathname === '/api/users/me') return route.fulfill(json(demoUser));
        if (pathname === '/api/auth/check-2fa-requirement') return route.fulfill(json({ required: false }));
        if (pathname.startsWith('/api/auth/')) return route.fulfill(json({ success: true }));
        if (pathname === '/api/config' || pathname.startsWith('/api/config/')) return route.fulfill(json(cfg));
        if (pathname.startsWith('/api/contacts')) return route.fulfill(json([]));
        if (pathname.startsWith('/api/utils/generate-id')) return route.fulfill(json({ id: 'e2e-share-id-01' }));
        if (pathname.startsWith('/api/admin/shares')) return route.fulfill(json([]));
        if (pathname === '/api/shares' && method === 'GET') return route.fulfill(json([]));
        if (pathname === '/api/reverse' && method === 'GET') return route.fulfill(json([]));
        if (pathname === '/api/reverse' && method === 'POST') {
            return route.fulfill(json({ success: true, url: 'http://127.0.0.1:5173/s/e2e-rev' }));
        }

        return route.fulfill(json({}));
    });
}

export async function waitForUploadSurface(page: Page) {
    await expect(page.getByRole('radiogroup', { name: 'Share preset' })).toBeVisible({ timeout: 30_000 });
}
