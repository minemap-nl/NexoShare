import type { PreviewEngine, PreviewEngineControls } from '../types';
import { PREVIEW_MAX_BYTES } from '../caps';

export const SHEETJS_ROW_LIMIT = 5000;
export const EXCEL_HEAP_CAP_MB = 512;
export const EXCEL_MAX_ROWS_DEFAULT = 120_000;

export type MountSilurusXlsxOptions = {
    container: HTMLElement;
    bytes: ArrayBuffer;
    signal?: AbortSignal;
    heapCapMb?: number;
    maxRows?: number;
    maxCells?: number;
    maxBytes?: number;
    onFirstPaint?: (info: { ms: number }) => void;
    /** Optional Silurus selection callback (spike recalc). */
    onSelectionStateChange?: (selection: unknown) => void;
    /**
     * Keep existing children until the new viewer has loaded, then swap.
     * Avoids a black flash on recalc remount.
     */
    preserveExisting?: boolean;
};

export type SilurusXlsxControls = PreviewEngineControls & {
    viewer: {
        sheetIndex: number;
        sheetNames: string[];
        getScale(): number;
        setScale(scale: number): void;
        getViewportOffset(): { x: number; y: number };
        setViewportOffset(offset: { x: number; y: number }): Promise<void>;
        /** Scroll so `ref` is visible; Silurus keeps frozen rows/cols in place. */
        scrollToCell(
            ref: string,
            options?: { align?: 'nearest' | 'start' | 'center' | 'end' }
        ): Promise<void>;
        goToSheet(index: number): Promise<void>;
        selectionState: unknown;
        setSelection(input: unknown): void;
        setSelectionColor(color: string): void;
        getCellAt(clientX: number, clientY: number): { row: number; col: number } | null;
        getCellViewportRect(
            cell: string | { row: number; col: number }
        ): { x: number; y: number; width: number; height: number } | null;
    };
};

function readHeapMb(): number | undefined {
    const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    return mem ? mem.usedJSHeapSize / (1024 * 1024) : undefined;
}

export async function mountSilurusXlsx(opts: MountSilurusXlsxOptions): Promise<SilurusXlsxControls> {
    const t0 = performance.now();
    const heapCap = opts.heapCapMb ?? EXCEL_HEAP_CAP_MB;
    const maxRows = opts.maxRows ?? EXCEL_MAX_ROWS_DEFAULT;
    const maxBytes = opts.maxBytes ?? PREVIEW_MAX_BYTES.excel;
    const heapBefore = readHeapMb();
    if (heapBefore !== undefined && heapBefore > heapCap) {
        throw new Error(
            `Preview stopped: memory already ${Math.round(heapBefore)} MB (cap ${heapCap} MB). Download the file instead.`
        );
    }

    const [{ XlsxViewer }, fontSource] = await Promise.all([
        import('@silurus/ooxml/xlsx'),
        import('../silurusFonts').then((m) => m.getSilurusOfficeFontSource()),
    ]);
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    if (!opts.preserveExisting) {
        opts.container.replaceChildren();
    }

    const host = document.createElement('div');
    host.style.height = '100%';
    host.style.width = '100%';
    host.style.overflow = 'hidden';
    host.style.background = '#fff';
    host.setAttribute('data-preview-engine', 'silurus-xlsx');
    if (opts.preserveExisting) {
        // Cover old sheet until first paint, then reveal (no black flash).
        const cs = getComputedStyle(opts.container);
        if (cs.position === 'static' || !cs.position) {
            opts.container.style.position = 'relative';
        }
        host.style.position = 'absolute';
        host.style.inset = '0';
        host.style.opacity = '0';
        host.style.pointerEvents = 'none';
        host.style.zIndex = '2';
    }
    opts.container.appendChild(host);

    // Chrome theming via CSS vars on the host (see index.css --ooxml-xlsx-chrome-*).
    // Silurus has no public dark-theme API beyond those vars + showZoomSlider.
    const viewer = new XlsxViewer(host, {
        fonts: [fontSource],
        resourceLimits: {
            maxTotalInflatedBytes: maxBytes,
            maxArchiveEntryBytes: maxBytes,
        },
        xlsxWorksheetLimits: {
            maxRows,
            maxCells: opts.maxCells ?? Math.min(2_000_000, maxRows * 64),
        },
        showZoomSlider: true,
        onSelectionStateChange: opts.onSelectionStateChange
            ? (sel) => opts.onSelectionStateChange?.(sel)
            : undefined,
    });

    try {
        await viewer.load(opts.bytes);
    } catch (e) {
        try {
            viewer.destroy();
        } catch {
            /* ignore */
        }
        host.remove();
        throw e;
    }

    if (opts.signal?.aborted) {
        try {
            viewer.destroy();
        } catch {
            /* ignore */
        }
        host.remove();
        throw new DOMException('Aborted', 'AbortError');
    }

    const heapAfter = readHeapMb();
    if (heapAfter !== undefined && heapAfter > heapCap) {
        try {
            viewer.destroy();
        } catch {
            /* ignore */
        }
        host.remove();
        throw new Error(
            `Preview stopped: memory reached ${Math.round(heapAfter)} MB (cap ${heapCap} MB). Download the file instead.`
        );
    }

    if (opts.preserveExisting) {
        host.style.opacity = '1';
        host.style.pointerEvents = '';
        // Caller destroys the previous viewer; leave old hosts until then.
    }

    opts.onFirstPaint?.({ ms: Math.round(performance.now() - t0) });

    return {
        viewer: {
            get sheetIndex() {
                return viewer.sheetIndex;
            },
            get sheetNames() {
                return viewer.sheetNames;
            },
            getScale: () => viewer.getScale(),
            setScale: (s) => viewer.setScale(s),
            getViewportOffset: () => viewer.getViewportOffset(),
            setViewportOffset: (o) => viewer.setViewportOffset(o),
            scrollToCell: (ref, options) => viewer.scrollToCell(ref, options),
            goToSheet: (i) => viewer.goToSheet(i),
            get selectionState() {
                return viewer.selectionState;
            },
            setSelection: (input) => viewer.setSelection(input as never),
            setSelectionColor: (color) => viewer.setSelectionColor(color),
            getCellAt: (x, y) => viewer.getCellAt(x, y),
            getCellViewportRect: (cell) => viewer.getCellViewportRect(cell as never),
        },
        destroy: () => {
            try {
                viewer.destroy();
            } catch {
                /* ignore */
            }
            host.remove();
        },
    };
}

export const excelSilurusEngine: PreviewEngine = {
    id: 'excel-silurus',
    kind: 'excel',
    async mount({ container, bytes, signal }) {
        return mountSilurusXlsx({ container, bytes, signal });
    },
};
