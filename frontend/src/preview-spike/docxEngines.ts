import type { PreviewEngine, PreviewEngineControls } from '../lib/preview/types';
import { PREVIEW_MAX_BYTES } from '../lib/preview/caps';

/**
 * Spike-only engines. Not wired into production WordPreview until scorecard approval.
 */

export type SilurusMode = 'main' | 'worker-progressive';
export type DocxPreviewWidthMode = 'page-width' | 'ignore-width';

export type SilurusMountExtras = {
    mode?: SilurusMode;
    fitWidth?: boolean;
    onFirstPage?: (info: { ms: number; pageCount: number; layoutComplete: boolean }) => void;
    onLayoutComplete?: (info: { ms: number; pageCount: number }) => void;
    onErrorDetail?: (info: { name: string; message: string; code?: string }) => void;
    onFitWidth?: (info: { scale: number; hostWidth: number }) => void;
};

export type DocxPreviewMountExtras = {
    widthMode?: DocxPreviewWidthMode;
};

function resourceLimits() {
    return {
        maxTotalInflatedBytes: PREVIEW_MAX_BYTES.word,
        maxArchiveEntryBytes: PREVIEW_MAX_BYTES.word,
    };
}

/**
 * Spike uses DocxScrollViewer for all Silurus modes + fitWidth so pages are not
 * clipped on the right (unlike a raw full-bleed DocxViewer canvas).
 */
export async function mountSilurus(
    container: HTMLElement,
    bytes: ArrayBuffer,
    extras: SilurusMountExtras = {},
    signal?: AbortSignal
): Promise<PreviewEngineControls> {
    const mode: SilurusMode = extras.mode ?? 'main';
    const doFit = extras.fitWidth !== false;
    const t0 = performance.now();
    const [{ DocxScrollViewer }, fontSource] = await Promise.all([
        import('@silurus/ooxml/docx'),
        import('../lib/preview/silurusFonts').then((m) => m.getSilurusOfficeFontSource()),
    ]);
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    container.replaceChildren();
    const host = document.createElement('div');
    host.style.height = '100%';
    host.style.width = '100%';
    host.style.overflow = 'auto';
    host.style.background = '#525659';
    container.appendChild(host);

    let firstPageReported = false;
    const viewer = new DocxScrollViewer(host, {
        fonts: [fontSource],
        showTrackedChanges: true,
        resourceLimits: resourceLimits(),
        mode: mode === 'worker-progressive' ? 'worker' : 'main',
        progressiveLayout: mode === 'worker-progressive',
        enableZoom: true,
        refitOnResize: true,
        onVisiblePageChange(_pageIndex, availablePages, layoutComplete) {
            if (!firstPageReported && availablePages > 0) {
                firstPageReported = true;
                extras.onFirstPage?.({
                    ms: Math.round(performance.now() - t0),
                    pageCount: availablePages,
                    layoutComplete,
                });
            }
        },
        onLayoutComplete(error) {
            if (error) {
                const err = error instanceof Error ? error : new Error(String(error));
                extras.onErrorDetail?.({
                    name: err.name,
                    message: err.message,
                    code: (err as { code?: string }).code,
                });
            } else {
                extras.onLayoutComplete?.({
                    ms: Math.round(performance.now() - t0),
                    pageCount: viewer.pageCount,
                });
            }
        },
    });

    try {
        await viewer.load(bytes);
    } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        extras.onErrorDetail?.({
            name: err.name,
            message: err.message,
            code: (err as { code?: string }).code,
        });
        try {
            viewer.destroy();
        } catch {
            /* ignore */
        }
        throw e;
    }

    if (doFit) {
        // After first paint, fit page width to the host (fixes right-edge clipping).
        requestAnimationFrame(() => {
            try {
                viewer.fitWidth();
                extras.onFitWidth?.({
                    scale: viewer.getScale(),
                    hostWidth: host.clientWidth,
                });
            } catch {
                /* ignore */
            }
        });
    }

    if (!firstPageReported) {
        extras.onFirstPage?.({
            ms: Math.round(performance.now() - t0),
            pageCount: viewer.pageCount,
            layoutComplete: viewer.layoutComplete,
        });
        firstPageReported = true;
    }

    if (signal?.aborted) {
        viewer.destroy();
        throw new DOMException('Aborted', 'AbortError');
    }

    if (mode === 'worker-progressive') {
        void viewer.waitUntilLayoutComplete().then(
            () => {
                if (doFit) {
                    try {
                        viewer.fitWidth();
                    } catch {
                        /* ignore */
                    }
                }
                extras.onLayoutComplete?.({
                    ms: Math.round(performance.now() - t0),
                    pageCount: viewer.pageCount,
                });
            },
            (e: unknown) => {
                const err = e instanceof Error ? e : new Error(String(e));
                extras.onErrorDetail?.({
                    name: err.name,
                    message: err.message,
                    code: (err as { code?: string }).code,
                });
            }
        );
    }

    return {
        destroy: () => {
            try {
                viewer.destroy();
            } catch {
                /* ignore */
            }
            container.replaceChildren();
        },
    };
}

export type AltChunkXssProbe = {
    parentMarker: string | null;
    iframeMarkers: string[];
    iframeCount: number;
    /** True if any script marker executed in parent or iframe. */
    scriptExecuted: boolean;
};

/**
 * Security probe: temporarily render with renderAltChunks:true (default library
 * behaviour = srcdoc iframe, no sandbox) and read markers from parent + iframes.
 * Not used for the visible mount (that always uses renderAltChunks:false).
 */
export async function probeDocxPreviewAltChunkXss(bytes: ArrayBuffer): Promise<AltChunkXssProbe> {
    const { renderAsync } = await import('docx-preview');
    const w = window as unknown as { __SPIKE_ALTCHUNK_XSS?: string };
    try {
        delete w.__SPIKE_ALTCHUNK_XSS;
    } catch {
        /* ignore */
    }
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-9999px;top:0;width:800px;height:600px;opacity:0;pointer-events:none';
    document.body.appendChild(host);
    try {
        await renderAsync(bytes, host, undefined, {
            inWrapper: true,
            renderAltChunks: true,
            breakPages: false,
        });
        // Allow srcdoc scripts a tick to run
        await new Promise((r) => setTimeout(r, 50));
        const iframes = [...host.querySelectorAll('iframe')];
        const iframeMarkers: string[] = [];
        for (const frame of iframes) {
            try {
                const marker = (frame.contentWindow as unknown as { __SPIKE_ALTCHUNK_XSS?: string } | null)
                    ?.__SPIKE_ALTCHUNK_XSS;
                if (marker) iframeMarkers.push(marker);
            } catch {
                iframeMarkers.push('(cross-origin-blocked)');
            }
        }
        const parentMarker = w.__SPIKE_ALTCHUNK_XSS ?? null;
        return {
            parentMarker,
            iframeMarkers,
            iframeCount: iframes.length,
            scriptExecuted: !!(parentMarker || iframeMarkers.some((m) => m && m !== '(cross-origin-blocked)')),
        };
    } finally {
        host.remove();
        try {
            delete w.__SPIKE_ALTCHUNK_XSS;
        } catch {
            /* ignore */
        }
    }
}

export async function mountDocxPreview(
    container: HTMLElement,
    bytes: ArrayBuffer,
    extras: DocxPreviewMountExtras = {},
    signal?: AbortSignal
): Promise<PreviewEngineControls> {
    const { renderAsync } = await import('docx-preview');
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    container.replaceChildren();
    const host = document.createElement('div');
    host.style.height = '100%';
    host.style.overflow = 'auto';
    host.style.background = '#fff';
    host.style.color = '#111';
    container.appendChild(host);
    const ignoreWidth = extras.widthMode === 'ignore-width';
    await renderAsync(bytes, host, undefined, {
        inWrapper: true,
        ignoreWidth,
        ignoreHeight: false,
        breakPages: !ignoreWidth,
        renderHeaders: true,
        renderFooters: true,
        // Critical: default true uses <iframe srcdoc> without sandbox (scriptable).
        renderAltChunks: false,
    });
    if (signal?.aborted) {
        container.replaceChildren();
        throw new DOMException('Aborted', 'AbortError');
    }
    return {
        destroy: () => container.replaceChildren(),
    };
}

export const wordSilurusEngine: PreviewEngine = {
    id: 'word-silurus-spike',
    kind: 'word',
    async mount({ container, bytes, signal }) {
        return mountSilurus(container, bytes, { mode: 'main', fitWidth: true }, signal);
    },
};

export const wordDocxPreviewEngine: PreviewEngine = {
    id: 'word-docx-preview-spike',
    kind: 'word',
    async mount({ container, bytes, signal }) {
        return mountDocxPreview(container, bytes, { widthMode: 'page-width' }, signal);
    },
};
