import React, { useEffect, useRef, useState } from 'react';
import { fileExtension } from '../../lib/previewFileType';
import { PREVIEW_MAX_BYTES } from '../../lib/preview/caps';
import { fetchPreviewBytes } from '../../lib/preview/fetchPreviewBytes';
import { PreviewCapError, PreviewFetchError } from '../../lib/preview/types';
import { mountSilurusDocx } from '../../lib/preview/engines/wordSilurus';
import { prefetchSilurusDocx } from '../../lib/preview/prefetchSilurus';
import {
    isSilurusRuntimeFailure,
    SILURUS_RUNTIME_FAIL_MESSAGE,
} from '../../lib/preview/silurusRuntime';
import { gateOfficePreview, LEGACY_DOC_MESSAGE } from '../../lib/preview/officePreviewGate';
import { useAppConfig } from '../../context/AppConfigContext';
import { PreviewError, PreviewLoading } from './PreviewStatus';

interface WordPreviewProps {
    file: File | Blob | string;
    fileName?: string;
    knownSizeBytes?: number;
    onDownload?: () => void;
}

/**
 * Production Word preview: Silurus DocxScrollViewer + fitWidth.
 * docx-preview is never imported here.
 */
const WordPreview: React.FC<WordPreviewProps> = ({ file, fileName, knownSizeBytes, onDownload }) => {
    const { config } = useAppConfig();
    const disableSilurus = config?.disableSilurusPreview === true;
    const hostRef = useRef<HTMLDivElement>(null);
    const destroyRef = useRef<(() => void) | null>(null);
    const [loading, setLoading] = useState(true);
    const [progress, setProgress] = useState<number | null>(null);
    const [elapsedSec, setElapsedSec] = useState(0);
    const [error, setError] = useState<string | null>(null);
    const [legacy, setLegacy] = useState(false);
    const [ready, setReady] = useState(false);

    useEffect(() => {
        if (!disableSilurus) prefetchSilurusDocx('intent');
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
            destroyRef.current?.();
            destroyRef.current = null;
            hostRef.current?.replaceChildren();

            try {
                const nameHint = fileName || (typeof file === 'string' ? file : (file as File).name || '');
                const ext = fileExtension(nameHint);
                if (ext === 'doc') {
                    setLegacy(true);
                    return;
                }

                const killed = gateOfficePreview({
                    fileName: nameHint || 'document.docx',
                    kind: 'word',
                    config: { disableSilurusPreview: disableSilurus },
                });
                if (!killed.ok) {
                    setError(killed.message);
                    return;
                }

                const bytes = await fetchPreviewBytes({
                    source: file,
                    maxBytes: PREVIEW_MAX_BYTES.word,
                    knownSizeBytes,
                    signal: ac.signal,
                    onProgress: (loaded, total) => {
                        if (total && total > 0) setProgress(loaded / total);
                        else setProgress(null);
                    },
                });
                if (ac.signal.aborted) return;

                const gated = gateOfficePreview({
                    fileName: nameHint || 'document.docx',
                    kind: 'word',
                    bytes,
                    config: { disableSilurusPreview: disableSilurus },
                });
                if (!gated.ok) {
                    setError(gated.message);
                    return;
                }

                if (!hostRef.current) return;
                const controls = await mountSilurusDocx({
                    container: hostRef.current,
                    bytes,
                    signal: ac.signal,
                });
                if (ac.signal.aborted) {
                    controls.destroy();
                    return;
                }
                destroyRef.current = controls.destroy;
                setReady(true);
            } catch (e) {
                if (ac.signal.aborted) return;
                if (e instanceof PreviewCapError || e instanceof PreviewFetchError) {
                    setError(e.message);
                } else if (isSilurusRuntimeFailure(e)) {
                    setError(SILURUS_RUNTIME_FAIL_MESSAGE);
                } else {
                    console.error(e);
                    setError(e instanceof Error ? e.message : 'Failed to open Word document.');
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
    }, [file, fileName, knownSizeBytes, disableSilurus]);

    if (legacy) {
        return <PreviewError message={LEGACY_DOC_MESSAGE} onDownload={onDownload} />;
    }

    return (
        <div className="relative h-full w-full overflow-hidden rounded-xl bg-[#525659]">
            {(loading || error) && (
                <div className="absolute inset-0 z-10 bg-neutral-950/90">
                    {loading && (
                        <PreviewLoading
                            label="Loading document…"
                            progress={progress}
                            elapsedSec={elapsedSec}
                            onDownload={onDownload}
                        />
                    )}
                    {!loading && error && <PreviewError message={error} onDownload={onDownload} />}
                </div>
            )}
            <div
                ref={hostRef}
                className={`h-full w-full ${ready && !error ? '' : 'invisible'}`}
                data-testid="word-preview-host"
            />
        </div>
    );
};

export default WordPreview;
