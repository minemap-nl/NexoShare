import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, ShieldCheck, Code2, Eye, FileX } from 'lucide-react';
import { buildSandboxedHtmlDoc } from '../../lib/safeHtmlPreview';
import { fetchPreviewBytes } from '../../lib/preview/fetchPreviewBytes';

interface HtmlPreviewProps {
    file: File | Blob | string;
}

const MAX_HTML_PREVIEW_BYTES = 5 * 1024 * 1024; // 5 MB safety cap

function getSharePayloadArgs(url: string): { url: string; body: string } | null {
    if (url.startsWith('blob:') || url.startsWith('data:')) return null;
    try {
        const u = new URL(url, typeof window !== 'undefined' ? window.location.origin : 'http://localhost');
        const m = u.pathname.match(/\/(?:api\/)?shares\/([^/]+)\/files\/([^/]+)/);
        if (!m) return null;
        const [, rawShareId, rawFileId] = m;
        const shareId = decodeURIComponent(rawShareId);
        const fileId = decodeURIComponent(rawFileId);
        const hasApi = u.pathname.includes('/api/');
        return {
            url: hasApi ? `${u.origin}/api/ui/payload` : `${u.origin}/ui/payload`,
            body: JSON.stringify({ a: shareId, b: fileId }),
        };
    } catch {
        return null;
    }
}

function decodeBase64Utf8(b64: string): string {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

const HtmlPreview: React.FC<HtmlPreviewProps> = ({ file }) => {
    const [rawHtml, setRawHtml] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [tab, setTab] = useState<'preview' | 'source'>('preview');

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setError(null);
        setRawHtml(null);

        const load = async () => {
            try {
                let text = '';
                if (typeof file === 'string') {
                    const payloadArgs = getSharePayloadArgs(file);
                    if (payloadArgs) {
                        const res = await fetch(payloadArgs.url, {
                            method: 'POST',
                            credentials: 'include',
                            headers: { 'Content-Type': 'application/json' },
                            body: payloadArgs.body,
                        });
                        if (!res.ok) throw new Error(`HTTP ${res.status}`);
                        const json = await res.json();
                        if (typeof json?.d !== 'string') throw new Error('Invalid payload');
                        // Base64 is ~4/3 of byte length
                        if (json.d.length * 0.75 > MAX_HTML_PREVIEW_BYTES) {
                            throw new Error('File is too large for safe preview (max 5 MB).');
                        }
                        text = decodeBase64Utf8(json.d);
                    } else {
                        const bytes = await fetchPreviewBytes({
                            source: file,
                            maxBytes: MAX_HTML_PREVIEW_BYTES,
                        });
                        text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
                    }
                } else {
                    if (file.size > MAX_HTML_PREVIEW_BYTES) {
                        throw new Error('File is too large for safe preview (max 5 MB).');
                    }
                    text = await file.text();
                }

                if (!cancelled) {
                    setRawHtml(text);
                }
            } catch (e: any) {
                if (!cancelled) {
                    setError(e?.message || 'Could not load HTML preview.');
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        };

        void load();
        return () => {
            cancelled = true;
        };
    }, [file]);

    const sandboxedDoc = useMemo(() => {
        if (rawHtml === null) return '';
        return buildSandboxedHtmlDoc(rawHtml);
    }, [rawHtml]);

    if (loading) {
        return (
            <div className="flex h-full items-center justify-center">
                <Loader2 className="h-8 w-8 animate-spin text-primary-400" />
            </div>
        );
    }

    if (error || rawHtml === null) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-3 rounded-xl bg-[#151719] p-6 text-center text-neutral-400">
                <FileX className="h-12 w-12 text-neutral-600" />
                <p className="text-sm">{error || 'Could not load HTML preview.'}</p>
            </div>
        );
    }

    return (
        <div className="flex h-full w-full flex-col overflow-hidden rounded-xl border border-[#25292b] bg-[#151719]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#25292b] bg-[#0f1113] px-3.5 py-2.5">
                <div className="flex items-center gap-2 text-xs text-[#9aa3a0]">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-primary-400" aria-hidden />
                    <span>Sandboxed preview · Scripts, forms &amp; external requests blocked</span>
                </div>
                <div
                    role="group"
                    aria-label="HTML preview mode"
                    className="flex gap-0.5 rounded-lg border border-[#25292b] bg-[#151719] p-0.5"
                >
                    <button
                        type="button"
                        onClick={() => setTab('preview')}
                        aria-pressed={tab === 'preview'}
                        className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                            tab === 'preview'
                                ? 'bg-primary-400/18 text-primary-400'
                                : 'text-[#9aa3a0] hover:text-white'
                        }`}
                    >
                        <Eye className="h-3.5 w-3.5" aria-hidden />
                        Preview
                    </button>
                    <button
                        type="button"
                        onClick={() => setTab('source')}
                        aria-pressed={tab === 'source'}
                        className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                            tab === 'source'
                                ? 'bg-primary-400/18 text-primary-400'
                                : 'text-[#9aa3a0] hover:text-white'
                        }`}
                    >
                        <Code2 className="h-3.5 w-3.5" aria-hidden />
                        Source
                    </button>
                </div>
            </div>

            {tab === 'preview' ? (
                <iframe
                    title="Sandboxed HTML preview"
                    sandbox=""
                    srcDoc={sandboxedDoc}
                    referrerPolicy="no-referrer"
                    className="h-full w-full flex-1 border-0 bg-white"
                />
            ) : (
                <div className="h-full w-full flex-1 overflow-auto bg-[#111315] p-4 font-mono text-xs leading-relaxed text-[#d5dbd9]">
                    <pre className="whitespace-pre-wrap break-words">{rawHtml}</pre>
                </div>
            )}
        </div>
    );
};

export default HtmlPreview;
