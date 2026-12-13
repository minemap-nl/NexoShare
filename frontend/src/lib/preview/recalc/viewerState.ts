/** Snapshot of Silurus XlsxViewer view state for remount restore. */
export type XlsxViewState = {
    sheetIndex: number;
    scale: number;
    viewport: { x: number; y: number };
    selection: unknown;
};

export type SilurusViewerLike = {
    sheetIndex: number;
    getScale(): number;
    getViewportOffset(): { x: number; y: number };
    selectionState: unknown;
    goToSheet(index: number): Promise<void>;
    setScale(scale: number): void;
    setViewportOffset(offset: { x: number; y: number }): Promise<void>;
    scrollToCell?(
        ref: string,
        options?: { align?: 'nearest' | 'start' | 'center' | 'end' }
    ): Promise<void>;
    setSelection(input: unknown): void;
    setSelectionColor?(color: string): void;
    getCellViewportRect?(
        cell: string | { row: number; col: number }
    ): { x: number; y: number; width: number; height: number } | null;
};

export function captureViewerState(viewer: SilurusViewerLike): XlsxViewState {
    return {
        sheetIndex: viewer.sheetIndex,
        scale: viewer.getScale(),
        viewport: { ...viewer.getViewportOffset() },
        selection: viewer.selectionState,
    };
}

export async function restoreViewerState(
    viewer: SilurusViewerLike,
    state: XlsxViewState | null
): Promise<void> {
    if (!state) return;
    try {
        if (viewer.sheetIndex !== state.sheetIndex) {
            await viewer.goToSheet(state.sheetIndex);
        }
        viewer.setScale(state.scale);
        await viewer.setViewportOffset(state.viewport);
        if (state.selection) viewer.setSelection(state.selection);
    } catch {
        /* best-effort restore */
    }
}

function gridViewportSize(): { width: number; height: number } | null {
    const host = document.querySelector(
        '[data-testid="excel-preview-host"]'
    ) as HTMLElement | null;
    const canvas = host?.querySelector(
        '[data-preview-engine="silurus-xlsx"] canvas, canvas'
    ) as HTMLCanvasElement | null;
    const el = canvas || host;
    if (!el) return null;
    const width = el.clientWidth;
    const height = el.clientHeight;
    if (width <= 0 || height <= 0) return null;
    return { width, height };
}

/**
 * Scroll so `ref` is fully inside the grid (not clipped at the edge).
 * Uses Silurus scrollToCell first (freeze-aware), then nudges if still clipped.
 */
export async function ensureCellFullyVisible(
    viewer: SilurusViewerLike,
    ref: string
): Promise<void> {
    if (viewer.scrollToCell) {
        await viewer.scrollToCell(ref, { align: 'nearest' });
    }
    if (!viewer.getCellViewportRect) return;

    const size = gridViewportSize();
    if (!size) return;

    // Small inset so the selection border isn't flush against the chrome edge.
    const margin = 6;
    const rect = viewer.getCellViewportRect(ref);
    if (!rect || rect.width <= 0 || rect.height <= 0) return;

    let dx = 0;
    let dy = 0;
    if (rect.x < margin) dx = rect.x - margin;
    else if (rect.x + rect.width > size.width - margin) {
        dx = rect.x + rect.width - (size.width - margin);
    }
    if (rect.y < margin) dy = rect.y - margin;
    else if (rect.y + rect.height > size.height - margin) {
        dy = rect.y + rect.height - (size.height - margin);
    }
    if (dx === 0 && dy === 0) return;

    const off = viewer.getViewportOffset();
    await viewer.setViewportOffset({
        x: Math.max(0, off.x + dx),
        y: Math.max(0, off.y + dy),
    });
}
