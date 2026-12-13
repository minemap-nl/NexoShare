import { expect, type Page, type Request } from '@playwright/test';

/**
 * Origins that are allowed while a preview is open.
 * Viewers and shell fonts must stay self-hosted — no Google Fonts / CDNs / analytics from preview code.
 */
export function isAllowedPreviewOrigin(url: string, appOrigin: string): boolean {
    try {
        const u = new URL(url);
        if (u.protocol === 'data:' || u.protocol === 'blob:') return true;
        if (u.origin === appOrigin) return true;
        // Vite HMR / client in dev
        if (u.hostname === '127.0.0.1' || u.hostname === 'localhost') {
            if (u.origin === appOrigin) return true;
        }
        return false;
    } catch {
        return false;
    }
}

export type EgressMonitor = {
    /** Disallowed requests observed after start(). */
    violations: Request[];
    start: () => void;
    stop: () => void;
    assertClean: () => void;
};

/**
 * Record network requests while a preview is open; assert none leave the app origin.
 */
export function createPreviewEgressMonitor(page: Page, appOrigin?: string): EgressMonitor {
    const violations: Request[] = [];
    let active = false;
    let origin = appOrigin || '';

    const onRequest = (req: Request) => {
        if (!active) return;
        const url = req.url();
        if (!isAllowedPreviewOrigin(url, origin)) {
            violations.push(req);
        }
    };

    return {
        violations,
        start() {
            violations.length = 0;
            // Resolve origin at start (after navigation) — create-time page.url() may be about:blank.
            origin = appOrigin || new URL(page.url()).origin;
            active = true;
            page.on('request', onRequest);
        },
        stop() {
            active = false;
            page.off('request', onRequest);
        },
        assertClean() {
            const bad = violations.map((r) => r.url());
            expect(bad, `Unexpected external preview requests:\n${bad.join('\n')}`).toEqual([]);
        },
    };
}
