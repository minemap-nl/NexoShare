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
};

function readHeapMb(): number | undefined {
    const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    return mem ? mem.usedJSHeapSize / (1024 * 1024) : undefined;
}

export async function mountSilurusXlsx(opts: MountSilurusXlsxOptions): Promise<PreviewEngineControls> {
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

    opts.container.replaceChildren();
    const host = document.createElement('div');
    host.style.height = '100%';
    host.style.width = '100%';
    host.style.overflow = 'hidden';
    host.style.background = '#fff';
    host.setAttribute('data-preview-engine', 'silurus-xlsx');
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
    });

    try {
        await viewer.load(opts.bytes);
    } catch (e) {
        try {
            viewer.destroy();
        } catch {
            /* ignore */
        }
        throw e;
    }

    if (opts.signal?.aborted) {
        viewer.destroy();
        throw new DOMException('Aborted', 'AbortError');
    }

    const heapAfter = readHeapMb();
    if (heapAfter !== undefined && heapAfter > heapCap) {
        try {
            viewer.destroy();
        } catch {
            /* ignore */
        }
        throw new Error(
            `Preview stopped: memory reached ${Math.round(heapAfter)} MB (cap ${heapCap} MB). Download the file instead.`
        );
    }

    opts.onFirstPaint?.({ ms: Math.round(performance.now() - t0) });

    return {
        destroy: () => {
            try {
                viewer.destroy();
            } catch {
                /* ignore */
            }
            opts.container.replaceChildren();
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
