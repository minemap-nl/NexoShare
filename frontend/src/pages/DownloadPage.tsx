import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
    Download,
    FileQuestion,
    Loader2,
    List as ListIcon,
    Search,
    X,
    Clock,
    CheckCircle2,
    ChevronDown,
    ChevronUp,
} from 'lucide-react';
import DOMPurify from 'dompurify';
import { API_URL } from '../api/constants';
import { formatBytes } from '../lib';
import {
    formatExpiryLabel,
    formatSummaryParts,
    summarizeShareFiles,
    type GalleryFile,
} from '../lib/galleryLayout';
import { useUI } from '../context/UIContext';
import { GlobalStyles } from '../components/layout/GlobalStyles';
import { Footer } from '../components/layout/Footer';
import { ShareGallery } from '../components/files/ShareGallery';
import { ShareListView } from '../components/files/ShareListView';
import { GuestUploadView } from './GuestUploadPage';
import {
    isSilurusOfficeName,
    prefetchSilurusForName,
} from '../lib/preview/prefetchSilurus';

/** Asymmetric mosaic icon matching Claude's gallery design. */
function MosaicIcon({ className = 'h-5 w-5' }: { className?: string }) {
    return (
        <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className={className}
        >
            <rect x="3" y="3" width="7" height="9" rx="1.5" />
            <rect x="14" y="3" width="7" height="5" rx="1.5" />
            <rect x="14" y="12" width="7" height="9" rx="1.5" />
            <rect x="3" y="16" width="7" height="5" rx="1.5" />
        </svg>
    );
}

function ShareDescriptionBanner({ message }: { message: string }) {
    const [expanded, setExpanded] = useState(false);

    const sanitized = useMemo(
        () =>
            DOMPurify.sanitize(message, {
                ALLOWED_TAGS: ['b', 'i', 'em', 'strong', 'br', 'p'],
                ALLOWED_ATTR: [],
            }).trim(),
        [message]
    );

    const plainText = useMemo(
        () => sanitized.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, '').trim(),
        [sanitized]
    );

    if (!plainText) return null;

    const lineCount = plainText.split(/\r?\n/).length;
    const isLong = plainText.length > 220 || lineCount > 3;

    return (
        <div className="mb-5 rounded-2xl border border-[#25292b] border-l-2 border-l-primary-400/70 bg-[#151719]/85 px-4 py-3 text-[14px] leading-relaxed text-[#d5dbd9]">
            <div
                className={`whitespace-pre-line break-words [&_p]:mb-1.5 [&_p:last-child]:mb-0 ${
                    isLong && !expanded ? 'line-clamp-3' : ''
                }`}
                dangerouslySetInnerHTML={{ __html: sanitized }}
            />
            {isLong && (
                <button
                    type="button"
                    onClick={() => setExpanded((v) => !v)}
                    className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-primary-400 transition hover:text-primary-300"
                >
                    {expanded ? (
                        <>
                            <span>Show less</span>
                            <ChevronUp className="h-3.5 w-3.5" aria-hidden />
                        </>
                    ) : (
                        <>
                            <span>Show more</span>
                            <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                        </>
                    )}
                </button>
            )}
        </div>
    );
}

export function DownloadPage() {
    const { id } = useParams();
    const navigate = useNavigate();
    const [data, setData] = useState<any>(null);
    const [browserPath, setBrowserPath] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [password, setPassword] = useState('');
    // null = follow the server (effectiveViewMode); otherwise the visitor's manual toggle.
    const [viewOverride, setViewOverride] = useState<'list' | 'gallery' | null>(null);
    const [flatMode, setFlatMode] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
    const [mobileSelectMode, setMobileSelectMode] = useState(false);
    const searchInputRef = useRef<HTMLInputElement>(null);
    const { notify, preview, isPreviewing } = useUI();

    useEffect(() => {
        setViewOverride(null);
        setFlatMode(false);
        setError(null);
        setData(null);
        setSearchQuery('');
        setSelectedIds(new Set());
        setMobileSelectMode(false);

        fetch(`${API_URL}/public/shares/${id}`)
            .then(async (r) => {
                if (r.status === 404) {
                    setError('Share not found');
                    return null;
                }
                if (r.status === 410) {
                    setError('This share is no longer available (expired or limit reached)');
                    return null;
                }
                if (!r.ok) {
                    setError('An error occurred');
                    return null;
                }
                return r.json();
            })
            .then((d) => {
                if (d) {
                    if (d.id && id && d.id !== id) {
                        navigate(`/s/${d.id}`, { replace: true });
                        return;
                    }
                    setData(d);
                    setBrowserPath('');
                }
            })
            .catch(() => setError('Network error'));
    }, [id, navigate]);

    const shareFiles: GalleryFile[] = useMemo(() => (data?.files || []) as GalleryFile[], [data]);

    // Idle prefetch only on fast links with Network Information API (no Safari idle).
    useEffect(() => {
        for (const f of shareFiles) {
            const n = f.original_name || '';
            if (isSilurusOfficeName(n)) prefetchSilurusForName(n, 'idle');
        }
    }, [shareFiles]);
    const summary = useMemo(() => summarizeShareFiles(shareFiles), [shareFiles]);
    const summaryLine = useMemo(
        () => formatSummaryParts(summary, formatBytes(summary.totalBytes)),
        [summary]
    );
    const expiryLabel = useMemo(() => formatExpiryLabel(data?.expiresAt), [data?.expiresAt]);
    const hasMedia = summary.mediaCount > 0;
    const showSearch = shareFiles.length >= 4 || summary.hasFolders;

    // Reset flatMode automatically if a share has no folders.
    useEffect(() => {
        if (flatMode && !summary.hasFolders) setFlatMode(false);
    }, [flatMode, summary.hasFolders]);

    // Prune stale selections if share files update.
    useEffect(() => {
        const validIds = new Set(shareFiles.map((f) => String(f.id)));
        setSelectedIds((prev) => {
            if (prev.size === 0) return prev;
            let changed = false;
            const next = new Set<string>();
            for (const item of prev) {
                if (validIds.has(item)) next.add(item);
                else changed = true;
            }
            return changed ? next : prev;
        });
    }, [shareFiles]);

    // Press "/" anywhere (outside inputs/modals) to focus the share search bar.
    useEffect(() => {
        if (!showSearch || isPreviewing || data?.protected) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
            const target = e.target as HTMLElement | null;
            if (
                target &&
                (target.tagName === 'INPUT' ||
                    target.tagName === 'TEXTAREA' ||
                    target.tagName === 'SELECT' ||
                    target.isContentEditable)
            ) {
                return;
            }
            e.preventDefault();
            searchInputRef.current?.focus();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [showSearch, isPreviewing, data?.protected]);

    const verify = async () => {
        const res = await fetch(`${API_URL}/shares/${id}/verify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password }),
        });
        const json = await res.json();
        if (json.valid) {
            setData({
                ...data,
                files: json.files,
                protected: false,
                view_mode: json.view_mode,
                effectiveViewMode: json.effectiveViewMode,
            });
            setBrowserPath('');
        } else {
            notify('Wrong password', 'error');
        }
    };

    const selectedFiles = useMemo(() => {
        if (selectedIds.size === 0) return [];
        return shareFiles.filter((f) => selectedIds.has(String(f.id)));
    }, [shareFiles, selectedIds]);

    const selectedBytes = useMemo(
        () => selectedFiles.reduce((acc, f) => acc + (Number(f.size) || 0), 0),
        [selectedFiles]
    );

    const handleDownloadSelected = () => {
        if (selectedFiles.length === 0 || !id) return;
        const url =
            selectedFiles.length === 1
                ? `${API_URL}/shares/${encodeURIComponent(id)}/files/${encodeURIComponent(String(selectedFiles[0].id))}`
                : `${API_URL}/shares/${encodeURIComponent(id)}/download?files=${selectedFiles
                      .map((f) => encodeURIComponent(String(f.id)))
                      .join(',')}`;
        window.open(url, '_blank', 'noopener,noreferrer');
    };

    const clearSelection = () => {
        setSelectedIds(new Set());
        setMobileSelectMode(false);
    };

    const selectAllInShare = () => {
        setSelectedIds(new Set(shareFiles.map((f) => String(f.id))));
    };

    // Error Screen
    if (error) {
        return (
            <div className="flex min-h-screen items-center justify-center bg-[#0b0c0d] p-4">
                <div className="anim-scale w-full max-w-md rounded-2xl border border-[#25292b] bg-[#151719] p-8 text-center shadow-2xl">
                    <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-neutral-800/80">
                        <FileQuestion className="h-8 w-8 text-neutral-500" />
                    </div>
                    <h2 className="heading-panel mb-2">Unavailable</h2>
                    <p className="text-neutral-400">{error}</p>
                    <a
                        href="/"
                        className="mt-6 inline-block text-sm font-medium text-primary-300 transition hover:text-white"
                    >
                        Go to home
                    </a>
                </div>
            </div>
        );
    }

    if (!data) {
        return (
            <div className="flex min-h-screen items-center justify-center bg-[#0b0c0d] text-white">
                <Loader2 className="h-8 w-8 animate-spin text-primary-400" />
            </div>
        );
    }

    // Reverse capability (blind drop): the public payload never lists files; show the upload view.
    if (data.allowRecipientUploads || data.kind === 'reverse') {
        return <GuestUploadView id={data.id || id} />;
    }

    const appName = data.appName || 'Nexo Share';
    const shareTitle = (typeof data.name === 'string' && data.name.trim()) ? data.name.trim() : 'Shared files';

    // Password Gate (focused centered card)
    if (data.protected) {
        return (
            <div className="flex min-h-screen flex-col items-center justify-start bg-[#0b0c0d] p-4 pt-20 md:pt-28">
                <GlobalStyles />
                <div className="anim-scale mb-8 w-full max-w-md rounded-2xl border border-[#25292b] bg-[#151719] p-6 shadow-2xl md:p-8">
                    <div className="mb-7 text-center">
                        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-primary-400/28 bg-primary-400/12 text-primary-400">
                            <Download className="h-7 w-7" />
                        </div>
                        <h1 className="heading-section mb-1 break-words">{shareTitle}</h1>
                        <p className="text-sm text-[#9aa3a0]">Shared with {appName}</p>
                    </div>
                    <form
                        onSubmit={(e) => {
                            e.preventDefault();
                            verify();
                        }}
                        className="anim-fade space-y-4 text-center"
                    >
                        <div className="rounded-xl border border-yellow-500/20 bg-yellow-500/10 p-3 text-sm text-yellow-400">
                            This download is protected with a password.
                        </div>
                        <input
                            className="input-field text-center"
                            type="password"
                            placeholder="Enter password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            autoFocus
                        />
                        <button
                            type="submit"
                            className="btn-press w-full rounded-full bg-primary-400 px-6 py-3 font-semibold text-[#04201c] transition hover:brightness-105"
                        >
                            Unlock
                        </button>
                    </form>
                </div>
                <Footer transparent />
            </div>
        );
    }

    const serverView: 'list' | 'gallery' =
        data.effectiveViewMode === 'gallery' || data.view_mode === 'gallery' ? 'gallery' : 'list';
    const viewMode = viewOverride ?? serverView;
    const isGallery = viewMode === 'gallery';
    const downloadAllHref = `${API_URL}/shares/${encodeURIComponent(id!)}/download`;
    const allInShareSelected =
        shareFiles.length > 0 && selectedIds.size >= shareFiles.length;

    const viewSwitcher = hasMedia ? (
        <div
            role="group"
            aria-label="View mode"
            className="flex flex-none gap-0.5 rounded-[14px] border border-[#25292b] bg-[#151719] p-[3px]"
        >
            <button
                type="button"
                onClick={() => setViewOverride('list')}
                aria-pressed={!isGallery}
                aria-label="List view"
                title="List view"
                className={`flex h-[38px] w-11 items-center justify-center rounded-[11px] transition ${
                    !isGallery
                        ? 'bg-primary-400/16 text-primary-400'
                        : 'text-[#9aa3a0] hover:text-white'
                }`}
            >
                <ListIcon className="h-5 w-5" />
            </button>
            <button
                type="button"
                onClick={() => setViewOverride('gallery')}
                aria-pressed={isGallery}
                aria-label="Gallery view"
                title="Gallery view"
                className={`flex h-[38px] w-11 items-center justify-center rounded-[11px] transition ${
                    isGallery
                        ? 'bg-primary-400/16 text-primary-400'
                        : 'text-[#9aa3a0] hover:text-white'
                }`}
            >
                <MosaicIcon className="h-5 w-5" />
            </button>
        </div>
    ) : null;

    const handlePreview = (
        file: GalleryFile,
        displayName: string,
        galleryItems?: {
            file: File | Blob | string;
            name: string;
            type?: string;
            subtitle?: string;
            sizeBytes?: number;
        }[],
        index?: number
    ) => {
        prefetchSilurusForName(displayName || file.original_name || '', 'intent');
        const sizeBytes =
            file.size != null && file.size !== ''
                ? Number(file.size)
                : undefined;
        preview(
            `${API_URL}/shares/${id}/files/${file.id}`,
            displayName,
            file.mime_type || undefined,
            galleryItems
                ? {
                      items: galleryItems,
                      index,
                      subtitle: galleryItems[index ?? 0]?.subtitle,
                      sizeBytes: galleryItems[index ?? 0]?.sizeBytes ?? sizeBytes,
                  }
                : { sizeBytes }
        );
    };

    const searchInputEl = showSearch ? (
        <div className="relative flex items-center">
            <Search
                className="pointer-events-none absolute left-3.5 h-4 w-4 text-[#7f8986]"
                aria-hidden
            />
            <input
                ref={searchInputRef}
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                        if (searchQuery) {
                            e.stopPropagation();
                            setSearchQuery('');
                        } else {
                            e.currentTarget.blur();
                        }
                    }
                }}
                placeholder={summary.hasFolders ? 'Search all folders…' : 'Search files…'}
                aria-label="Search files in share"
                className="h-11 w-full rounded-full border border-[#25292b] bg-[#151719] pl-10 pr-9 text-[14px] text-[#f2f4f3] placeholder:text-[#7f8986] transition focus:border-primary-400/60 focus:outline-none focus:ring-2 focus:ring-primary-400/20 md:w-60 lg:w-72"
            />
            {searchQuery ? (
                <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2.5 flex h-6 w-6 items-center justify-center rounded-full text-[#9aa3a0] transition hover:bg-white/10 hover:text-white"
                >
                    <X className="h-3.5 w-3.5" />
                </button>
            ) : (
                <kbd className="pointer-events-none absolute right-3 hidden rounded border border-[#2d3236] bg-[#1c2023] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#7f8986] md:inline-block">
                    /
                </kbd>
            )}
        </div>
    ) : null;

    // Unified Nexo Share full-canvas experience (both Gallery and File/List views)
    return (
        <div className="flex min-h-screen flex-col bg-[#0b0c0d] text-[#f2f4f3]">
            <GlobalStyles />
            <div className="mx-auto w-full max-w-[1440px] flex-1 px-3 sm:px-6 lg:px-12">
                {/* Adaptive Nexo Share Header */}
                <header className="flex items-start gap-3 pb-2 pt-5 md:items-center md:gap-3.5 md:pb-3 md:pt-7">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] border border-primary-400/28 bg-primary-400/12 text-primary-400 md:h-12 md:w-12 md:rounded-[15px]">
                        <Download className="h-[22px] w-[22px] md:h-6 md:w-6" aria-hidden />
                    </div>

                    <div className="min-w-0 flex-1">
                        <h1 className="line-clamp-2 break-words text-[20px] font-bold leading-tight tracking-[-0.015em] text-[#f2f4f3] md:text-[24px]">
                            {shareTitle}
                        </h1>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] leading-[18px] text-[#9aa3a0] md:text-[14px]">
                            <span>Shared with {appName}</span>
                            {summaryLine && (
                                <span className="hidden md:inline">· {summaryLine}</span>
                            )}
                            {expiryLabel && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-[#25292b] bg-[#151719] px-2 py-0.5 text-[11px] font-medium text-[#b5beb9]">
                                    <Clock className="h-3 w-3 text-primary-400/80" aria-hidden />
                                    {expiryLabel}
                                </span>
                            )}
                        </div>
                    </div>

                    {/* Desktop controls: search + view switcher + primary download CTA */}
                    <div className="flex shrink-0 items-center gap-2.5">
                        {showSearch && <div className="hidden md:block">{searchInputEl}</div>}
                        {viewSwitcher}
                        {shareFiles.length > 0 && (
                            <a
                                href={downloadAllHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="hidden h-[46px] flex-none items-center gap-2.5 rounded-full bg-primary-400 px-[22px] text-[15px] font-semibold text-[#04201c] transition hover:brightness-105 active:scale-[0.98] md:inline-flex"
                            >
                                <Download className="h-5 w-5 stroke-[2.2]" aria-hidden />
                                <span>Download all</span>
                            </a>
                        )}
                    </div>
                </header>

                {/* Mobile summary line */}
                {summaryLine && (
                    <p className="pb-3 pt-0.5 text-[13px] leading-[18px] text-[#9aa3a0] md:hidden">
                        {summaryLine}
                    </p>
                )}

                {/* Mobile search bar */}
                {showSearch && <div className="mb-3.5 md:hidden">{searchInputEl}</div>}

                {/* Share description / note (smartly collapses long notes) */}
                {data.message && <ShareDescriptionBanner message={data.message} />}

                {/* Main Share Content */}
                <main className="pb-28 pt-1 md:pb-24">
                    {isGallery ? (
                        <ShareGallery
                            files={shareFiles}
                            shareId={String(id)}
                            apiUrl={API_URL}
                            currentPath={browserPath}
                            onNavigate={setBrowserPath}
                            onPreview={handlePreview}
                            flatMode={flatMode}
                            onFlatModeChange={setFlatMode}
                            searchQuery={searchQuery}
                            onClearSearch={() => setSearchQuery('')}
                            selectedIds={selectedIds}
                            onSelectedIdsChange={setSelectedIds}
                            mobileSelectMode={mobileSelectMode}
                            isPreviewing={isPreviewing}
                        />
                    ) : (
                        <ShareListView
                            files={shareFiles}
                            shareId={String(id)}
                            apiUrl={API_URL}
                            currentPath={browserPath}
                            onNavigate={setBrowserPath}
                            onPreview={handlePreview}
                            flatMode={flatMode}
                            onFlatModeChange={setFlatMode}
                            searchQuery={searchQuery}
                            onClearSearch={() => setSearchQuery('')}
                            selectedIds={selectedIds}
                            onSelectedIdsChange={setSelectedIds}
                            mobileSelectMode={mobileSelectMode}
                            isPreviewing={isPreviewing}
                        />
                    )}
                </main>
            </div>

            {/* UNIFIED FLOATING SELECTION ACTION BAR (both Gallery & List views) */}
            {selectedIds.size > 0 && (
                <>
                    <div
                        className="pointer-events-none fixed inset-x-0 bottom-0 z-30 h-28 bg-gradient-to-t from-[#0b0c0d] via-[#0b0c0d]/70 to-transparent"
                        aria-hidden
                    />
                    <div className="fixed inset-x-3 bottom-5 z-40 mx-auto flex flex-col items-center gap-1.5">
                        <span className="hidden rounded-full bg-[#0b0c0d]/80 px-2.5 py-0.5 text-[11px] text-[#7f8986] backdrop-blur-xs md:inline-block">
                            Shift+click or drag to select ranges · Hold Shift while dragging to add
                        </span>
                        <div className="flex h-[60px] w-fit max-w-[calc(100vw-24px)] items-center gap-2 rounded-full border border-[#25292b] bg-[#151719]/95 pl-5 pr-2 shadow-[0_16px_40px_rgba(0,0,0,0.6)] backdrop-blur-md">
                            <span className="shrink-0 whitespace-nowrap text-[14px] font-semibold text-[#d5dbd9]">
                                {selectedIds.size} selected
                            </span>
                            {!allInShareSelected && shareFiles.length > 1 && (
                                <button
                                    type="button"
                                    onClick={selectAllInShare}
                                    className="hidden h-10 shrink-0 whitespace-nowrap rounded-full px-3 text-[13px] font-semibold text-[#9aa3a0] transition hover:bg-white/5 hover:text-white sm:inline-flex sm:items-center"
                                >
                                    Select all
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={clearSelection}
                                className="h-10 shrink-0 whitespace-nowrap rounded-full px-3 text-[14px] font-semibold text-[#9aa3a0] transition hover:bg-white/5 hover:text-white"
                            >
                                Clear
                            </button>
                            <button
                                type="button"
                                onClick={handleDownloadSelected}
                                className="inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-primary-400 px-5 text-[14px] font-semibold text-[#04201c] transition hover:brightness-105 active:scale-[0.98]"
                            >
                                <Download className="h-[18px] w-[18px] stroke-[2.2]" aria-hidden />
                                <span>
                                    Download
                                    {selectedBytes > 0 ? ` · ${formatBytes(selectedBytes)}` : ''}
                                </span>
                            </button>
                        </div>
                    </div>
                </>
            )}

            {/* UNIFIED MOBILE BOTTOM ACTION BAR */}
            {selectedIds.size === 0 && (shareFiles.length > 0 || mobileSelectMode) && (
                <div className="fixed inset-x-0 bottom-0 z-30 flex items-center gap-2.5 bg-gradient-to-t from-[#0b0c0d] via-[#0b0c0d]/95 to-transparent px-4 pb-5 pt-8 md:hidden">
                    {mobileSelectMode ? (
                        <>
                            <div className="flex h-[52px] flex-1 items-center justify-between rounded-full border border-[#25292b] bg-[#151719] px-5 text-[14px] font-medium text-[#d5dbd9]">
                                <span>Tap items to select</span>
                                {shareFiles.length > 0 && (
                                    <button
                                        type="button"
                                        onClick={selectAllInShare}
                                        className="text-[13px] font-semibold text-primary-400"
                                    >
                                        Select all
                                    </button>
                                )}
                            </div>
                            <button
                                type="button"
                                onClick={() => setMobileSelectMode(false)}
                                aria-label="Exit selection mode"
                                className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full border border-[#25292b] bg-[#151719] text-[#f2f4f3]"
                            >
                                <X className="h-5 w-5" />
                            </button>
                        </>
                    ) : (
                        <>
                            <a
                                href={downloadAllHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex h-[52px] flex-1 items-center justify-center gap-2.5 rounded-full bg-primary-400 px-5 text-[15px] font-semibold text-[#04201c] shadow-lg transition active:scale-[0.98]"
                            >
                                <Download className="h-5 w-5 stroke-[2.2]" aria-hidden />
                                <span>
                                    Download all
                                    {summary.totalBytes > 0
                                        ? ` · ${formatBytes(summary.totalBytes)}`
                                        : ''}
                                </span>
                            </a>
                            <button
                                type="button"
                                onClick={() => setMobileSelectMode(true)}
                                aria-label="Select items"
                                title="Select items"
                                className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full border border-[#25292b] bg-[#151719] text-[#f2f4f3] transition hover:border-primary-400/50"
                            >
                                <CheckCircle2 className="h-[22px] w-[22px]" />
                            </button>
                        </>
                    )}
                </div>
            )}

            <Footer transparent />
        </div>
    );
}
