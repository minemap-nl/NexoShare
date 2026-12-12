import type { PreviewEngineControls } from '../lib/preview/types';
import { PREVIEW_MAX_BYTES } from '../lib/preview/caps';
import {
    mountSilurusPptx as mountSilurusPptxEngine,
    type PptxPartFailureInfo,
} from '../lib/preview/engines/powerpointSilurus';
import { getPowerpointPreviewLimits } from '../lib/preview/powerpointLimits';

export type PptxEngineKey = 'silurus' | 'pptx-renderer';

export type PptxMountExtras = {
    onFirstPaint?: (info: { ms: number; slideCount?: number }) => void;
    onErrorDetail?: (info: { name: string; message: string }) => void;
    onPartFailure?: (failure: PptxPartFailureInfo) => void;
};

export async function mountSilurusPptx(
    container: HTMLElement,
    bytes: ArrayBuffer,
    extras: PptxMountExtras = {},
    signal?: AbortSignal
): Promise<
    PreviewEngineControls & {
        slideCount?: number;
        hiddenSlideCount?: number;
        partFailures?: PptxPartFailureInfo[];
        search?: (q: string) => number | Promise<number>;
        renderThumb?: (slideIndex: number, widthPx?: number) => Promise<ImageBitmap | null>;
        scrollToSlide?: (index: number) => void;
    }
> {
    try {
        const controls = await mountSilurusPptxEngine({
            container,
            bytes,
            signal,
            limits: getPowerpointPreviewLimits(),
            hiddenSlideMode: 'skip',
            onFirstPaint: extras.onFirstPaint,
            onPartFailure: extras.onPartFailure,
        });
        // Speaker notes: out of scope — intentionally not exposed.
        return {
            ...controls,
            partFailures: controls.partFailures,
        };
    } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        extras.onErrorDetail?.({ name: err.name, message: err.message });
        throw err;
    }
}

/**
 * pptx-renderer: spike comparison only. Not a production fallback.
 * Do not build a dedicated viewer-origin without explicit OK.
 */
export async function mountPptxRenderer(
    container: HTMLElement,
    bytes: ArrayBuffer,
    extras: PptxMountExtras = {},
    signal?: AbortSignal,
    opts?: { isolate?: boolean }
): Promise<
    PreviewEngineControls & {
        slideCount?: number;
        search?: (q: string) => number | Promise<number>;
    }
> {
    const isolate = opts?.isolate !== false;
    const t0 = performance.now();
    const { PptxViewer, RECOMMENDED_ZIP_LIMITS } = await import('@aiden0z/pptx-renderer');
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    if (bytes.byteLength > PREVIEW_MAX_BYTES.powerpoint) {
        throw new Error(
            `File is too large for preview (max ${Math.round(PREVIEW_MAX_BYTES.powerpoint / (1024 * 1024))} MB).`
        );
    }

    container.replaceChildren();

    let mountHost: HTMLElement;
    let iframe: HTMLIFrameElement | null = null;

    if (isolate) {
        iframe = document.createElement('iframe');
        iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin');
        iframe.style.width = '100%';
        iframe.style.height = '100%';
        iframe.style.border = '0';
        iframe.title = 'PPTX preview (sandboxed)';
        container.appendChild(iframe);
        const doc = iframe.contentDocument;
        if (!doc) throw new Error('iframe document unavailable');
        doc.open();
        doc.write('<!doctype html><html><body style="margin:0;background:#111"></body></html>');
        doc.close();
        mountHost = doc.body;
    } else {
        mountHost = document.createElement('div');
        mountHost.style.height = '100%';
        mountHost.style.width = '100%';
        mountHost.style.overflow = 'auto';
        container.appendChild(mountHost);
    }
    mountHost.setAttribute('data-preview-engine', 'pptx-renderer');

    const viewer = await PptxViewer.open(bytes, mountHost, {
        zipLimits: RECOMMENDED_ZIP_LIMITS,
        lazySlides: true,
        lazyMedia: true,
        listOptions: { windowed: true, initialSlides: 4, batchSize: 4 },
    });

    extras.onFirstPaint?.({
        ms: Math.round(performance.now() - t0),
        slideCount: viewer.slideCount,
    });

    return {
        slideCount: viewer.slideCount,
        search: (q: string) => viewer.searchText(q)?.length ?? 0,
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
