import type { PreviewEngineControls } from '../lib/preview/types';
import { mountSilurusXlsx as mountProdSilurusXlsx } from '../lib/preview/engines/excelSilurus';
import DOMPurify from 'dompurify';

export type XlsxEngineKey = 'silurus' | 'sheetjs';

export type XlsxMountExtras = {
    onFirstPaint?: (info: { ms: number; sheetCount?: number }) => void;
    onErrorDetail?: (info: { name: string; message: string; code?: string }) => void;
    /** Soft heap/cap guard for spike — abort + surface download. */
    heapCapMb?: number;
};

function readHeapMb(): number | undefined {
    const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    return mem ? mem.usedJSHeapSize / (1024 * 1024) : undefined;
}

/** Spike wrapper around production Silurus Excel mount. */
export async function mountSilurusXlsx(
    container: HTMLElement,
    bytes: ArrayBuffer,
    extras: XlsxMountExtras = {},
    signal?: AbortSignal
): Promise<PreviewEngineControls> {
    try {
        return await mountProdSilurusXlsx({
            container,
            bytes,
            signal,
            heapCapMb: extras.heapCapMb,
            onFirstPaint: extras.onFirstPaint
                ? (info) => extras.onFirstPaint?.({ ms: info.ms })
                : undefined,
        });
    } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        extras.onErrorDetail?.({
            name: err.name,
            message: err.message,
            code: (err as { code?: string }).code,
        });
        throw err;
    }
}

export async function mountSheetJsXlsx(
    container: HTMLElement,
    bytes: ArrayBuffer,
    extras: XlsxMountExtras = {},
    signal?: AbortSignal
): Promise<PreviewEngineControls & { sheetNames: string[] }> {
    const t0 = performance.now();
    const XLSX = await import('xlsx');
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    const heapCap = extras.heapCapMb ?? 512;
    const heapBefore = readHeapMb();
    if (heapBefore !== undefined && heapBefore > heapCap) {
        throw new Error(`OOM guard: JS heap already ${heapBefore.toFixed(0)} MB (cap ${heapCap} MB). Download instead.`);
    }

    const workbook = XLSX.read(bytes, { type: 'array', cellDates: true });
    const sheetNames = workbook.SheetNames;

    container.replaceChildren();
    const wrap = document.createElement('div');
    wrap.style.height = '100%';
    wrap.style.width = '100%';
    wrap.style.overflow = 'auto';
    wrap.style.background = '#fff';
    wrap.style.color = '#111';
    wrap.setAttribute('data-preview-engine', 'sheetjs-xlsx');

    const tabs = document.createElement('div');
    tabs.style.display = 'flex';
    tabs.style.gap = '6px';
    tabs.style.padding = '8px';
    tabs.style.borderBottom = '1px solid #ddd';
    tabs.style.flexWrap = 'wrap';

    const body = document.createElement('div');
    body.style.padding = '8px';

    const renderSheet = (name: string) => {
        const ws = workbook.Sheets[name];
        const html = XLSX.utils.sheet_to_html(ws, { id: 'xlsx-spike-table' });
        body.innerHTML = DOMPurify.sanitize(html);
    };

    for (const name of sheetNames) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = name;
        btn.style.padding = '4px 10px';
        btn.onclick = () => renderSheet(name);
        tabs.appendChild(btn);
    }
    wrap.appendChild(tabs);
    wrap.appendChild(body);
    container.appendChild(wrap);
    if (sheetNames[0]) renderSheet(sheetNames[0]);

    const heapAfter = readHeapMb();
    if (heapAfter !== undefined && heapAfter > heapCap) {
        container.replaceChildren();
        throw new Error(
            `OOM guard: JS heap ${heapAfter.toFixed(0)} MB after SheetJS parse (cap ${heapCap} MB). Download instead.`
        );
    }

    extras.onFirstPaint?.({
        ms: Math.round(performance.now() - t0),
        sheetCount: sheetNames.length,
    });

    return {
        sheetNames,
        destroy: () => {
            container.replaceChildren();
        },
    };
}
