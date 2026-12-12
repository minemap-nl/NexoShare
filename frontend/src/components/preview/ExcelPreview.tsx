import React, { useEffect, useRef, useState } from 'react';
import type { WorkBook } from 'xlsx';
import { fetchPreviewBytes } from '../../lib/preview/fetchPreviewBytes';
import { PreviewCapError, PreviewFetchError } from '../../lib/preview/types';
import { hasFormulasWithoutCachedResults } from '../../lib/preview/detectUncachedFormulas';
import { mountSilurusXlsx } from '../../lib/preview/engines/excelSilurus';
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
import { useAppConfig } from '../../context/AppConfigContext';
import { PreviewError, PreviewLoading } from './PreviewStatus';
import { SheetJsExcelTable } from './SheetJsExcelTable';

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
    const hint = nameHint(file, fileName);
    const wantSilurus = isSilurusExcelName(hint);

    useEffect(() => {
        if (wantSilurus) prefetchSilurusXlsx('intent');
    }, [wantSilurus]);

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
                        config,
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
                        config,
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
                        const controls = await mountSilurusXlsx({
                            container: hostRef.current,
                            bytes,
                            signal: ac.signal,
                            heapCapMb: limits.heapCapMb,
                            maxRows: limits.maxRows,
                            maxCells: limits.maxCells,
                            maxBytes: limits.maxBytes,
                        });
                        if (ac.signal.aborted) {
                            controls.destroy();
                            return;
                        }
                        destroyRef.current = controls.destroy;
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
            destroyRef.current?.();
            destroyRef.current = null;
        };
    }, [file, knownSizeBytes, wantSilurus, hint, config]);

    const showSilurusHost = wantSilurus && !sheetJsBook;
    const topBanner = formulaBanner || runtimeFallback;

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
                    ref={hostRef}
                    className={`h-full w-full ${ready && !error ? '' : 'invisible'} ${topBanner ? 'pt-10' : ''}`}
                    data-testid="excel-preview-host"
                />
            ) : (
                <div
                    className={`h-full w-full ${ready && !error && sheetJsBook ? '' : 'invisible'} ${topBanner ? 'pt-10' : ''}`}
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
