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
 * Notes: not supported. Thumbs: lazy low-res. Legacy .ppt → message + download.
 */
const PowerPointPreview: React.FC<PowerPointPreviewProps> = ({
    file,
    fileName,
    knownSizeBytes,
    onDownload,
}) => {
    const { config } = useAppConfig();
    const hostRef = useRef<HTMLDivElement>(null);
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
    const [hiddenCount, setHiddenCount] = useState(0);
    const [partFailures, setPartFailures] = useState<PptxPartFailureInfo[]>([]);
    const [smartArtSlides, setSmartArtSlides] = useState<number[]>([]);
    const [thumbsReady, setThumbsReady] = useState(false);
    const hint = nameHint(file, fileName);

    useEffect(() => {
        prefetchSilurusPptx('intent');
    }, []);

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
            setHiddenCount(0);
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
                    config,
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
                    config,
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
                    hiddenSlideMode: 'skip',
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
                setHiddenCount(controls.hiddenSlideCount);
                setPartFailures(controls.partFailures.length ? controls.partFailures : failures);
                setReady(true);
                setThumbsReady(true);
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
    }, [file, knownSizeBytes, hint, config]);

    // Lazy low-res thumbs
    useEffect(() => {
        if (!thumbsReady || !slideCount || !renderThumbRef.current) return;
        const root = document.querySelector('[data-testid="pptx-thumb-strip"]');
        if (!root) return;
        const slots = [...root.querySelectorAll<HTMLCanvasElement>('[data-thumb-slot]')];
        const renderThumb = renderThumbRef.current;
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
                        canvas.getContext('2d')?.drawImage(bmp, 0, 0);
                        bmp.close();
                    })();
                }
            },
            { root, rootMargin: '48px', threshold: 0.01 }
        );
        for (const c of slots) io.observe(c);
        return () => io.disconnect();
    }, [thumbsReady, slideCount]);

    if (legacy) {
        return <PreviewError message={LEGACY_PPT_MESSAGE} onDownload={onDownload} />;
    }

    const bannerBits: string[] = [];
    if (hiddenCount > 0) {
        bannerBits.push(
            `${hiddenCount} hidden slide${hiddenCount === 1 ? '' : 's'} not shown`
        );
    }
    if (smartArtSlides.length > 0) {
        bannerBits.push(
            `SmartArt on slide${smartArtSlides.length === 1 ? '' : 's'} ${smartArtSlides.slice(0, 8).join(', ')}${smartArtSlides.length > 8 ? '…' : ''} — if a shape is missing, download the file`
        );
    }
    if (partFailures.length > 0) {
        bannerBits.push(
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

            {bannerBits.length > 0 && !error && (
                <div
                    className="z-20 flex flex-wrap items-center justify-between gap-2 border-b border-amber-700/50 bg-amber-950/95 px-3 py-2 text-xs text-amber-50"
                    role="status"
                    data-testid="pptx-preview-notices"
                >
                    <ul className="list-inside list-disc space-y-0.5">
                        {bannerBits.map((b) => (
                            <li key={b}>{b}</li>
                        ))}
                    </ul>
                    <div className="flex shrink-0 items-center gap-2">
                        <span className="text-[10px] text-amber-200/80">Speaker notes not supported</span>
                        {onDownload && (
                            <button
                                type="button"
                                onClick={onDownload}
                                className="rounded border border-amber-500/60 px-2 py-1 font-semibold hover:bg-amber-900"
                            >
                                Download
                            </button>
                        )}
                    </div>
                </div>
            )}

            {!error && !bannerBits.length && ready && (
                <p className="sr-only">Speaker notes are not supported in preview.</p>
            )}

            {ready && !error && slideCount > 0 && (
                <div
                    className="flex shrink-0 gap-1 overflow-x-auto border-b border-neutral-800 bg-black/40 p-2"
                    data-testid="pptx-thumb-strip"
                    aria-label="Slide thumbnails"
                >
                    {Array.from({ length: slideCount }, (_, i) => (
                        <button
                            key={i}
                            type="button"
                            className="shrink-0 rounded border border-transparent hover:border-teal-500"
                            onClick={() => scrollToRef.current?.(i)}
                            title={`Slide ${i + 1}`}
                        >
                            <canvas
                                data-thumb-slot
                                data-slide-index={i}
                                width={96}
                                height={54}
                                className="block h-[54px] w-[96px] bg-neutral-800"
                            />
                            <span className="mt-0.5 block text-center text-[10px] text-neutral-400">
                                {i + 1}
                            </span>
                        </button>
                    ))}
                </div>
            )}

            <div
                ref={hostRef}
                className={`min-h-0 flex-1 ${ready && !error ? '' : 'invisible'}`}
                data-testid="pptx-preview-host"
            />
        </div>
    );
};

export default PowerPointPreview;
