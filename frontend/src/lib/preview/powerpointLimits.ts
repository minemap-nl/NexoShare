import { PREVIEW_MAX_BYTES } from './caps';
import { isMobilePreviewSurface } from './excelLimits';

/**
 * PPTX production caps. Heap check uses performance.memory when present;
 * on Safari/iOS that API is absent — byte + slide caps are the enforceable guards.
 *
 * | Limit | Desktop | Mobile |
 * |-------|--------:|-------:|
 * | maxBytes | 40 MB | 15 MB |
 * | maxSlides | 200 | 80 |
 * | heapCapMb | 512 | 220 (Chromium only) |
 */
export type PowerpointPreviewLimits = {
    maxBytes: number;
    maxSlides: number;
    heapCapMb: number;
    /** First-slide paint target for the ~50/~30 MB gate (desktop Chrome). */
    firstSlideMsTarget: number;
    mobile: boolean;
};

export function getPowerpointPreviewLimits(): PowerpointPreviewLimits {
    if (isMobilePreviewSurface()) {
        return {
            maxBytes: 15 * 1024 * 1024,
            maxSlides: 80,
            heapCapMb: 220,
            firstSlideMsTarget: 8_000,
            mobile: true,
        };
    }
    return {
        maxBytes: PREVIEW_MAX_BYTES.powerpoint,
        maxSlides: 200,
        heapCapMb: 512,
        firstSlideMsTarget: 4_000,
        mobile: false,
    };
}

/** Success criteria for the synthetic ~50 slides / ~30 MB stress deck (desktop Chrome). */
export const PPTX_LARGE_DECK_CRITERIA = {
    slideCountMin: 50,
    packageBytesApprox: 30 * 1024 * 1024,
    firstSlideMsMax: 4_000,
    /** Only enforceable where performance.memory exists (Chromium). */
    peakHeapMbMax: 512,
    /** Tab must stay responsive; no crash / OOM dialog. */
    noTabCrash: true,
} as const;
