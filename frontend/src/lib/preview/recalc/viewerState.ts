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
