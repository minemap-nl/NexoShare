import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    mountDocxPreview,
    mountSilurus,
    probeDocxPreviewAltChunkXss,
    type DocxPreviewWidthMode,
    type SilurusMode,
} from './docxEngines';
import { SPIKE_FIXTURES, type SpikeFixtureId } from './fixtures';
import {
    ENCRYPTED_OFFICE_MESSAGE,
    isOleCfbPackage,
} from '../lib/preview/detectEncryptedOffice';
import { startMainThreadProbe, type MainThreadProbeResult } from './mainThreadProbe';
import type { PreviewEngineControls } from '../lib/preview/types';

type EngineKey = 'silurus' | 'docx-preview';

type RunLog = {
    at: string;
    engine: EngineKey;
    silurusMode?: SilurusMode;
    docxWidthMode?: DocxPreviewWidthMode;
    fixture: string;
    ms: number;
    ok: boolean;
    error?: string;
    errorCode?: string;
    peakJsHeapMb?: number;
    heapBeforeMb?: number;
    heapAfterMb?: number;
    firstPageMs?: number;
    pageCount?: number;
    fitScale?: number;
    mainThread?: MainThreadProbeResult;
    phases?: { buildMs?: number; mountMs?: number };
    altChunkXss?: string | null;
    altChunkDetail?: string;
};

function formatMb(n: number): string {
    return `${n.toFixed(1)} MB`;
}

function readHeapMb(): number | undefined {
    const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    return mem ? mem.usedJSHeapSize / (1024 * 1024) : undefined;
}

function triggerDownload(fileName: string, bytes: ArrayBuffer) {
    const url = URL.createObjectURL(
        new Blob([new Uint8Array(bytes)], {
            type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        })
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
}

/**
 * DOCX spike UI. Enabled in DEV or VITE_PREVIEW_SPIKE=1.
 */
export default function PreviewSpikePage() {
    const [engine, setEngine] = useState<EngineKey>('silurus');
    const [silurusMode, setSilurusMode] = useState<SilurusMode>('main');
    const [docxWidthMode, setDocxWidthMode] = useState<DocxPreviewWidthMode>('page-width');
    const [fixtureId, setFixtureId] = useState<SpikeFixtureId>('layout');
    const [status, setStatus] = useState<string>('Idle');
    const [loading, setLoading] = useState(false);
    const [loadStartedAt, setLoadStartedAt] = useState<number | null>(null);
    const [elapsedSec, setElapsedSec] = useState(0);
    const [logs, setLogs] = useState<RunLog[]>([]);
    const [egressHits, setEgressHits] = useState<string[]>([]);
    const [pendingDownload, setPendingDownload] = useState<{
        fileName: string;
        bytes: ArrayBuffer;
    } | null>(null);
    const [encryptedBlock, setEncryptedBlock] = useState<{
        fileName: string;
        blobUrl: string;
    } | null>(null);
    const [refPreviewUrl, setRefPreviewUrl] = useState<string | null>(null);
    const [refKind, setRefKind] = useState<'image' | 'pdf' | null>(null);
    const [pageMeta, setPageMeta] = useState<string>('');
    const [customLabel, setCustomLabel] = useState<string | null>(null);
    const hostRef = useRef<HTMLDivElement>(null);
    const destroyRef = useRef<(() => void) | null>(null);
    const runIdRef = useRef(0);
    const pendingBytesRef = useRef<ArrayBuffer | null>(null);

    const teardown = useCallback(() => {
        destroyRef.current?.();
        destroyRef.current = null;
        hostRef.current?.replaceChildren();
        setEncryptedBlock((prev) => {
            if (prev) URL.revokeObjectURL(prev.blobUrl);
            return null;
        });
        setPageMeta('');
    }, []);

    useEffect(() => () => teardown(), [teardown]);

    useEffect(() => {
        return () => {
            if (refPreviewUrl) URL.revokeObjectURL(refPreviewUrl);
        };
    }, [refPreviewUrl]);

    useEffect(() => {
        if (!loading || loadStartedAt == null) return;
        const id = window.setInterval(() => {
            setElapsedSec(Math.floor((performance.now() - loadStartedAt) / 1000));
        }, 250);
        return () => clearInterval(id);
    }, [loading, loadStartedAt]);

    useEffect(() => {
        const origin = window.location.origin;
        const onFetch = (url: string) => {
            try {
                const u = new URL(url, origin);
                if (u.protocol === 'blob:' || u.protocol === 'data:') return;
                if (u.origin === origin) return;
                if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return;
                setEgressHits((prev) => (prev.includes(u.href) ? prev : [...prev, u.href]));
            } catch {
                /* ignore */
            }
        };
        const origFetch = window.fetch.bind(window);
        window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
            onFetch(url);
            return origFetch(input, init);
        };
        return () => {
            window.fetch = origFetch;
        };
    }, []);

    const beginLoadUi = (fileName: string, bytes: ArrayBuffer) => {
        setLoading(true);
        setLoadStartedAt(performance.now());
        setElapsedSec(0);
        setPendingDownload({ fileName, bytes });
        pendingBytesRef.current = bytes;
    };

    const endLoadUi = () => {
        setLoading(false);
        setLoadStartedAt(null);
    };

    const downloadPending = () => {
        const p = pendingDownload;
        if (!p) return;
        triggerDownload(p.fileName, p.bytes);
    };

    const downloadSelectedFixture = async () => {
        const fixture = SPIKE_FIXTURES.find((f) => f.id === fixtureId);
        if (!fixture) return;
        setStatus(`Building ${fixture.fileName} for download…`);
        const bytes = await fixture.build();
        triggerDownload(fixture.fileName, bytes);
        setStatus(`Downloaded ${fixture.fileName} (${(bytes.byteLength / 1024).toFixed(1)} KB)`);
    };

    const onRefFile = (file: File | null) => {
        if (refPreviewUrl) URL.revokeObjectURL(refPreviewUrl);
        if (!file) {
            setRefPreviewUrl(null);
            setRefKind(null);
            return;
        }
        const url = URL.createObjectURL(file);
        setRefPreviewUrl(url);
        setRefKind(file.type.includes('pdf') || file.name.toLowerCase().endsWith('.pdf') ? 'pdf' : 'image');
    };

    const mountBytes = async (bytes: ArrayBuffer, fileName: string, fixtureKey: string) => {
        if (!hostRef.current) return;
        const id = ++runIdRef.current;
        teardown();
        setEgressHits([]);
        setCustomLabel(fixtureKey.startsWith('custom:') ? fileName : null);

        const sourceKb = (bytes.byteLength / 1024).toFixed(1);
        const sourceMb = bytes.byteLength / (1024 * 1024);
        beginLoadUi(fileName, bytes);
        setStatus(`0s · Preparing ${fileName} (${sourceKb} KB)…`);

        if (isOleCfbPackage(bytes)) {
            const blobUrl = URL.createObjectURL(
                new Blob([new Uint8Array(bytes)], { type: 'application/vnd.ms-office' })
            );
            setEncryptedBlock({ fileName, blobUrl });
            setStatus(`Encrypted CFB intercepted · ${sourceKb} KB — engines skipped`);
            setLogs((prev) => [
                {
                    at: new Date().toISOString(),
                    engine,
                    fixture: fixtureKey,
                    ms: 0,
                    ok: true,
                    error: 'CFB_PRECHECK (not engine-scored)',
                },
                ...prev,
            ]);
            endLoadUi();
            return;
        }

        let altChunkDetail: string | undefined;
        let altChunkXss: string | null | undefined;
        if (fixtureKey === 'altChunk' && engine === 'docx-preview') {
            setStatus(`${elapsedSec}s · Probing altChunk iframes (renderAltChunks:true)…`);
            const probe = await probeDocxPreviewAltChunkXss(bytes);
            altChunkDetail = `iframes=${probe.iframeCount} parent=${probe.parentMarker ?? '∅'} iframe=[${probe.iframeMarkers.join(',') || '∅'}] executed=${probe.scriptExecuted}`;
            altChunkXss = probe.scriptExecuted
                ? probe.parentMarker || probe.iframeMarkers.join('|')
                : null;
        }

        const heapBefore = readHeapMb();
        let peakHeap = heapBefore ?? 0;
        const heapTimer = window.setInterval(() => {
            const h = readHeapMb();
            if (h != null) peakHeap = Math.max(peakHeap, h);
        }, 100);

        const probe = startMainThreadProbe(50);
        const tMount0 = performance.now();
        setStatus(`${elapsedSec}s · Mounting ${engine}…`);

        let firstPageMs: number | undefined;
        let pageCount: number | undefined;
        let errorCode: string | undefined;
        let fitScale: number | undefined;

        try {
            let controls: PreviewEngineControls;
            if (engine === 'silurus') {
                controls = await mountSilurus(hostRef.current, bytes, {
                    mode: silurusMode,
                    fitWidth: true,
                    onFirstPage: (info) => {
                        firstPageMs = info.ms;
                        pageCount = info.pageCount;
                        setPageMeta(
                            `First page ${info.ms} ms · pages≈${info.pageCount}${info.layoutComplete ? '' : '…'}`
                        );
                        setStatus(
                            `${Math.floor((performance.now() - (loadStartedAt ?? performance.now())) / 1000)}s · first page ${info.ms} ms (${info.pageCount} pp)`
                        );
                    },
                    onLayoutComplete: (info) => {
                        pageCount = info.pageCount;
                        setPageMeta(`Layout complete ${info.ms} ms · ${info.pageCount} pages`);
                    },
                    onFitWidth: (info) => {
                        fitScale = Math.round(info.scale * 1000) / 1000;
                        setPageMeta((m) => `${m} · fitWidth scale=${fitScale} (host ${info.hostWidth}px)`);
                    },
                    onErrorDetail: (info) => {
                        errorCode = info.code ?? info.name;
                    },
                });
            } else {
                const tFirst = performance.now();
                controls = await mountDocxPreview(hostRef.current, bytes, { widthMode: docxWidthMode });
                firstPageMs = Math.round(performance.now() - tFirst);
                const pages = hostRef.current.querySelectorAll('.docx-wrapper > section.docx, section.docx').length;
                pageCount = pages || undefined;
                setPageMeta(
                    `docx-preview (${docxWidthMode}) ${firstPageMs} ms${pageCount != null ? ` · ~${pageCount} section(s)` : ''}`
                );
            }

            if (id !== runIdRef.current) {
                controls.destroy();
                return;
            }
            destroyRef.current = controls.destroy;
            clearInterval(heapTimer);
            const mainThread = probe.stop();
            const ms = performance.now() - tMount0;
            const heapAfter = readHeapMb();
            if (heapAfter != null) peakHeap = Math.max(peakHeap, heapAfter);

            if (fixtureKey === 'altChunk' && engine === 'silurus') {
                const hostText = hostRef.current?.innerText?.slice(0, 200) || '';
                const canvases = hostRef.current?.querySelectorAll('canvas').length ?? 0;
                altChunkDetail = `silurus pages≈${pageCount ?? '?'} canvases=${canvases} text="${hostText.replace(/\s+/g, ' ').slice(0, 80)}"`;
            }

            setLogs((prev) => [
                {
                    at: new Date().toISOString(),
                    engine,
                    silurusMode: engine === 'silurus' ? silurusMode : undefined,
                    docxWidthMode: engine === 'docx-preview' ? docxWidthMode : undefined,
                    fixture: fixtureKey,
                    ms: Math.round(ms),
                    ok: true,
                    peakJsHeapMb: Math.round(peakHeap * 10) / 10,
                    heapBeforeMb: heapBefore != null ? Math.round(heapBefore * 10) / 10 : undefined,
                    heapAfterMb: heapAfter != null ? Math.round(heapAfter * 10) / 10 : undefined,
                    firstPageMs,
                    pageCount,
                    fitScale,
                    mainThread,
                    phases: { mountMs: Math.round(ms) },
                    altChunkXss,
                    altChunkDetail,
                },
                ...prev,
            ]);
            setStatus(
                `OK in ${Math.round(ms)} ms · ${sourceKb} KB (${sourceMb.toFixed(2)} MB)` +
                    (firstPageMs != null ? ` · first ${firstPageMs} ms` : '') +
                    ` · peak heap ${formatMb(peakHeap)}` +
                    (altChunkDetail ? ` · ${altChunkDetail}` : '')
            );
        } catch (e) {
            clearInterval(heapTimer);
            const mainThread = probe.stop();
            const ms = performance.now() - tMount0;
            const message = e instanceof Error ? e.message : String(e);
            const name = e instanceof Error ? e.name : 'Error';
            const code = (e as { code?: string }).code ?? errorCode ?? name;
            const heapAfter = readHeapMb();
            if (heapAfter != null) peakHeap = Math.max(peakHeap, heapAfter);
            setLogs((prev) => [
                {
                    at: new Date().toISOString(),
                    engine,
                    silurusMode: engine === 'silurus' ? silurusMode : undefined,
                    fixture: fixtureKey,
                    ms: Math.round(ms),
                    ok: false,
                    error: message,
                    errorCode: code,
                    peakJsHeapMb: Math.round(peakHeap * 10) / 10,
                    heapBeforeMb: heapBefore != null ? Math.round(heapBefore * 10) / 10 : undefined,
                    heapAfterMb: heapAfter != null ? Math.round(heapAfter * 10) / 10 : undefined,
                    mainThread,
                    phases: { mountMs: Math.round(ms) },
                },
                ...prev,
            ]);
            setStatus(
                `Error after ${Math.floor((performance.now() - (loadStartedAt ?? tMount0)) / 1000)}s / mount ${Math.round(ms)} ms [${code}]: ${message}`
            );
        } finally {
            endLoadUi();
        }
    };

    const runFixture = async () => {
        const fixture = SPIKE_FIXTURES.find((f) => f.id === fixtureId);
        if (!fixture) return;
        const id = ++runIdRef.current;
        teardown();
        beginLoadUi(fixture.fileName, new ArrayBuffer(0));
        setStatus(`0s · Building ${fixture.fileName}…`);
        const tBuild = performance.now();
        const bytes = await fixture.build();
        if (id !== runIdRef.current) return;
        const buildMs = Math.round(performance.now() - tBuild);
        beginLoadUi(fixture.fileName, bytes);
        setStatus(`${Math.floor(buildMs / 1000)}s · Built in ${buildMs} ms · mounting…`);
        await mountBytes(bytes, fixture.fileName, fixture.id);
    };

    const onOwnDocx = async (file: File | null) => {
        if (!file) return;
        const bytes = await file.arrayBuffer();
        await mountBytes(bytes, file.name, `custom:${file.name}`);
    };

    const spikeBuild =
        import.meta.env.DEV
            ? 'vite DEV'
            : import.meta.env.VITE_PREVIEW_SPIKE === '1'
              ? 'preview/spike build'
              : 'unknown';

    return (
        <div className="min-h-screen bg-neutral-950 text-neutral-100">
            <header className="border-b border-neutral-800 px-4 py-3">
                <h1 className="text-lg font-semibold tracking-tight">DOCX preview spike</h1>
                <p className="mt-1 max-w-3xl text-sm text-neutral-400">
                    {spikeBuild} · Calibri 11 fixtures · Silurus DocxScrollViewer+fitWidth · CFB precheck · never
                    googleFonts(). Download fixtures to open in Word → export PDF for the reference pane.
                </p>
            </header>

            {(loading || pendingDownload) && (
                <div
                    className="sticky top-0 z-20 flex flex-wrap items-center gap-3 border-b border-amber-800/60 bg-amber-950/95 px-4 py-2 text-sm text-amber-50"
                    data-testid="spike-loading-bar"
                >
                    <span className="font-medium">
                        {loading ? `Loading… ${elapsedSec}s` : 'Last file ready'}
                        {pendingDownload ? ` · ${pendingDownload.fileName}` : ''}
                    </span>
                    <button
                        type="button"
                        onClick={downloadPending}
                        disabled={!pendingDownload || pendingDownload.bytes.byteLength === 0}
                        className="rounded bg-emerald-600 px-3 py-1 text-sm font-semibold text-white disabled:opacity-40"
                        data-testid="spike-download-now"
                    >
                        Download this .docx
                    </button>
                    <span className="text-xs text-amber-200/80">
                        Visible from second 0 — you do not have to wait for an error.
                    </span>
                </div>
            )}

            <div className="grid gap-4 p-4 lg:grid-cols-[360px_1fr]">
                <aside className="space-y-4 rounded-lg border border-neutral-800 bg-neutral-900/60 p-4">
                    <fieldset className="space-y-2">
                        <legend className="text-xs font-medium uppercase tracking-wide text-neutral-500">Engine</legend>
                        {(['silurus', 'docx-preview'] as EngineKey[]).map((key) => (
                            <label key={key} className="flex cursor-pointer items-center gap-2 text-sm">
                                <input
                                    type="radio"
                                    name="engine"
                                    checked={engine === key}
                                    onChange={() => setEngine(key)}
                                />
                                {key}
                            </label>
                        ))}
                    </fieldset>

                    {engine === 'silurus' && (
                        <fieldset className="space-y-2">
                            <legend className="text-xs font-medium uppercase tracking-wide text-neutral-500">
                                Silurus mode (always ScrollViewer + fitWidth)
                            </legend>
                            <label className="flex cursor-pointer items-center gap-2 text-sm">
                                <input
                                    type="radio"
                                    name="silurusMode"
                                    checked={silurusMode === 'main'}
                                    onChange={() => setSilurusMode('main')}
                                />
                                main + fitWidth
                            </label>
                            <label className="flex cursor-pointer items-center gap-2 text-sm">
                                <input
                                    type="radio"
                                    name="silurusMode"
                                    checked={silurusMode === 'worker-progressive'}
                                    onChange={() => setSilurusMode('worker-progressive')}
                                />
                                worker + progressive + fitWidth
                            </label>
                        </fieldset>
                    )}

                    {engine === 'docx-preview' && (
                        <fieldset className="space-y-2">
                            <legend className="text-xs font-medium uppercase tracking-wide text-neutral-500">
                                docx-preview width
                            </legend>
                            <label className="flex cursor-pointer items-center gap-2 text-sm">
                                <input
                                    type="radio"
                                    name="docxWidth"
                                    checked={docxWidthMode === 'page-width'}
                                    onChange={() => setDocxWidthMode('page-width')}
                                />
                                page width (breakPages)
                            </label>
                            <label className="flex cursor-pointer items-center gap-2 text-sm">
                                <input
                                    type="radio"
                                    name="docxWidth"
                                    checked={docxWidthMode === 'ignore-width'}
                                    onChange={() => setDocxWidthMode('ignore-width')}
                                />
                                ignoreWidth (reflow / phone)
                            </label>
                        </fieldset>
                    )}

                    <fieldset className="space-y-2">
                        <legend className="text-xs font-medium uppercase tracking-wide text-neutral-500">Fixture</legend>
                        {SPIKE_FIXTURES.map((f) => (
                            <label key={f.id} className="flex cursor-pointer flex-col gap-0.5 text-sm">
                                <span className="flex items-center gap-2">
                                    <input
                                        type="radio"
                                        name="fixture"
                                        checked={fixtureId === f.id}
                                        onChange={() => setFixtureId(f.id)}
                                    />
                                    {f.label}
                                </span>
                                <span className="pl-6 text-xs text-neutral-500">{f.description}</span>
                            </label>
                        ))}
                    </fieldset>

                    <div className="flex flex-col gap-2">
                        <button
                            type="button"
                            onClick={() => void runFixture()}
                            disabled={loading}
                            className="w-full rounded-md bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                        >
                            Run mount
                        </button>
                        <button
                            type="button"
                            onClick={() => void downloadSelectedFixture()}
                            className="w-full rounded-md border border-neutral-600 bg-neutral-800 px-3 py-2 text-sm font-semibold text-neutral-100 hover:bg-neutral-700"
                            data-testid="spike-download-fixture"
                        >
                            Download selected fixture (.docx)
                        </button>
                        <label className="block text-xs text-neutral-400">
                            Open own .docx
                            <input
                                type="file"
                                accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                                className="mt-1 block w-full text-xs"
                                data-testid="spike-open-own"
                                onChange={(e) => void onOwnDocx(e.target.files?.[0] ?? null)}
                            />
                        </label>
                        <label className="block text-xs text-neutral-400">
                            Word reference (PDF/PNG)
                            <input
                                type="file"
                                accept="image/*,.pdf,application/pdf"
                                className="mt-1 block w-full text-xs"
                                onChange={(e) => onRefFile(e.target.files?.[0] ?? null)}
                            />
                        </label>
                    </div>

                    {customLabel && (
                        <p className="text-xs text-sky-300">Custom file: {customLabel}</p>
                    )}

                    <p className="text-xs text-neutral-400" data-testid="spike-status">
                        {status}
                    </p>
                    {pageMeta && <p className="text-xs text-sky-300/90">{pageMeta}</p>}

                    {encryptedBlock && (
                        <div
                            className="rounded border border-amber-700/80 bg-amber-950/40 p-3 text-sm text-amber-100"
                            data-testid="spike-encrypted"
                        >
                            <p className="font-medium">{ENCRYPTED_OFFICE_MESSAGE}</p>
                            <a
                                href={encryptedBlock.blobUrl}
                                download={encryptedBlock.fileName}
                                className="mt-2 inline-block text-sm font-semibold text-emerald-300 underline"
                            >
                                Download file
                            </a>
                        </div>
                    )}

                    {egressHits.length > 0 && (
                        <div className="rounded border border-rose-800/80 bg-rose-950/40 p-2 text-xs text-rose-200">
                            <p className="font-semibold">External fetch during mount</p>
                            <ul className="mt-1 list-disc pl-4">
                                {egressHits.map((u) => (
                                    <li key={u}>{u}</li>
                                ))}
                            </ul>
                        </div>
                    )}

                    <div>
                        <h2 className="text-xs font-medium uppercase tracking-wide text-neutral-500">Run log</h2>
                        <p className="mt-1 text-[10px] text-neutral-500">
                            Log times = mount only (after bytes ready). UI “Loading… Ns” includes fixture build +
                            chunk download. Peak heap = max sampled usedJSHeapSize during mount.
                        </p>
                        <ul className="mt-2 max-h-72 space-y-2 overflow-auto text-xs" data-testid="spike-log">
                            {logs.map((l, i) => (
                                <li
                                    key={`${l.at}-${i}`}
                                    className={l.ok && !l.error?.startsWith('CFB') ? 'text-emerald-300/90' : 'text-amber-300/90'}
                                >
                                    {l.engine}
                                    {l.silurusMode ? `/${l.silurusMode}` : ''}
                                    {l.docxWidthMode ? `/${l.docxWidthMode}` : ''} · {l.fixture} · {l.ms} ms
                                    {l.firstPageMs != null ? ` · first ${l.firstPageMs} ms` : ''}
                                    {l.pageCount != null ? ` · ${l.pageCount} pp` : ''}
                                    {l.fitScale != null ? ` · fit×${l.fitScale}` : ''}
                                    {l.peakJsHeapMb != null ? ` · peak heap ${formatMb(l.peakJsHeapMb)}` : ''}
                                    {l.heapBeforeMb != null && l.heapAfterMb != null
                                        ? ` (${l.heapBeforeMb}→${l.heapAfterMb})`
                                        : ''}
                                    {l.mainThread
                                        ? ` · rAF max ${l.mainThread.maxGapMs}/p95 ${l.mainThread.p95GapMs}`
                                        : ''}
                                    {l.altChunkDetail ? ` · ${l.altChunkDetail}` : ''}
                                    {l.errorCode ? ` · [${l.errorCode}]` : ''}
                                    {l.ok && !l.error ? ' · ok' : l.error ? ` · ${l.error}` : ''}
                                </li>
                            ))}
                        </ul>
                    </div>
                </aside>

                <div className="grid min-h-[70vh] gap-3 lg:grid-cols-2">
                    <div
                        ref={hostRef}
                        data-testid="spike-host"
                        className="min-h-[50vh] overflow-hidden rounded-lg border border-neutral-800 bg-neutral-900 lg:min-h-0"
                    />
                    <div
                        data-testid="spike-reference"
                        className="min-h-[40vh] overflow-auto rounded-lg border border-dashed border-neutral-700 bg-neutral-950/80 p-2 lg:min-h-0"
                    >
                        {!refPreviewUrl && (
                            <p className="p-4 text-sm text-neutral-500">
                                Download a fixture → open in Word → export PDF/PNG → drop here for side-by-side.
                            </p>
                        )}
                        {refPreviewUrl && refKind === 'image' && (
                            <img src={refPreviewUrl} alt="Word reference" className="mx-auto max-w-full" />
                        )}
                        {refPreviewUrl && refKind === 'pdf' && (
                            <iframe title="Word reference PDF" src={refPreviewUrl} className="h-full min-h-[60vh] w-full" />
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
