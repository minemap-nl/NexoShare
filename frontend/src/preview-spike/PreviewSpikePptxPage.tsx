import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PPTX_SPIKE_FIXTURES, type PptxSpikeFixtureId } from './pptxFixtures';
import { mountPptxRenderer, mountSilurusPptx, type PptxEngineKey } from './pptxEngines';
import {
    ENCRYPTED_OFFICE_MESSAGE,
    isOleCfbPackage,
} from '../lib/preview/detectEncryptedOffice';
import type { PreviewEngineControls } from '../lib/preview/types';
import {
    getPowerpointPreviewLimits,
    PPTX_LARGE_DECK_CRITERIA,
} from '../lib/preview/powerpointLimits';
import type { PptxPartFailureInfo } from '../lib/preview/engines/powerpointSilurus';
import { SILURUS_RUNTIME_FAIL_MESSAGE } from '../lib/preview/silurusRuntime';

type RunLog = {
    at: string;
    engine: PptxEngineKey;
    fixture: string;
    ms: number;
    ok: boolean;
    error?: string;
    firstPaintMs?: number;
    slideCount?: number;
    heapBeforeMb?: number;
    heapAfterMb?: number;
    partFailures?: number;
    criteria?: Record<string, boolean | string>;
};

function readHeapMb(): number | undefined {
    const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    return mem ? mem.usedJSHeapSize / (1024 * 1024) : undefined;
}

type ThumbControls = PreviewEngineControls & {
    slideCount?: number;
    partFailures?: PptxPartFailureInfo[];
    renderThumb?: (slideIndex: number, widthPx?: number) => Promise<ImageBitmap | null>;
    scrollToSlide?: (index: number) => void;
    search?: (q: string) => number | Promise<number>;
};

function LazyThumbStrip({
    slideCount,
    renderThumb,
    onSelect,
}: {
    slideCount: number;
    renderThumb: (slideIndex: number, widthPx?: number) => Promise<ImageBitmap | null>;
    onSelect: (index: number) => void;
}) {
    const stripRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const root = stripRef.current;
        if (!root) return;
        const slots = [...root.querySelectorAll<HTMLCanvasElement>('[data-thumb-slot]')];
        const io = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    if (!entry.isIntersecting) continue;
                    const canvas = entry.target as HTMLCanvasElement;
                    const idx = Number(canvas.dataset.slideIndex);
                    if (!Number.isFinite(idx) || canvas.dataset.loaded === '1') continue;
                    canvas.dataset.loaded = '1';
                    void (async () => {
                        const bmp = await renderThumb(idx, 96);
                        if (!bmp) {
                            const ctx = canvas.getContext('2d');
                            if (ctx) {
                                canvas.width = 96;
                                canvas.height = 54;
                                ctx.fillStyle = '#3a2020';
                                ctx.fillRect(0, 0, 96, 54);
                                ctx.fillStyle = '#fca5a5';
                                ctx.font = '10px sans-serif';
                                ctx.fillText('n/a', 36, 30);
                            }
                            return;
                        }
                        canvas.width = bmp.width;
                        canvas.height = bmp.height;
                        const ctx = canvas.getContext('2d');
                        ctx?.drawImage(bmp, 0, 0);
                        bmp.close();
                    })();
                }
            },
            { root, rootMargin: '40px', threshold: 0.01 }
        );
        for (const c of slots) io.observe(c);
        return () => io.disconnect();
    }, [slideCount, renderThumb]);

    return (
        <div
            ref={stripRef}
            className="mb-2 flex gap-1 overflow-x-auto rounded-lg border border-[#25292b] bg-black/30 p-2"
            data-testid="spike-pptx-thumbs"
            aria-label="Lazy slide thumbnails"
        >
            {Array.from({ length: slideCount }, (_, i) => (
                <button
                    key={i}
                    type="button"
                    className="shrink-0 rounded border border-transparent hover:border-teal-500"
                    onClick={() => onSelect(i)}
                    title={`Slide ${i + 1}`}
                >
                    <canvas
                        data-thumb-slot
                        data-slide-index={i}
                        width={96}
                        height={54}
                        className="block h-[54px] w-[96px] bg-[#2a2e30]"
                    />
                    <span className="mt-0.5 block text-center text-[10px] text-[#9aa3a0]">{i + 1}</span>
                </button>
            ))}
        </div>
    );
}

export default function PreviewSpikePptxPage() {
    const [engine, setEngine] = useState<PptxEngineKey>('silurus');
    const [fixtureId, setFixtureId] = useState<PptxSpikeFixtureId>('emailTriage');
    const [isolate, setIsolate] = useState(true);
    const [showThumbs, setShowThumbs] = useState(true);
    const [status, setStatus] = useState('Idle');
    const [loading, setLoading] = useState(false);
    const [logs, setLogs] = useState<RunLog[]>([]);
    const [searchHits, setSearchHits] = useState<number | null>(null);
    const [failMessage, setFailMessage] = useState<string | null>(null);
    const [downloadBytes, setDownloadBytes] = useState<ArrayBuffer | null>(null);
    const [downloadName, setDownloadName] = useState('presentation.pptx');
    const [partFailures, setPartFailures] = useState<PptxPartFailureInfo[]>([]);
    const [slideCount, setSlideCount] = useState(0);
    const [renderThumbFn, setRenderThumbFn] = useState<
        ((slideIndex: number, widthPx?: number) => Promise<ImageBitmap | null>) | null
    >(null);
    const hostRef = useRef<HTMLDivElement>(null);
    const destroyRef = useRef<(() => void) | null>(null);
    const controlsRef = useRef<ThumbControls | null>(null);

    const teardown = useCallback(() => {
        destroyRef.current?.();
        destroyRef.current = null;
        controlsRef.current = null;
        hostRef.current?.replaceChildren();
        setSearchHits(null);
        setFailMessage(null);
        setDownloadBytes(null);
        setPartFailures([]);
        setSlideCount(0);
        setRenderThumbFn(null);
    }, []);

    useEffect(() => () => teardown(), [teardown]);

    const triggerDownload = () => {
        if (!downloadBytes) return;
        const blob = new Blob([new Uint8Array(downloadBytes)], {
            type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = downloadName;
        a.click();
        URL.revokeObjectURL(url);
    };

    const run = async () => {
        teardown();
        setLoading(true);
        setStatus('Building…');
        const fixture = PPTX_SPIKE_FIXTURES.find((f) => f.id === fixtureId)!;
        setDownloadName(fixture.fileName);
        const limits = getPowerpointPreviewLimits();
        let bytes: ArrayBuffer;
        try {
            bytes = await fixture.build();
        } catch (e) {
            setStatus(`Build error: ${e instanceof Error ? e.message : String(e)}`);
            setLoading(false);
            return;
        }

        setDownloadBytes(bytes);

        if (bytes.byteLength > limits.maxBytes) {
            const msg = `File is too large for preview (max ${Math.round(limits.maxBytes / (1024 * 1024))} MB). Download the file instead.`;
            setFailMessage(msg);
            setStatus(msg);
            setLoading(false);
            return;
        }

        if (isOleCfbPackage(bytes) || fixture.id === 'encryptedCfb') {
            setFailMessage(ENCRYPTED_OFFICE_MESSAGE);
            setStatus(`CFB: ${ENCRYPTED_OFFICE_MESSAGE}`);
            setLoading(false);
            setLogs((p) => [
                {
                    at: new Date().toISOString(),
                    engine,
                    fixture: fixture.id,
                    ms: 0,
                    ok: false,
                    error: 'cfb-precheck',
                },
                ...p,
            ]);
            return;
        }

        setStatus('Mounting…');
        const heapBefore = readHeapMb();
        const t0 = performance.now();
        let firstPaintMs: number | undefined;
        const failures: PptxPartFailureInfo[] = [];
        try {
            if (!hostRef.current) throw new Error('No host');
            const controls: ThumbControls =
                engine === 'silurus'
                    ? await mountSilurusPptx(hostRef.current, bytes, {
                          onFirstPaint: (i) => {
                              firstPaintMs = i.ms;
                          },
                          onPartFailure: (f) => failures.push(f),
                      })
                    : await mountPptxRenderer(
                          hostRef.current,
                          bytes,
                          {
                              onFirstPaint: (i) => {
                                  firstPaintMs = i.ms;
                              },
                          },
                          undefined,
                          { isolate }
                      );
            destroyRef.current = controls.destroy;
            controlsRef.current = controls;
            const ms = Math.round(performance.now() - t0);
            const heapAfter = readHeapMb();
            const count = controls.slideCount ?? 0;
            setSlideCount(count);
            setPartFailures(controls.partFailures ?? failures);
            setRenderThumbFn(() => controls.renderThumb ?? null);

            const criteria =
                fixture.id === 'largeDeck'
                    ? {
                          slidesOk: count >= PPTX_LARGE_DECK_CRITERIA.slideCountMin,
                          firstSlideOk:
                              (firstPaintMs ?? ms) <= PPTX_LARGE_DECK_CRITERIA.firstSlideMsMax,
                          heapOk:
                              heapAfter === undefined
                                  ? 'n/a (no performance.memory)'
                                  : heapAfter <= PPTX_LARGE_DECK_CRITERIA.peakHeapMbMax,
                          noCrash: true,
                      }
                    : undefined;

            setStatus(
                `OK in ${ms} ms · slides=${count} · first=${firstPaintMs ?? '—'} ms` +
                    (criteria
                        ? ` · criteria first=${criteria.firstSlideOk} heap=${criteria.heapOk}`
                        : '')
            );
            setLogs((p) => [
                {
                    at: new Date().toISOString(),
                    engine,
                    fixture: fixture.id,
                    ms,
                    ok: true,
                    firstPaintMs,
                    slideCount: count,
                    heapBeforeMb: heapBefore,
                    heapAfterMb: heapAfter,
                    partFailures: (controls.partFailures ?? failures).length,
                    criteria,
                },
                ...p,
            ]);
        } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            const fallback =
                engine === 'silurus'
                    ? msg || SILURUS_RUNTIME_FAIL_MESSAGE
                    : msg;
            setFailMessage(fallback);
            setStatus(`Error: ${fallback}`);
            setLogs((p) => [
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
                ...p,
            ]);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="min-h-screen bg-[#0b0d0e] p-4 text-[#e8eceb] md:p-6">
            <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
                <div>
                    <h1 className="text-xl font-semibold">PPTX preview spike</h1>
                    <p className="mt-1 text-sm text-[#9aa3a0]">
                        Silurus-first · notes unsupported · no production until OK · pptx-renderer =
                        comparison only
                    </p>
                </div>
                <div className="flex gap-3 text-sm">
                    <a className="text-teal-300 underline" href="/dev/preview-spike">
                        DOCX
                    </a>
                    <a className="text-teal-300 underline" href="/dev/preview-spike-xlsx">
                        XLSX
                    </a>
                </div>
            </header>

            <p
                className="mb-3 rounded-lg border border-[#383f44] bg-black/30 px-3 py-2 text-xs text-[#c5cdc9]"
                role="note"
            >
                Speaker notes are <strong>not supported</strong>. Hidden slides default to{' '}
                <code>skip</code> (PDF export may still show them). Large-deck criteria: first slide ≤{' '}
                {PPTX_LARGE_DECK_CRITERIA.firstSlideMsMax} ms, peak heap ≤{' '}
                {PPTX_LARGE_DECK_CRITERIA.peakHeapMbMax} MB (Chromium), no tab crash; mobile uses
                stricter byte/slide caps.
            </p>

            <div className="mb-3 flex flex-wrap gap-4 text-sm">
                <fieldset className="flex gap-3">
                    {(['silurus', 'pptx-renderer'] as const).map((k) => (
                        <label key={k} className="inline-flex items-center gap-1.5">
                            <input
                                type="radio"
                                name="pptx-engine"
                                checked={engine === k}
                                onChange={() => setEngine(k)}
                            />
                            {k}
                        </label>
                    ))}
                </fieldset>
                {engine === 'pptx-renderer' && (
                    <label className="inline-flex items-center gap-1.5">
                        <input
                            type="checkbox"
                            checked={isolate}
                            onChange={(e) => setIsolate(e.target.checked)}
                        />
                        sandboxed iframe
                    </label>
                )}
                <label className="inline-flex items-center gap-1.5">
                    <input
                        type="checkbox"
                        checked={showThumbs}
                        onChange={(e) => setShowThumbs(e.target.checked)}
                    />
                    lazy thumbs
                </label>
                <fieldset className="flex flex-wrap gap-2">
                    {PPTX_SPIKE_FIXTURES.map((f) => (
                        <label key={f.id} className="inline-flex items-center gap-1.5">
                            <input
                                type="radio"
                                name="pptx-fixture"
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
                <button
                    type="button"
                    className="rounded-lg border border-[#383f44] px-3 py-2 text-sm"
                    onClick={() => {
                        void (async () => {
                            const n = await controlsRef.current?.search?.('SearchToken');
                            setSearchHits(typeof n === 'number' ? n : null);
                        })();
                    }}
                >
                    Search “SearchToken”
                </button>
                <span data-testid="spike-pptx-status" className="text-sm text-[#c5cdc9]">
                    {status}
                    {searchHits != null ? ` · search hits=${searchHits}` : ''}
                </span>
            </div>

            {failMessage && (
                <div
                    className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-700/50 bg-amber-950/80 px-3 py-2 text-sm text-amber-50"
                    role="alert"
                    data-testid="spike-pptx-fail"
                >
                    <span>{failMessage}</span>
                    <button
                        type="button"
                        onClick={triggerDownload}
                        className="shrink-0 rounded border border-amber-500/60 px-2 py-1 font-semibold hover:bg-amber-900"
                    >
                        Download
                    </button>
                </div>
            )}

            {partFailures.length > 0 && !failMessage && (
                <div
                    className="mb-3 rounded-lg border border-amber-700/40 bg-amber-950/60 px-3 py-2 text-xs text-amber-50"
                    role="status"
                    data-testid="spike-pptx-part-failures"
                >
                    {partFailures.length} slide(s) could not fully render:{' '}
                    {partFailures
                        .slice(0, 5)
                        .map((f) => `#${f.slideNumber}`)
                        .join(', ')}
                    {partFailures.length > 5 ? '…' : ''}. Placeholders are shown in-viewer — download
                    for full fidelity.
                    <button
                        type="button"
                        onClick={triggerDownload}
                        className="ml-2 underline"
                    >
                        Download
                    </button>
                </div>
            )}

            {showThumbs && engine === 'silurus' && slideCount > 0 && renderThumbFn && (
                <LazyThumbStrip
                    slideCount={slideCount}
                    renderThumb={renderThumbFn}
                    onSelect={(i) => controlsRef.current?.scrollToSlide?.(i)}
                />
            )}

            <div
                ref={hostRef}
                data-testid="spike-pptx-host"
                className="h-[min(70vh,720px)] w-full overflow-hidden rounded-xl border border-[#25292b] bg-[#1e1e1e]"
            />

            <pre
                className="mt-4 max-h-64 overflow-auto rounded-lg bg-black/40 p-3 text-xs"
                data-testid="spike-pptx-logs"
            >
                {JSON.stringify(logs, null, 2)}
            </pre>
        </div>
    );
}
