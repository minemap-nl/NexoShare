import type { PreviewEngineControls } from '../types';
import {
    getPowerpointPreviewLimits,
    type PowerpointPreviewLimits,
} from '../powerpointLimits';
import {
    isSilurusRuntimeFailure,
    SILURUS_RUNTIME_FAIL_MESSAGE,
} from '../silurusRuntime';

export type PptxPartFailureInfo = {
    slideIndex: number;
    slideNumber: number;
    message: string;
};

export type MountSilurusPptxOptions = {
    container: HTMLElement;
    bytes: ArrayBuffer;
    signal?: AbortSignal;
    limits?: PowerpointPreviewLimits;
    /** How to treat authored hidden slides. Default: dim (show darkened). */
    hiddenSlideMode?: 'show' | 'skip' | 'dim';
    onFirstPaint?: (info: { ms: number; slideCount: number }) => void;
    onPartFailure?: (failure: PptxPartFailureInfo) => void;
    onSlideChange?: (index: number, total: number) => void;
};

function readHeapMb(): number | undefined {
    const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    return mem ? mem.usedJSHeapSize / (1024 * 1024) : undefined;
}

function mapFailures(
    list: readonly { slideIndex: number; slideNumber: number; message: string }[]
): PptxPartFailureInfo[] {
    return list.map((f) => ({
        slideIndex: f.slideIndex,
        slideNumber: f.slideNumber,
        message: f.message,
    }));
}

/**
 * Spike / future-prod Silurus PPTX mount.
 * Speaker notes: intentionally unsupported.
 * Hard fail (WASM/CSP/corrupt beyond recovery) → caller shows message + download
 * (no pptx-renderer fallback without explicit OK).
 */
export async function mountSilurusPptx(
    opts: MountSilurusPptxOptions
): Promise<
    PreviewEngineControls & {
        slideCount: number;
        /** Authored hidden slides (count). */
        hiddenSlideCount: number;
        /** True when slide index is authored as hidden. */
        isHidden: (slideIndex: number) => boolean;
        partFailures: PptxPartFailureInfo[];
        renderThumb: (slideIndex: number, widthPx?: number) => Promise<ImageBitmap | null>;
        scrollToSlide: (index: number) => void;
        search: (q: string) => Promise<number>;
    }
> {
    const limits = opts.limits ?? getPowerpointPreviewLimits();
    const t0 = performance.now();
    const heapBefore = readHeapMb();
    if (heapBefore !== undefined && heapBefore > limits.heapCapMb) {
        throw new Error(
            `Preview stopped: memory already ${Math.round(heapBefore)} MB (cap ${limits.heapCapMb} MB). Download the file instead.`
        );
    }

    try {
        const [{ PptxPresentation, PptxScrollViewer }, fontSource] = await Promise.all([
            import('@silurus/ooxml/pptx'),
            import('../silurusFonts').then((m) => m.getSilurusOfficeFontSource()),
        ]);
        if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');

        const presentation = await PptxPresentation.load(opts.bytes, {
            fonts: [fontSource],
            resourceLimits: {
                maxTotalInflatedBytes: limits.maxBytes,
                maxArchiveEntryBytes: limits.maxBytes,
            },
            mode: 'main',
        });
        if (opts.signal?.aborted) {
            presentation.destroy();
            throw new DOMException('Aborted', 'AbortError');
        }

        const partFailures = mapFailures(presentation.partFailures);
        for (const f of partFailures) opts.onPartFailure?.(f);

        const hiddenFlags: boolean[] = [];
        let hiddenSlideCount = 0;
        for (let i = 0; i < presentation.slideCount; i++) {
            let hidden = false;
            try {
                hidden = presentation.isHidden(i);
            } catch {
                /* ignore */
            }
            hiddenFlags.push(hidden);
            if (hidden) hiddenSlideCount += 1;
        }

        if (presentation.slideCount > limits.maxSlides) {
            presentation.destroy();
            throw new Error(
                `This presentation has too many slides for preview (max ${limits.maxSlides}). Download the file to open it locally.`
            );
        }

        opts.container.replaceChildren();
        const host = document.createElement('div');
        host.style.height = '100%';
        host.style.width = '100%';
        host.style.overflow = 'hidden';
        host.style.background = '#1e1e1e';
        host.setAttribute('data-preview-engine', 'silurus-pptx');
        opts.container.appendChild(host);

        const viewer = PptxScrollViewer.fromPresentation(host, presentation, {
            enableZoom: true,
            refitOnResize: true,
            enableTextSelection: true,
            findHighlightColors: {
                match: 'rgba(13, 148, 136, 0.35)',
                active: 'rgba(45, 212, 191, 0.55)',
            },
            hiddenSlideMode: opts.hiddenSlideMode ?? 'dim',
            onVisibleSlideChange: (index: number, total: number) => {
                opts.onSlideChange?.(index, total);
            },
            onPartFailure: (f) => {
                const info = {
                    slideIndex: f.slideIndex,
                    slideNumber: f.slideNumber,
                    message: f.message,
                };
                if (!partFailures.some((p) => p.slideIndex === info.slideIndex)) {
                    partFailures.push(info);
                }
                opts.onPartFailure?.(info);
            },
            errorPlaceholder: {
                title: 'This slide could not be displayed',
                detail: 'An element on this slide failed to render. Download the file to view it in PowerPoint.',
            },
        });

        const heapAfter = readHeapMb();
        if (heapAfter !== undefined && heapAfter > limits.heapCapMb) {
            try {
                viewer.destroy();
            } catch {
                /* ignore */
            }
            try {
                presentation.destroy();
            } catch {
                /* ignore */
            }
            opts.container.replaceChildren();
            throw new Error(
                `Preview stopped: memory reached ${Math.round(heapAfter)} MB (cap ${limits.heapCapMb} MB). Download the file instead.`
            );
        }

        opts.onFirstPaint?.({
            ms: Math.round(performance.now() - t0),
            slideCount: viewer.slideCount,
        });

        return {
            slideCount: viewer.slideCount,
            hiddenSlideCount,
            isHidden: (slideIndex: number) => hiddenFlags[slideIndex] === true,
            partFailures,
            scrollToSlide: (index: number) => viewer.scrollToSlide(index),
            search: async (q: string) => {
                try {
                    const hits = await viewer.findText(q);
                    return hits.length;
                } catch {
                    return 0;
                }
            },
            renderThumb: async (slideIndex: number, widthPx = 120) => {
                try {
                    return await presentation.renderSlideToBitmap(slideIndex, {
                        width: widthPx,
                        dpr: 1,
                    });
                } catch {
                    return null;
                }
            },
            zoomIn: () => viewer.zoomIn(),
            zoomOut: () => viewer.zoomOut(),
            destroy: () => {
                try {
                    viewer.destroy();
                } catch {
                    /* ignore */
                }
                try {
                    presentation.destroy();
                } catch {
                    /* ignore */
                }
                opts.container.replaceChildren();
            },
        };
    } catch (e) {
        if (isSilurusRuntimeFailure(e)) {
            const err = new Error(SILURUS_RUNTIME_FAIL_MESSAGE);
            err.name = 'SilurusRuntimeFailure';
            throw err;
        }
        throw e;
    }
}
