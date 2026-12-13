import React, { useEffect, useRef, useState } from 'react';
import { fileExtension } from '../../lib/previewFileType';
import { fetchPreviewBytes } from '../../lib/preview/fetchPreviewBytes';
import { PreviewCapError, PreviewFetchError } from '../../lib/preview/types';
import { mountSilurusPptx } from '../../lib/preview/engines/powerpointSilurus';
import type { PptxPartFailureInfo } from '../../lib/preview/engines/powerpointSilurus';
import { getPowerpointPreviewLimits } from '../../lib/preview/powerpointLimits';
import { detectPptxSmartArtSlideNumbers } from '../../lib/preview/detectPptxSmartArt';
import {
    isSilurusRuntimeFailure,
    SILURUS_RUNTIME_FAIL_MESSAGE,
} from '../../lib/preview/silurusRuntime';
import { gateOfficePreview, LEGACY_PPT_MESSAGE } from '../../lib/preview/officePreviewGate';
import { prefetchSilurusPptx } from '../../lib/preview/prefetchSilurus';
import { attachCentralSlideTracker } from '../../lib/preview/pptxCentralSlide';
import { useAppConfig } from '../../context/AppConfigContext';
import { PreviewError, PreviewLoading } from './PreviewStatus';

interface PowerPointPreviewProps {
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

/**
 * Production PPTX: Silurus-first. pptx-renderer is never imported.
 * Notes: not supported (no UI chrome). Hidden slides shown dimmed.
 * Thumbs: vertical left rail (PowerPoint-like). Legacy .ppt → message + download.
 */
const PowerPointPreview: React.FC<PowerPointPreviewProps> = ({
    file,
    fileName,
    knownSizeBytes,
    onDownload,
}) => {
    const { config } = useAppConfig();
    const disableSilurus = config?.disableSilurusPreview === true;
    const hostRef = useRef<HTMLDivElement>(null);
    const thumbStripRef = useRef<HTMLElement>(null);
    const destroyRef = useRef<(() => void) | null>(null);
    const scrollToRef = useRef<((i: number) => void) | null>(null);
    const renderThumbRef = useRef<
        ((i: number, w?: number) => Promise<ImageBitmap | null>) | null
    >(null);
    const [loading, setLoading] = useState(true);
    const [progress, setProgress] = useState<number | null>(null);
    const [elapsedSec, setElapsedSec] = useState(0);
    const [error, setError] = useState<string | null>(null);
    const [legacy, setLegacy] = useState(false);
    const [ready, setReady] = useState(false);
    const [slideCount, setSlideCount] = useState(0);
    const [activeSlide, setActiveSlide] = useState(0);
    const [hiddenFlags, setHiddenFlags] = useState<boolean[]>([]);
    const [partFailures, setPartFailures] = useState<PptxPartFailureInfo[]>([]);
    const [smartArtSlides, setSmartArtSlides] = useState<number[]>([]);
    const [thumbsReady, setThumbsReady] = useState(false);
    const hint = nameHint(file, fileName);

    useEffect(() => {
        if (!disableSilurus) prefetchSilurusPptx('intent');
    }, [disableSilurus]);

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
            setLegacy(false);
            setReady(false);
            setProgress(null);
            setSlideCount(0);
            setActiveSlide(0);
            setHiddenFlags([]);
            setPartFailures([]);
            setSmartArtSlides([]);
            setThumbsReady(false);
            destroyRef.current?.();
            destroyRef.current = null;
            scrollToRef.current = null;
            renderThumbRef.current = null;
            hostRef.current?.replaceChildren();

            const limits = getPowerpointPreviewLimits();

            try {
                const ext = fileExtension(hint);
                if (ext === 'ppt') {
                    setLegacy(true);
                    return;
                }

                const killed = gateOfficePreview({
                    fileName: hint || 'deck.pptx',
                    kind: 'powerpoint',
                    config: { disableSilurusPreview: disableSilurus },
                });
                if (!killed.ok) {
                    setError(killed.message);
                    return;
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

                const gated = gateOfficePreview({
                    fileName: hint || 'deck.pptx',
                    kind: 'powerpoint',
                    bytes,
                    config: { disableSilurusPreview: disableSilurus },
                });
                if (!gated.ok) {
                    setError(gated.message);
                    return;
                }

                const smartArt = await detectPptxSmartArtSlideNumbers(bytes);
                if (ac.signal.aborted) return;
                setSmartArtSlides(smartArt);

                if (!hostRef.current) return;
                const failures: PptxPartFailureInfo[] = [];
                const controls = await mountSilurusPptx({
                    container: hostRef.current,
                    bytes,
                    signal: ac.signal,
                    limits,
                    hiddenSlideMode: 'dim',
                    onPartFailure: (f) => failures.push(f),
                });
                if (ac.signal.aborted) {
                    controls.destroy();
                    return;
                }
                destroyRef.current = controls.destroy;
                scrollToRef.current = controls.scrollToSlide;
                renderThumbRef.current = controls.renderThumb;
                setSlideCount(controls.slideCount);
                setHiddenFlags(
                    Array.from({ length: controls.slideCount }, (_, i) => controls.isHidden(i))
                );
                setPartFailures(controls.partFailures.length ? controls.partFailures : failures);
                setReady(true);
                setThumbsReady(true);
                // Highlight the slide closest to the viewport center (not top-visible).
                const stopTrack = attachCentralSlideTracker(
                    hostRef.current,
                    controls.slideCount,
                    setActiveSlide
                );
                const prevDestroy = destroyRef.current;
                destroyRef.current = () => {
                    stopTrack();
                    prevDestroy?.();
                };
            } catch (e) {
                if (ac.signal.aborted) return;
                if (e instanceof PreviewCapError || e instanceof PreviewFetchError) {
                    setError(e.message);
                } else if (isSilurusRuntimeFailure(e)) {
                    setError(SILURUS_RUNTIME_FAIL_MESSAGE);
                } else {
                    console.error(e);
                    setError(e instanceof Error ? e.message : 'Failed to open presentation.');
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
    }, [file, knownSizeBytes, hint, disableSilurus]);

    // Lazy low-res thumbs (vertical strip)
    useEffect(() => {
        if (!thumbsReady || !slideCount || !renderThumbRef.current) return;
        const root = thumbStripRef.current;
        if (!root) return;
        let cancelled = false;
        const slots = [...root.querySelectorAll<HTMLCanvasElement>('[data-thumb-slot]')];
        const renderThumb = renderThumbRef.current;
        const io = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    if (!entry.isIntersecting || cancelled) continue;
                    const canvas = entry.target as HTMLCanvasElement;
                    const idx = Number(canvas.dataset.slideIndex);
                    if (!Number.isFinite(idx) || canvas.dataset.loaded === '1') continue;
                    canvas.dataset.loaded = '1';
                    void (async () => {
                        try {
                            const bmp = await renderThumb(idx, 120);
                            if (cancelled) {
                                bmp?.close();
                                return;
                            }
                            if (!bmp) {
                                const ctx = canvas.getContext('2d');
                                if (ctx) {
                                    canvas.width = 120;
                                    canvas.height = 68;
                                    ctx.fillStyle = '#27272a';
                                    ctx.fillRect(0, 0, 120, 68);
                                    ctx.fillStyle = '#a1a1aa';
                                    ctx.font = '11px sans-serif';
                                    ctx.fillText('n/a', 48, 38);
                                }
                                return;
                            }
                            canvas.width = bmp.width;
                            canvas.height = bmp.height;
                            canvas.getContext('2d')?.drawImage(bmp, 0, 0);
                            bmp.close();
                        } catch {
                            /* ignore thumbnail render error */
                        }
                    })();
                }
            },
            { root, rootMargin: '80px', threshold: 0.01 }
        );
        for (const c of slots) io.observe(c);
        return () => {
            cancelled = true;
            io.disconnect();
        };
    }, [thumbsReady, slideCount]);

    // Keep active thumb visible in the rail
    useEffect(() => {
        if (!ready || slideCount <= 0) return;
        const el = thumbStripRef.current?.querySelector(`[data-slide-index="${activeSlide}"]`);
        el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, [activeSlide, ready, slideCount]);

    if (legacy) {
        return <PreviewError message={LEGACY_PPT_MESSAGE} onDownload={onDownload} />;
    }

    const a11yBits: string[] = [];
    if (smartArtSlides.length > 0) {
        a11yBits.push(
            `SmartArt on slide${smartArtSlides.length === 1 ? '' : 's'} ${smartArtSlides.slice(0, 8).join(', ')}${smartArtSlides.length > 8 ? '…' : ''}`
        );
    }
    if (partFailures.length > 0) {
        a11yBits.push(
            `${partFailures.length} slide(s) could not fully render (placeholders shown)`
        );
    }

    return (
        <div className="relative flex h-full w-full flex-col overflow-hidden rounded-xl bg-[#1e1e1e]">
            {(loading || error) && (
                <div className="absolute inset-0 z-10 bg-neutral-950/90">
                    {loading && (
                        <PreviewLoading
                            label="Loading presentation…"
                            progress={progress}
                            elapsedSec={elapsedSec}
                            onDownload={onDownload}
                        />
                    )}
                    {!loading && error && <PreviewError message={error} onDownload={onDownload} />}
                </div>
            )}

            {a11yBits.length > 0 && ready && !error && (
                <p className="sr-only" role="status" data-testid="pptx-preview-notices">
                    {a11yBits.join('. ')}
                </p>
            )}

            <div
                className={`flex min-h-0 flex-1 flex-row overflow-hidden ${ready && !error ? '' : 'invisible'}`}
            >
                {ready && !error && slideCount > 0 && (
                    <nav
                        ref={thumbStripRef}
                        className="z-[1] flex w-[7.25rem] shrink-0 flex-col overflow-y-auto overscroll-contain border-r border-neutral-800 bg-[#141416] py-2"
                        data-testid="pptx-thumb-strip"
                        aria-label="Slide thumbnails"
                    >
                        <ul className="flex flex-col gap-2.5 px-2">
                            {Array.from({ length: slideCount }, (_, i) => {
                                const hidden = hiddenFlags[i] === true;
                                const active = i === activeSlide;
                                return (
                                    <li key={i} className="list-none">
                                        <button
                                            type="button"
                                            className="group flex w-full flex-col items-center gap-1 rounded-md bg-transparent p-0 text-left"
                                            onClick={() => {
                                                setActiveSlide(i);
                                                scrollToRef.current?.(i);
                                            }}
                                            aria-label={
                                                hidden
                                                    ? `Slide ${i + 1}, hidden`
                                                    : `Slide ${i + 1}`
                                            }
                                            aria-current={active ? 'true' : undefined}
                                        >
                                            <span
                                                className={`relative block w-full overflow-hidden rounded-[3px] bg-neutral-800 ring-offset-1 ring-offset-[#141416] transition-[box-shadow,opacity] ${
                                                    active
                                                        ? 'ring-2 ring-teal-500'
                                                        : 'ring-1 ring-neutral-700/80 group-hover:ring-neutral-500'
                                                } ${hidden ? 'opacity-45' : ''}`}
                                            >
                                                <canvas
                                                    data-thumb-slot
                                                    data-slide-index={i}
                                                    data-hidden={hidden ? '1' : '0'}
                                                    width={120}
                                                    height={68}
                                                    className="block aspect-video h-auto w-full bg-neutral-800"
                                                />
                                                {hidden && (
                                                    <span
                                                        className="pointer-events-none absolute inset-0 bg-black/35"
                                                        aria-hidden
                                                    />
                                                )}
                                            </span>
                                            <span
                                                className={`text-[10px] leading-none tabular-nums ${
                                                    active
                                                        ? 'font-medium text-teal-300'
                                                        : hidden
                                                          ? 'text-neutral-600'
                                                          : 'text-neutral-500'
                                                }`}
                                            >
                                                {i + 1}
                                            </span>
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    </nav>
                )}

                <div
                    ref={hostRef}
                    className="relative z-0 min-h-0 min-w-0 flex-1 overflow-hidden"
                    data-testid="pptx-preview-host"
                />
            </div>
        </div>
    );
};

export default PowerPointPreview;
