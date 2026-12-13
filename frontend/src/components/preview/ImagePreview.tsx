import React, { useState, useEffect } from 'react';
import { TransformWrapper, TransformComponent } from 'react-zoom-pan-pinch';
import { Loader2, ZoomIn, ZoomOut, RotateCw, ImageOff } from 'lucide-react';

interface ImagePreviewProps {
    file: File | Blob | string;
}

const toolbarBtn =
    'p-2.5 md:p-2 hover:bg-white/10 rounded-lg text-white transition touch-manipulation min-h-11 min-w-11 md:min-h-0 md:min-w-0 flex items-center justify-center';

function toInlinePreviewUrl(rawUrl: string): string {
    if (!rawUrl.includes('/shares/') || !rawUrl.includes('/files/') || rawUrl.includes('inline=')) {
        return rawUrl;
    }
    return rawUrl.includes('?') ? `${rawUrl}&inline=1` : `${rawUrl}?inline=1`;
}

const ImagePreview: React.FC<ImagePreviewProps> = ({ file }) => {
    const [url, setUrl] = useState<string | null>(null);
    const [rotation, setRotation] = useState(0);
    const [loaded, setLoaded] = useState(false);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        setLoaded(false);
        setFailed(false);
        setRotation(0);
        if (typeof file === 'string') {
            setUrl(toInlinePreviewUrl(file));
        } else {
            const objectUrl = URL.createObjectURL(file);
            setUrl(objectUrl);
            return () => URL.revokeObjectURL(objectUrl);
        }
    }, [file]);

    if (!url) {
        return (
            <div className="flex h-full items-center justify-center">
                <Loader2 className="h-8 w-8 animate-spin text-primary-400" />
            </div>
        );
    }

    if (failed) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-3 rounded-xl bg-black/50 text-neutral-400">
                <ImageOff className="h-12 w-12 text-neutral-600" />
                <p className="text-sm">Could not load full-resolution preview.</p>
            </div>
        );
    }

    return (
        <div className="flex h-full w-full flex-col">
            <div className="relative flex flex-1 items-center justify-center overflow-hidden rounded-xl bg-black/50 p-2 md:p-4 md:pr-16">
                {!loaded && (
                    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
                        <Loader2 className="h-8 w-8 animate-spin text-primary-400" />
                    </div>
                )}
                <TransformWrapper initialScale={1} minScale={0.5} maxScale={4} centerOnInit>
                    {({ zoomIn, zoomOut }) => (
                        /* Wrapper sizes to the image so controls can dock to the image box,
                           not the empty pane above a centered thumbnail. */
                        <div className="relative inline-block max-h-full max-w-full">
                            {/* Desktop: dock just to the right of the image's top-right corner */}
                            <div className="absolute top-0 left-full z-20 ml-2 hidden flex-col gap-1 rounded-lg border border-neutral-800 bg-neutral-900/90 p-1.5 backdrop-blur-sm md:flex">
                                <button type="button" onClick={() => zoomIn()} className={toolbarBtn} title="Zoom in">
                                    <ZoomIn className="h-5 w-5" />
                                </button>
                                <button type="button" onClick={() => zoomOut()} className={toolbarBtn} title="Zoom out">
                                    <ZoomOut className="h-5 w-5" />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setRotation((r) => (r + 90) % 360)}
                                    className={toolbarBtn}
                                    title="Rotate"
                                >
                                    <RotateCw className="h-5 w-5" />
                                </button>
                            </div>
                            {/* Mobile: overlay on the image (no room beside it) */}
                            <div className="absolute top-2 right-2 z-20 flex flex-col gap-1 rounded-lg border border-neutral-800 bg-neutral-900/90 p-1 backdrop-blur-sm md:hidden">
                                <button type="button" onClick={() => zoomIn()} className={toolbarBtn} title="Zoom in">
                                    <ZoomIn className="h-5 w-5" />
                                </button>
                                <button type="button" onClick={() => zoomOut()} className={toolbarBtn} title="Zoom out">
                                    <ZoomOut className="h-5 w-5" />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setRotation((r) => (r + 90) % 360)}
                                    className={toolbarBtn}
                                    title="Rotate"
                                >
                                    <RotateCw className="h-5 w-5" />
                                </button>
                            </div>
                            <TransformComponent
                                wrapperClass="!max-h-[min(70vh,100%)] !max-w-full"
                                contentClass="!flex !items-center !justify-center"
                            >
                                <img
                                    src={url}
                                    alt="Preview"
                                    onLoad={() => setLoaded(true)}
                                    onError={() => setFailed(true)}
                                    className={`max-h-[min(70vh,100%)] max-w-full object-contain transition-all duration-300 ${loaded ? 'opacity-100' : 'opacity-0'}`}
                                    style={{ transform: `rotate(${rotation}deg)` }}
                                    draggable={false}
                                />
                            </TransformComponent>
                        </div>
                    )}
                </TransformWrapper>
            </div>
        </div>
    );
};

export default ImagePreview;
