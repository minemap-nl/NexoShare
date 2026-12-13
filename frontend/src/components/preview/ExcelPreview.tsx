import React, { useEffect, useRef, useState } from 'react';
import type { WorkBook } from 'xlsx';
import { fetchPreviewBytes } from '../../lib/preview/fetchPreviewBytes';
import { PreviewCapError, PreviewFetchError } from '../../lib/preview/types';
import { hasFormulasWithoutCachedResults } from '../../lib/preview/detectUncachedFormulas';
import {
    mountSilurusXlsx,
    type SilurusXlsxControls,
} from '../../lib/preview/engines/excelSilurus';
import { isSilurusExcelName, prefetchSilurusXlsx } from '../../lib/preview/prefetchSilurus';
import { getExcelPreviewLimits } from '../../lib/preview/excelLimits';
import {
    excelCellCapMessage,
    excelRowCapMessage,
    estimateXlsxExtent,
} from '../../lib/preview/estimateXlsxRows';
import {
    isSilurusRuntimeFailure,
    SILURUS_RUNTIME_FAIL_MESSAGE,
} from '../../lib/preview/silurusRuntime';
import { gateOfficePreview } from '../../lib/preview/officePreviewGate';
import { isExcelRecalcSpikeEnabled } from '../../lib/preview/recalc/isRecalcSpikeEnabled';
import { useAppConfig } from '../../context/AppConfigContext';
import { PreviewError, PreviewLoading } from './PreviewStatus';
import { SheetJsExcelTable } from './SheetJsExcelTable';
import { RecalcFormulaBar } from './RecalcFormulaBar';
import { useExcelRecalcUi } from './useExcelRecalcUi';
import { suppressSilurusValidationUi } from '../../lib/preview/recalc/suppressSilurusValidationUi';
import { setPreviewEscapeConsumer } from '../../lib/preview/previewEscape';

interface ExcelPreviewProps {
    file: File | Blob | string;
    fileName?: string;
    knownSizeBytes?: number;
    onDownload?: () => void;
}

function nameHint(file: File | Blob | string, fileName?: string): string {
    if (fileName) return fileName;
    if (typeof file === 'string') return file;
    return (file as File).name || '';
}

async function loadSheetJsBook(bytes: ArrayBuffer): Promise<WorkBook> {
    const XLSX = await import('xlsx');
    return XLSX.read(bytes, { type: 'array', cellDates: true });
}

/**
 * Production Excel preview:
 * - Silurus for .xlsx / .xlsm (unless kill-switch)
 * - SheetJS for .xls / .ods / .csv
 * - Silurus WASM/CSP failure → SheetJS + banner
 */
const ExcelPreview: React.FC<ExcelPreviewProps> = ({
    file,
    fileName,
    knownSizeBytes,
    onDownload,
}) => {
    const { config } = useAppConfig();
    const disableSilurus = config?.disableSilurusPreview === true;
    const hostRef = useRef<HTMLDivElement>(null);
    const destroyRef = useRef<(() => void) | null>(null);
    const [loading, setLoading] = useState(true);
    const [progress, setProgress] = useState<number | null>(null);
    const [elapsedSec, setElapsedSec] = useState(0);
    const [error, setError] = useState<string | null>(null);
    const [ready, setReady] = useState(false);
    const [sheetJsBook, setSheetJsBook] = useState<WorkBook | null>(null);
    const [formulaBanner, setFormulaBanner] = useState(false);
    const [runtimeFallback, setRuntimeFallback] = useState(false);
    const [sheetJsRowLimit, setSheetJsRowLimit] = useState(5_000);
    const [recalcBanner, setRecalcBanner] = useState<{
        kind: 'edit' | 'readonly' | 'loading';
        message?: string;
    } | null>(null);
    const silurusControlsRef = useRef<SilurusXlsxControls | null>(null);
    const recalcCtrlRef = useRef<import('../../lib/preview/recalc').RecalcController | null>(null);
    const originalBytesRef = useRef<ArrayBuffer | null>(null);
    const unbindPointerRef = useRef<(() => void) | null>(null);
    const unbindSuppressRef = useRef<(() => void) | null>(null);
    const [openListSignal, setOpenListSignal] = useState(0);
    const hint = nameHint(file, fileName);
    const wantSilurus = isSilurusExcelName(hint);
    const recalcSpike = isExcelRecalcSpikeEnabled();
    const recalcUi = useExcelRecalcUi(
        () => recalcCtrlRef.current,
        () => silurusControlsRef.current
    );
    const recalcUiRef = useRef(recalcUi);
    recalcUiRef.current = recalcUi;

    const openOurDropdown = () => setOpenListSignal((n) => n + 1);

    const bindRecalcChrome = (host: HTMLElement) => {
        unbindPointerRef.current?.();
        unbindSuppressRef.current?.();
        unbindPointerRef.current = recalcUiRef.current.bindHostPointer(
            host,
            () => silurusControlsRef.current,
            openOurDropdown
        );
        unbindSuppressRef.current = suppressSilurusValidationUi(host, openOurDropdown);
    };

    useEffect(() => {
        if (wantSilurus && !disableSilurus) prefetchSilurusXlsx('intent');
    }, [wantSilurus, disableSilurus]);

    useEffect(() => {
        if (!loading) return;
        const started = performance.now();
        setElapsedSec(0);
        const id = window.setInterval(() => {
            setElapsedSec(Math.floor((performance.now() - started) / 1000));
        }, 250);
        return () => clearInterval(id);
    }, [loading]);

    useEffect(() => {
        const ac = new AbortController();
        const load = async () => {
            setLoading(true);
            setError(null);
            setReady(false);
            setProgress(null);
            setSheetJsBook(null);
            setFormulaBanner(false);
            setRuntimeFallback(false);
            setRecalcBanner(null);
            unbindPointerRef.current?.();
            unbindPointerRef.current = null;
            unbindSuppressRef.current?.();
            unbindSuppressRef.current = null;
            recalcCtrlRef.current?.destroy();
            recalcCtrlRef.current = null;
            silurusControlsRef.current = null;
            originalBytesRef.current = null;
            destroyRef.current?.();
            destroyRef.current = null;
            hostRef.current?.replaceChildren();

            const limits = getExcelPreviewLimits();
            setSheetJsRowLimit(limits.sheetJsRowLimit);

            try {
                if (wantSilurus) {
                    const killed = gateOfficePreview({
                        fileName: hint || 'book.xlsx',
                        kind: 'excel',
                        config: { disableSilurusPreview: disableSilurus },
                    });
                    if (!killed.ok) {
                        setError(killed.message);
                        return;
                    }
                }

                const bytes = await fetchPreviewBytes({
                    source: file,
                    maxBytes: limits.maxBytes,
                    knownSizeBytes,
                    signal: ac.signal,
                    onProgress: (loaded, total) => {
                        if (total && total > 0) setProgress(loaded / total);
                        else setProgress(null);
                    },
                });
                if (ac.signal.aborted) return;

                if (wantSilurus) {
                    const gated = gateOfficePreview({
                        fileName: hint || 'book.xlsx',
                        kind: 'excel',
                        bytes,
                        config: { disableSilurusPreview: disableSilurus },
                    });
                    if (!gated.ok) {
                        setError(gated.message);
                        return;
                    }

                    const extent = await estimateXlsxExtent(bytes);
                    if (ac.signal.aborted) return;
                    if (extent) {
                        if (extent.maxRows > limits.maxRows) {
                            setError(excelRowCapMessage(limits.maxRows, limits.mobile));
                            return;
                        }
                        if (extent.maxCells > limits.maxCells || extent.maxCols > limits.maxCols) {
                            setError(excelCellCapMessage(limits.maxCells, limits.mobile));
                            return;
                        }
                    }

                    const uncached = await hasFormulasWithoutCachedResults(bytes);
                    if (ac.signal.aborted) return;
                    setFormulaBanner(uncached);

                    if (!hostRef.current) return;
                    try {
                        originalBytesRef.current = bytes;
                        const onSelectionStateChange = (sel: unknown) => {
                            recalcUiRef.current.applySelectionFromSilurus(sel);
                        };
                        const controls = await mountSilurusXlsx({
                            container: hostRef.current,
                            bytes,
                            signal: ac.signal,
                            heapCapMb: limits.heapCapMb,
                            maxRows: limits.maxRows,
                            maxCells: limits.maxCells,
                            maxBytes: limits.maxBytes,
                            onSelectionStateChange: recalcSpike
                                ? onSelectionStateChange
                                : undefined,
                        });
                        if (ac.signal.aborted) {
                            controls.destroy();
                            return;
                        }
                        silurusControlsRef.current = controls;
                        destroyRef.current = controls.destroy;

                        if (recalcSpike) {
                            setRecalcBanner({ kind: 'loading', message: 'Rekenmodus laden…' });
                            const { RecalcController, restoreViewerState } = await import(
                                '../../lib/preview/recalc'
                            );
                            if (ac.signal.aborted) return;

                            const ctrl = new RecalcController({
                                getViewer: () => silurusControlsRef.current?.viewer ?? null,
                                onBanner: (b) => {
                                    if (!b) {
                                        setRecalcBanner({
                                            kind: 'readonly',
                                            message: 'Alleen-lezen: herberekening niet actief.',
                                        });
                                    } else if (b.kind === 'edit') {
                                        setRecalcBanner({
                                            kind: 'edit',
                                            message:
                                                'Alleen in je browser berekend, niet opgeslagen.',
                                        });
                                    } else {
                                        setRecalcBanner({
                                            kind: 'readonly',
                                            message: b.message,
                                        });
                                    }
                                },
                                onBusy: (b) => recalcUiRef.current.setBusy(b),
                                getPreferredSelection: () =>
                                    recalcUiRef.current.preferredSelectionRef(),
                                remount: async (nextBytes, restore) => {
                                    if (!hostRef.current) return null;
                                    unbindPointerRef.current?.();
                                    unbindSuppressRef.current?.();
                                    const prevDestroy = destroyRef.current;
                                    // Remember whether keyboard focus was on the sheet before swap.
                                    const ae = document.activeElement as HTMLElement | null;
                                    const focusWasSheet =
                                        !ae ||
                                        ae === document.body ||
                                        Boolean(hostRef.current.contains(ae)) ||
                                        !ae.closest?.('[data-testid="excel-recalc-formula-bar"]');
                                    try {
                                        // Mount over the old sheet (preserveExisting) so users
                                        // never see the dark shell flash between remounts.
                                        const next = await mountSilurusXlsx({
                                            container: hostRef.current,
                                            bytes: nextBytes,
                                            signal: ac.signal,
                                            heapCapMb: limits.heapCapMb,
                                            maxRows: limits.maxRows,
                                            maxCells: limits.maxCells,
                                            maxBytes: limits.maxBytes,
                                            onSelectionStateChange,
                                            preserveExisting: true,
                                        });
                                        if (ac.signal.aborted) {
                                            next.destroy();
                                            return null;
                                        }
                                        silurusControlsRef.current = next;
                                        destroyRef.current = next.destroy;
                                        prevDestroy?.();
                                        if (restore) {
                                            await restoreViewerState(next.viewer, restore);
                                        }
                                        return next.viewer;
                                    } finally {
                                        // Always rebind, including when mount/restore throws
                                        // so the surviving viewer keeps pointer/suppress chrome.
                                        if (hostRef.current && silurusControlsRef.current) {
                                            bindRecalcChrome(hostRef.current);
                                        }
                                        if (focusWasSheet && hostRef.current) {
                                            const host = hostRef.current;
                                            const focusSheet = () => {
                                                host.focus({ preventScroll: true });
                                                const engine = host.querySelector(
                                                    '[data-preview-engine="silurus-xlsx"]'
                                                );
                                                if (engine instanceof HTMLElement) {
                                                    if (!engine.hasAttribute('tabindex')) {
                                                        engine.tabIndex = 0;
                                                    }
                                                    engine.focus({ preventScroll: true });
                                                }
                                                const canvas = host.querySelector('canvas');
                                                if (canvas instanceof HTMLElement) {
                                                    if (!canvas.hasAttribute('tabindex')) {
                                                        canvas.tabIndex = 0;
                                                    }
                                                    canvas.focus({ preventScroll: true });
                                                }
                                            };
                                            requestAnimationFrame(() => {
                                                focusSheet();
                                                window.setTimeout(focusSheet, 40);
                                            });
                                        }
                                    }
                                },
                            });
                            recalcCtrlRef.current = ctrl;
                            await ctrl.init(bytes.slice(0));
                            if (ac.signal.aborted) return;
                            if (hostRef.current) bindRecalcChrome(hostRef.current);
                        }

                        setReady(true);
                    } catch (silurusErr) {
                        if (ac.signal.aborted) return;
                        if (isSilurusRuntimeFailure(silurusErr)) {
                            console.warn(
                                'Silurus XLSX runtime failure; falling back to SheetJS',
                                silurusErr
                            );
                            setRuntimeFallback(true);
                            const workbook = await loadSheetJsBook(bytes);
                            if (ac.signal.aborted) return;
                            setSheetJsBook(workbook);
                            setReady(true);
                            return;
                        }
                        throw silurusErr;
                    }
                } else {
                    const workbook = await loadSheetJsBook(bytes);
                    if (ac.signal.aborted) return;
                    setSheetJsBook(workbook);
                    setReady(true);
                }
            } catch (e) {
                if (ac.signal.aborted) return;
                if (e instanceof PreviewCapError || e instanceof PreviewFetchError) {
                    setError(e.message);
                } else if (isSilurusRuntimeFailure(e)) {
                    setError(SILURUS_RUNTIME_FAIL_MESSAGE);
                } else {
                    console.error(e);
                    setError(e instanceof Error ? e.message : 'Failed to open spreadsheet.');
                }
            } finally {
                if (!ac.signal.aborted) setLoading(false);
            }
        };
        void load();
        return () => {
            ac.abort();
            unbindPointerRef.current?.();
            unbindPointerRef.current = null;
            unbindSuppressRef.current?.();
            unbindSuppressRef.current = null;
            recalcCtrlRef.current?.destroy();
            recalcCtrlRef.current = null;
            destroyRef.current?.();
            destroyRef.current = null;
        };
    }, [file, knownSizeBytes, wantSilurus, hint, disableSilurus, recalcSpike]);

    useEffect(() => {
        if (!recalcSpike || recalcBanner?.kind !== 'edit') return;
        // Only expose __NEXO_RECALC__ in Vite DEV or automated browsers (Playwright sets webdriver).
        const allowHook =
            import.meta.env.DEV ||
            (typeof navigator !== 'undefined' && navigator.webdriver === true);
        if (!allowHook) return;
        return recalcUi.installTestHook();
    }, [recalcSpike, recalcBanner?.kind, recalcUi]);

    // Esc: cancel edit → sheet; second Esc → modal closes (selection kept).
    useEffect(() => {
        if (!recalcSpike || recalcBanner?.kind !== 'edit') return;
        setPreviewEscapeConsumer(() => {
            const handled = recalcUiRef.current.handleEscape();
            if (!handled) return false;
            // Keep arrow-key control on the sheet after cancel-edit / clear.
            queueMicrotask(() => {
                const host = hostRef.current;
                if (!host) return;
                host.focus({ preventScroll: true });
                const canvas = host.querySelector('canvas');
                if (canvas instanceof HTMLElement) {
                    if (!canvas.hasAttribute('tabindex')) canvas.tabIndex = 0;
                    canvas.focus({ preventScroll: true });
                }
            });
            return true;
        });
        return () => setPreviewEscapeConsumer(null);
    }, [recalcSpike, recalcBanner?.kind]);

    const showSilurusHost = wantSilurus && !sheetJsBook;
    // Edit mode: notice lives in the formula bar (no separate teal banner).
    // Readonly / loading still get a compact status strip.
    const showRecalcStatusStrip =
        recalcSpike &&
        Boolean(recalcBanner) &&
        recalcBanner!.kind !== 'edit' &&
        !error &&
        !runtimeFallback;
    const showFormulaBar = recalcSpike && recalcBanner?.kind === 'edit' && !error && !runtimeFallback;
    const legacyPad =
        !recalcSpike && (runtimeFallback || formulaBanner)
            ? 'pt-10'
            : !showRecalcStatusStrip && !showFormulaBar && (runtimeFallback || formulaBanner)
              ? 'pt-10'
              : '';

    return (
        <div className="relative h-full w-full overflow-hidden rounded-xl bg-[#1a1c1e]">
            {(loading || error) && (
                <div className="absolute inset-0 z-10 bg-neutral-950/90">
                    {loading && (
                        <PreviewLoading
                            label="Loading spreadsheet…"
                            progress={progress}
                            elapsedSec={elapsedSec}
                            onDownload={onDownload}
                        />
                    )}
                    {!loading && error && <PreviewError message={error} onDownload={onDownload} />}
                </div>
            )}

            {runtimeFallback && !error && (
                <div
                    className="absolute left-0 right-0 top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-amber-700/50 bg-amber-950/95 px-3 py-2 text-xs text-amber-50"
                    role="status"
                    data-testid="excel-runtime-fallback-banner"
                >
                    <span>
                        Full spreadsheet preview could not start (browser security policy blocked
                        WebAssembly or workers). Showing a simplified table — download for full
                        fidelity.
                    </span>
                    {onDownload && (
                        <button
                            type="button"
                            onClick={onDownload}
                            className="shrink-0 rounded border border-amber-500/60 px-2 py-1 font-semibold hover:bg-amber-900"
                        >
                            Download
                        </button>
                    )}
                </div>
            )}

            {formulaBanner && !error && !runtimeFallback && (
                <div
                    className="absolute left-0 right-0 top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-amber-700/50 bg-amber-950/95 px-3 py-2 text-xs text-amber-50"
                    role="status"
                    data-testid="excel-formula-banner"
                >
                    <span>
                        This file contains formulas without saved results. Preview cannot calculate
                        values — download to open in Excel.
                    </span>
                    {onDownload && (
                        <button
                            type="button"
                            onClick={onDownload}
                            className="shrink-0 rounded border border-amber-500/60 px-2 py-1 font-semibold hover:bg-amber-900"
                        >
                            Download
                        </button>
                    )}
                </div>
            )}

            {showSilurusHost ? (
                <div
                    className={`flex h-full w-full flex-col ${ready && !error ? '' : 'invisible'} ${legacyPad}`}
                    data-testid="excel-preview-shell"
                    data-preview-owns-keys=""
                >
                    {showRecalcStatusStrip && (
                        <div
                            className="shrink-0 border-b border-amber-700/40 bg-amber-950/80 px-3 py-1.5 text-xs text-amber-50/90"
                            role="status"
                            data-testid="excel-recalc-readonly-banner"
                        >
                            {recalcBanner!.kind === 'loading' ? 'Rekenmodus laden…' : null}
                            {recalcBanner!.kind === 'readonly' ? recalcBanner!.message : null}
                        </div>
                    )}
                    {showFormulaBar && (
                        <RecalcFormulaBar
                            selection={recalcUi.selection}
                            draft={recalcUi.draft}
                            editing={recalcUi.editing}
                            editMode={recalcUi.editMode}
                            busy={recalcUi.busy}
                            inputError={recalcUi.inputError}
                            notice="Alleen in je browser berekend, niet opgeslagen"
                            openListSignal={openListSignal}
                            focusEditSignal={recalcUi.focusEditSignal}
                            onDraftChange={recalcUi.setDraft}
                            onStartEdit={recalcUi.startEdit}
                            onCommit={async (v) => {
                                await recalcUi.commit(v);
                            }}
                            onCommitAndMove={async (dir, v, opts) => {
                                await recalcUi.commitAndMove(dir, v, opts);
                            }}
                            onCancel={recalcUi.cancel}
                            onReturnFocusToSheet={() => {
                                const focusSheet = () => {
                                    const host = hostRef.current;
                                    if (!host) return;
                                    host.focus({ preventScroll: true });
                                    const engine = host.querySelector(
                                        '[data-preview-engine="silurus-xlsx"]'
                                    );
                                    if (engine instanceof HTMLElement) {
                                        if (!engine.hasAttribute('tabindex')) engine.tabIndex = 0;
                                        engine.focus({ preventScroll: true });
                                    }
                                    const canvas = host.querySelector('canvas');
                                    if (canvas instanceof HTMLElement) {
                                        if (!canvas.hasAttribute('tabindex')) canvas.tabIndex = 0;
                                        canvas.focus({ preventScroll: true });
                                    }
                                };
                                focusSheet();
                                requestAnimationFrame(() => {
                                    focusSheet();
                                    window.setTimeout(focusSheet, 50);
                                });
                            }}
                        />
                    )}
                    <div
                        ref={hostRef}
                        className="relative min-h-0 flex-1 bg-white outline-none"
                        tabIndex={0}
                        data-preview-owns-keys=""
                        data-testid="excel-preview-host"
                    />
                </div>
            ) : (
                <div
                    className={`h-full w-full ${ready && !error && sheetJsBook ? '' : 'invisible'} ${legacyPad}`}
                    data-testid="excel-preview-host"
                >
                    {sheetJsBook && (
                        <SheetJsExcelTable workbook={sheetJsBook} rowLimit={sheetJsRowLimit} />
                    )}
                </div>
            )}
        </div>
    );
};

export default ExcelPreview;
