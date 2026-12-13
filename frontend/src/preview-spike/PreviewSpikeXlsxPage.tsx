import React, { useCallback, useEffect, useRef, useState } from 'react';
import { XLSX_SPIKE_FIXTURES, type XlsxSpikeFixtureId } from './xlsxFixtures';
import * as xlsxEngines from './xlsxEngines';
import { mountSheetJsXlsx, mountSilurusXlsx, type XlsxEngineKey } from './xlsxEngines';
import {
    ENCRYPTED_OFFICE_MESSAGE,
    isOleCfbPackage,
} from '../lib/preview/detectEncryptedOffice';
import type { PreviewEngineControls } from '../lib/preview/types';
import { PREVIEW_MAX_BYTES } from '../lib/preview/caps';

type RunLog = {
    at: string;
    engine: XlsxEngineKey;
    fixture: string;
    ms: number;
    ok: boolean;
    error?: string;
    firstPaintMs?: number;
    heapBeforeMb?: number;
    heapAfterMb?: number;
    peakDeltaMb?: number;
    sheetCount?: number;
};

function readHeapMb(): number | undefined {
    const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    return mem ? mem.usedJSHeapSize / (1024 * 1024) : undefined;
}

function triggerDownload(fileName: string, bytes: ArrayBuffer) {
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
}

/**
 * XLSX spike UI — Silurus vs SheetJS. DEV or VITE_PREVIEW_SPIKE=1.
 */
export default function PreviewSpikeXlsxPage() {
    const [engine, setEngine] = useState<XlsxEngineKey>('silurus');
    const [fixtureId, setFixtureId] = useState<XlsxSpikeFixtureId>('multiSheet');
    const [status, setStatus] = useState('Idle');
    const [loading, setLoading] = useState(false);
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
    const [formulaFallbackNote, setFormulaFallbackNote] = useState<string | null>(null);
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
        setFormulaFallbackNote(null);
    }, []);

    useEffect(() => () => teardown(), [teardown]);

    // Bench harness (scripts/xlsx-spike-bench.mjs) mounts engines without rebuilding fixtures in the UI.
    useEffect(() => {
        (window as unknown as { __nexoXlsxSpike?: typeof xlsxEngines }).__nexoXlsxSpike = xlsxEngines;
        return () => {
            delete (window as unknown as { __nexoXlsxSpike?: unknown }).__nexoXlsxSpike;
        };
    }, []);

    useEffect(() => {
        const origins = new Set<string>();
        const onReq = (input: RequestInfo | URL) => {
            try {
                const url =
                    typeof input === 'string'
                        ? input
                        : input instanceof URL
                          ? input.href
                          : input.url;
                const u = new URL(url, location.href);
                if (u.origin !== location.origin && !u.protocol.startsWith('blob')) {
                    origins.add(u.href);
                    setEgressHits([...origins]);
                }
            } catch {
                /* ignore */
            }
        };
        const origFetch = window.fetch.bind(window);
        window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
            onReq(input);
            return origFetch(input, init);
        }) as typeof fetch;
        return () => {
            window.fetch = origFetch;
        };
    }, []);

    const run = async () => {
        const runId = ++runIdRef.current;
        teardown();
        setLoading(true);
        setStatus('Building fixture…');
        setEgressHits([]);
        const fixture = XLSX_SPIKE_FIXTURES.find((f) => f.id === fixtureId)!;
        const tBuild = performance.now();
        let bytes: ArrayBuffer;
        try {
            bytes = await fixture.build();
        } catch (e) {
            setStatus(`Build error: ${e instanceof Error ? e.message : String(e)}`);
            setLoading(false);
            return;
        }
        if (runId !== runIdRef.current) return;
        pendingBytesRef.current = bytes;
        setPendingDownload({ fileName: fixture.fileName, bytes });

        if (bytes.byteLength > PREVIEW_MAX_BYTES.excel) {
            setStatus(
                `Cap: ${Math.round(bytes.byteLength / 1024 / 1024)} MB > excel cap ${Math.round(PREVIEW_MAX_BYTES.excel / 1024 / 1024)} MB — download only`
            );
            setLoading(false);
            return;
        }

        if (isOleCfbPackage(bytes) || fixture.id === 'encryptedCfb') {
            const blobUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
            setEncryptedBlock({ fileName: fixture.fileName, blobUrl });
            setStatus('CFB / encrypted — blocked before engine');
            setLoading(false);
            setLogs((prev) => [
                {
                    at: new Date().toISOString(),
                    engine,
                    fixture: fixture.id,
                    ms: Math.round(performance.now() - tBuild),
                    ok: false,
                    error: 'cfb-precheck',
                },
                ...prev,
            ]);
            return;
        }

        if (engine === 'silurus' && !fixture.silurusEligible) {
            setStatus('Fixture not Silurus-eligible — switch to SheetJS (legacy .xls / CFB).');
            setLoading(false);
            return;
        }

        setStatus('Mounting…');
        const heapBefore = readHeapMb();
        let firstPaintMs: number | undefined;
        let controls: PreviewEngineControls | null = null;
        const t0 = performance.now();
        try {
            if (!hostRef.current) throw new Error('No host');
            if (engine === 'silurus') {
                controls = await mountSilurusXlsx(
                    hostRef.current,
                    bytes,
                    {
                        onFirstPaint: (info) => {
                            firstPaintMs = info.ms;
                        },
                    },
                    undefined
                );
                if (fixture.id === 'formulasNoCache') {
                    setFormulaFallbackNote(
                        'Fallback proposal: banner “Formuleresultaten ontbreken in dit bestand — downloaden voor Excel-berekening” + Download CTA. Do not invent values.'
                    );
                }
            } else {
                const r = await mountSheetJsXlsx(hostRef.current, bytes, {
                    onFirstPaint: (info) => {
                        firstPaintMs = info.ms;
                    },
                });
                controls = r;
            }
            destroyRef.current = controls.destroy;
            const heapAfter = readHeapMb();
            const ms = Math.round(performance.now() - t0);
            setStatus(`OK in ${ms} ms (first paint ${firstPaintMs ?? '—'} ms)`);
            setLogs((prev) => [
                {
                    at: new Date().toISOString(),
                    engine,
                    fixture: fixture.id,
                    ms,
                    ok: true,
                    firstPaintMs,
                    heapBeforeMb: heapBefore,
                    heapAfterMb: heapAfter,
                    peakDeltaMb:
                        heapBefore !== undefined && heapAfter !== undefined
                            ? Math.round((heapAfter - heapBefore) * 10) / 10
                            : undefined,
                },
                ...prev,
            ]);
        } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            setStatus(`Error: ${msg}`);
            setLogs((prev) => [
                {
                    at: new Date().toISOString(),
                    engine,
                    fixture: fixture.id,
                    ms: Math.round(performance.now() - t0),
                    ok: false,
                    error: msg,
                    heapBeforeMb: heapBefore,
                    heapAfterMb: readHeapMb(),
                },
                ...prev,
            ]);
        } finally {
            if (runId === runIdRef.current) setLoading(false);
        }
    };

    return (
        <div className="min-h-screen bg-[#0b0d0e] text-[#e8eceb] p-4 md:p-6">
            <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
                <div>
                    <h1 className="text-xl font-semibold tracking-tight">XLSX preview spike</h1>
                    <p className="mt-1 text-sm text-[#9aa3a0]">
                        Silurus (.xlsx) vs SheetJS multi-sheet · SheetJS keeps .xls/.ods/.csv · no production
                        until OK
                    </p>
                </div>
                <a className="text-sm text-teal-300 underline" href="/dev/preview-spike">
                    DOCX spike
                </a>
            </header>

            <div className="mb-3 flex flex-wrap gap-4 text-sm">
                <fieldset className="flex flex-wrap gap-3">
                    <legend className="sr-only">Engine</legend>
                    {(['silurus', 'sheetjs'] as const).map((k) => (
                        <label key={k} className="inline-flex items-center gap-1.5">
                            <input
                                type="radio"
                                name="xlsx-engine"
                                checked={engine === k}
                                onChange={() => setEngine(k)}
                            />
                            {k}
                        </label>
                    ))}
                </fieldset>
                <fieldset className="flex flex-wrap gap-2">
                    <legend className="sr-only">Fixture</legend>
                    {XLSX_SPIKE_FIXTURES.map((f) => (
                        <label key={f.id} className="inline-flex items-center gap-1.5">
                            <input
                                type="radio"
                                name="xlsx-fixture"
                                checked={fixtureId === f.id}
                                onChange={() => setFixtureId(f.id)}
                            />
                            {f.label}
                        </label>
                    ))}
                </fieldset>
            </div>

            <div className="mb-3 flex flex-wrap items-center gap-3">
                <button
                    type="button"
                    onClick={() => void run()}
                    disabled={loading}
                    className="rounded-lg bg-teal-500 px-4 py-2 text-sm font-semibold text-[#04201c] disabled:opacity-50"
                >
                    Run mount
                </button>
                {pendingDownload && (
                    <button
                        type="button"
                        data-testid="spike-xlsx-download"
                        onClick={() => triggerDownload(pendingDownload.fileName, pendingDownload.bytes)}
                        className="rounded-lg border border-[#383f44] px-3 py-2 text-sm"
                    >
                        Download
                    </button>
                )}
                <span data-testid="spike-xlsx-status" className="text-sm text-[#c5cdc9]">
                    {status}
                </span>
            </div>

            {loading && (
                <div
                    data-testid="spike-xlsx-loading"
                    className="mb-2 h-1 w-full overflow-hidden rounded bg-[#25292b]"
                >
                    <div className="h-full w-1/3 animate-pulse bg-teal-400" />
                </div>
            )}

            {encryptedBlock && (
                <div
                    data-testid="spike-xlsx-encrypted"
                    className="mb-3 rounded-lg border border-amber-700/60 bg-amber-950/40 p-3 text-sm"
                >
                    <p>{ENCRYPTED_OFFICE_MESSAGE}</p>
                    <a className="mt-2 inline-block text-teal-300 underline" href={encryptedBlock.blobUrl} download={encryptedBlock.fileName}>
                        Download {encryptedBlock.fileName}
                    </a>
                </div>
            )}

            {formulaFallbackNote && (
                <div className="mb-3 rounded-lg border border-[#383f44] bg-[#151719] p-3 text-sm text-[#c5cdc9]">
                    {formulaFallbackNote}
                </div>
            )}

            {egressHits.length > 0 && (
                <div className="mb-3 text-sm text-red-300">Egress: {egressHits.join(' · ')}</div>
            )}

            <div
                ref={hostRef}
                data-testid="spike-xlsx-host"
                className="h-[min(70vh,720px)] w-full overflow-hidden rounded-xl border border-[#25292b] bg-[#525659]"
            />

            <section className="mt-4">
                <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-[#9aa3a0]">Run log</h2>
                <pre className="max-h-64 overflow-auto rounded-lg bg-black/40 p-3 text-xs leading-relaxed">
                    {JSON.stringify(logs, null, 2)}
                </pre>
            </section>
        </div>
    );
}
