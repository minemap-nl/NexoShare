import type { PreviewEngine, PreviewEngineControls } from '../types';
import { PREVIEW_MAX_BYTES } from '../caps';

/**
 * Production Silurus DOCX mode — chosen after cold/warm first-page measurements
 * (see docs/preview-docx-spike-scorecard.md).
 *
 * `main` wins on Slow 4G + 4× CPU for layout first-page (~6.2 s vs ~9.9 s worker)
 * because worker mode also downloads render-worker (~854 KB gzip). fitWidth always on.
 */
export type SilurusDocxMode = 'main' | 'worker-progressive';

/** Set after measurement; do not change casually. */
export const SILURUS_DOCX_PRODUCTION_MODE: SilurusDocxMode = 'main';

export type MountSilurusDocxOptions = {
    container: HTMLElement;
    bytes: ArrayBuffer;
    signal?: AbortSignal;
    mode?: SilurusDocxMode;
    onFirstPage?: (info: { ms: number; pageCount: number; layoutComplete: boolean }) => void;
    onLayoutComplete?: (info: { ms: number; pageCount: number }) => void;
};

export async function mountSilurusDocx(opts: MountSilurusDocxOptions): Promise<PreviewEngineControls> {
    const mode = opts.mode ?? SILURUS_DOCX_PRODUCTION_MODE;
    const t0 = performance.now();
    const [{ DocxScrollViewer }, fontSource] = await Promise.all([
        import('@silurus/ooxml/docx'),
        import('../silurusFonts').then((m) => m.getSilurusOfficeFontSource()),
    ]);
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    opts.container.replaceChildren();
    const host = document.createElement('div');
    host.style.height = '100%';
    host.style.width = '100%';
    host.style.overflow = 'auto';
    host.style.background = '#525659';
    host.setAttribute('data-preview-engine', 'silurus-docx');
    opts.container.appendChild(host);

    let firstPageReported = false;
    const viewer = new DocxScrollViewer(host, {
        fonts: [fontSource],
        resourceLimits: {
            maxTotalInflatedBytes: PREVIEW_MAX_BYTES.word,
            maxArchiveEntryBytes: PREVIEW_MAX_BYTES.word,
        },
        mode: mode === 'worker-progressive' ? 'worker' : 'main',
        progressiveLayout: mode === 'worker-progressive',
        enableZoom: true,
        refitOnResize: true,
        // Transparent DOM text overlay for native select/copy (Carlito/Caladea metrics).
        enableTextSelection: true,
        findHighlightColors: {
            match: 'rgba(13, 148, 136, 0.35)',
            active: 'rgba(45, 212, 191, 0.55)',
        },
        // Markup view so tracked changes remain visible in preview (final-only hides deletions).
        showTrackedChanges: true,
        onVisiblePageChange(_i, availablePages, layoutComplete) {
            if (!firstPageReported && availablePages > 0) {
                firstPageReported = true;
                opts.onFirstPage?.({
                    ms: Math.round(performance.now() - t0),
                    pageCount: availablePages,
                    layoutComplete,
                });
            }
        },
    });

    await viewer.load(opts.bytes);
    requestAnimationFrame(() => {
        try {
            viewer.fitWidth();
        } catch {
            /* ignore */
        }
    });

    if (!firstPageReported) {
        opts.onFirstPage?.({
            ms: Math.round(performance.now() - t0),
            pageCount: viewer.pageCount,
            layoutComplete: viewer.layoutComplete,
        });
    }

    if (opts.signal?.aborted) {
        viewer.destroy();
        throw new DOMException('Aborted', 'AbortError');
    }

    if (mode === 'worker-progressive') {
        void viewer.waitUntilLayoutComplete().then(() => {
            try {
                viewer.fitWidth();
            } catch {
                /* ignore */
            }
            opts.onLayoutComplete?.({
                ms: Math.round(performance.now() - t0),
                pageCount: viewer.pageCount,
            });
        });
    }

    return {
        destroy: () => {
            try {
                viewer.destroy();
            } catch {
                /* ignore */
            }
            opts.container.replaceChildren();
        },
        zoomIn: () => viewer.zoomIn(),
        zoomOut: () => viewer.zoomOut(),
        setZoom: (zoomMode) => {
            if (zoomMode === 'fit-width') viewer.fitWidth();
            else if (zoomMode === 'fit-page') viewer.fitPage();
        },
    };
}

export const wordSilurusEngine: PreviewEngine = {
    id: 'word-silurus',
    kind: 'word',
    async mount({ container, bytes, signal }) {
        return mountSilurusDocx({ container, bytes, signal });
    },
};
