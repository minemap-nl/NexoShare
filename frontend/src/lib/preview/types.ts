/**
 * Swappable preview-engine contract. Concrete libraries (Silurus, mammoth, SheetJS, …)
 * implement this so FilePreviewModal stays library-agnostic.
 */

export type PreviewEngineKind =
    | 'word'
    | 'excel'
    | 'powerpoint'
    | 'pdf'
    | 'html'
    | 'archive'
    | 'text'
    | 'image'
    | 'video'
    | 'audio';

export type PreviewZoomMode = 'fit-width' | 'fit-page' | 'percent';

export type PreviewEngineMountOptions = {
    container: HTMLElement;
    bytes: ArrayBuffer;
    fileName: string;
    signal?: AbortSignal;
    onProgress?: (ratio: number) => void;
};

export type PreviewEngineControls = {
    setZoom?: (mode: PreviewZoomMode, percent?: number) => void;
    zoomIn?: () => void;
    zoomOut?: () => void;
    destroy: () => void;
};

/**
 * Factory: load (lazy) → mount into a host element → return controls.
 * Engines must not fetch remote assets outside the app origin.
 */
export type PreviewEngine = {
    readonly id: string;
    readonly kind: PreviewEngineKind;
    mount(opts: PreviewEngineMountOptions): Promise<PreviewEngineControls>;
};

export class PreviewCapError extends Error {
    readonly code = 'PREVIEW_TOO_LARGE' as const;
    readonly maxBytes: number;
    readonly actualBytes?: number;
    constructor(message: string, maxBytes: number, actualBytes?: number) {
        super(message);
        this.name = 'PreviewCapError';
        this.maxBytes = maxBytes;
        this.actualBytes = actualBytes;
    }
}

export class PreviewFetchError extends Error {
    readonly code = 'PREVIEW_FETCH_FAILED' as const;
    readonly status?: number;
    constructor(message: string, status?: number) {
        super(message);
        this.name = 'PreviewFetchError';
        this.status = status;
    }
}
