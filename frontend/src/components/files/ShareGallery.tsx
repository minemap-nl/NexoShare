import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Folder,
    Film,
    FileText,
    Archive,
    ChevronRight,
    Download,
    Check,
    Layers,
    Play,
    ImageOff,
    ArrowLeft,
    Code2,
    SearchX,
} from 'lucide-react';
import { formatBytes } from '../../lib';
import {
    clampAspectRatio,
    computeGalleryScope,
    computeMobileMosaicSlot,
    extBadgeColors,
    formatDuration,
    packEditorialDesktopBlocks,
    searchShareFiles,
    type FolderCardData,
    type GalleryFile,
    type GalleryTile,
} from '../../lib/galleryLayout';
import { useMultiSelect } from '../../hooks/useMultiSelect';
import { isSilurusOfficeName, prefetchSilurusForName } from '../../lib/preview/prefetchSilurus';
import type { PreviewItem } from '../../types/ui';

export type { GalleryFile };

function officePreviewPrefetchProps(fileName: string) {
    if (!isSilurusOfficeName(fileName)) return {};
    const run = () => prefetchSilurusForName(fileName, 'intent');
    return {
        onPointerEnter: run,
        onTouchStart: run,
    };
}

type FilterTab = 'all' | 'photo' | 'video' | 'file';

export type ShareGalleryProps = {
    files: GalleryFile[];
    shareId: string;
    apiUrl: string;
    currentPath: string;
    onNavigate: (path: string) => void;
    onPreview: (file: GalleryFile, displayName: string, galleryItems?: PreviewItem[], index?: number) => void;
    flatMode: boolean;
    onFlatModeChange: (flat: boolean) => void;
    searchQuery: string;
    onClearSearch: () => void;
    selectedIds: Set<string>;
    onSelectedIdsChange: React.Dispatch<React.SetStateAction<Set<string>>>;
    mobileSelectMode: boolean;
    isPreviewing?: boolean;
};

const PAPER_TEXT_STYLE: React.CSSProperties = {
    backgroundImage: 'repeating-linear-gradient(to bottom, #cfc9bb 0, #cfc9bb 5px, transparent 5px, transparent 12px)',
};

const PAPER_GRID_STYLE: React.CSSProperties = {
    backgroundImage:
        'repeating-linear-gradient(to bottom, transparent 0, transparent 15px, #cfc9bb 15px, #cfc9bb 16px), repeating-linear-gradient(to right, transparent 0, transparent 33px, #cfc9bb 33px, #cfc9bb 34px)',
};

const WAVEFORM_BARS = [10, 22, 16, 32, 12, 26, 36, 18, 24, 14, 28, 10];

function useContainerWidth(ref: React.RefObject<HTMLDivElement | null>): number {
    const [width, setWidth] = useState<number>(() =>
        typeof window !== 'undefined' ? Math.min(1344, Math.max(360, window.innerWidth - 48)) : 1024
    );

    useEffect(() => {
        const el = ref.current;
        if (!el) return;

        const update = () => {
            const next = el.clientWidth;
            if (next > 0) setWidth(next);
        };
        update();

        if (typeof ResizeObserver === 'undefined') {
            window.addEventListener('resize', update);
            return () => window.removeEventListener('resize', update);
        }
        const observer = new ResizeObserver((entries) => {
            for (const entry of entries) {
                const w = Math.round(entry.contentRect.width);
                if (w > 0) setWidth(w);
            }
        });
        observer.observe(el);
        return () => observer.disconnect();
    }, [ref]);

    return width;
}

function FolderThumbPreview({
    imageIds,
    shareId,
    apiUrl,
}: {
    imageIds: string[];
    shareId: string;
    apiUrl: string;
}) {
    const [failed, setFailed] = useState(false);
    const primaryId = imageIds[0];

    if (!primaryId || failed) {
        return (
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px] border border-primary-400/25 bg-primary-400/12 text-primary-400">
                <Folder className="h-5 w-5" />
            </span>
        );
    }

    return (
        <span className="relative h-12 w-12 shrink-0 overflow-hidden rounded-[13px] border border-[#2c3135] bg-[#0e1012]">
            <img
                src={`${apiUrl}/shares/${shareId}/files/${primaryId}/thumbnail`}
                alt=""
                loading="lazy"
                decoding="async"
                draggable={false}
                onError={() => setFailed(true)}
                className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
            />
            <span className="absolute bottom-0.5 right-0.5 flex h-5 w-5 items-center justify-center rounded-md bg-black/75 text-primary-400 backdrop-blur-xs">
                <Folder className="h-3 w-3" />
            </span>
        </span>
    );
}

function ImageTileMedia({
    tile,
    shareId,
    apiUrl,
    highRes = false,
    onMeasureRatio,
}: {
    tile: GalleryTile;
    shareId: string;
    apiUrl: string;
    highRes?: boolean;
    onMeasureRatio: (id: string, ratio: number) => void;
}) {
    const [stage, setStage] = useState<0 | 1 | 2>(0);
    const [loaded, setLoaded] = useState(false);

    const thumbQuery = highRes ? '?size=lg' : '';
    const src =
        stage === 0
            ? `${apiUrl}/shares/${shareId}/files/${tile.id}/thumbnail${thumbQuery}`
            : `${apiUrl}/shares/${shareId}/files/${tile.id}?inline=1`;

    if (stage === 2) {
        return (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#191c1f] to-[#0e1012] p-3 text-center">
                <ImageOff className="h-7 w-7 text-neutral-500" />
                <span className="max-w-full truncate text-[11px] font-medium text-neutral-400">{tile.name}</span>
            </div>
        );
    }

    return (
        <>
            {!loaded && (
                <div className="absolute inset-0 animate-pulse bg-[#181b1e]" aria-hidden />
            )}
            <img
                src={src}
                alt={tile.name}
                loading="lazy"
                decoding="async"
                draggable={false}
                onLoad={(e) => {
                    setLoaded(true);
                    const img = e.currentTarget;
                    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                        onMeasureRatio(tile.id, img.naturalWidth / img.naturalHeight);
                    }
                }}
                onError={() => {
                    setLoaded(false);
                    setStage((prev) => (prev === 0 ? 1 : 2));
                }}
                className={`absolute inset-0 h-full w-full select-none object-cover transition duration-300 group-hover:scale-[1.03] ${
                    loaded ? 'opacity-100' : 'opacity-0'
                }`}
            />
        </>
    );
}

function VideoTileMedia({
    tile,
    shareId,
    apiUrl,
    onMeasureRatio,
}: {
    tile: GalleryTile;
    shareId: string;
    apiUrl: string;
    onMeasureRatio: (id: string, ratio: number) => void;
}) {
    const holderRef = useRef<HTMLDivElement>(null);
    const [inView, setInView] = useState(false);
    const [ready, setReady] = useState(false);
    const [failed, setFailed] = useState(false);
    const [duration, setDuration] = useState<string>('');

    useEffect(() => {
        if (!tile.streamableVideo) return;
        const el = holderRef.current;
        if (!el || typeof IntersectionObserver === 'undefined') {
            setInView(true);
            return;
        }
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((e) => e.isIntersecting)) {
                    setInView(true);
                    observer.disconnect();
                }
            },
            { rootMargin: '200px' }
        );
        observer.observe(el);
        return () => observer.disconnect();
    }, [tile.streamableVideo]);

    const videoUrl = `${apiUrl}/shares/${shareId}/files/${tile.id}?inline=1#t=0.5`;

    return (
        <div
            ref={holderRef}
            className="absolute inset-0 bg-[radial-gradient(120%_90%_at_30%_20%,rgba(45,212,191,0.16),transparent_60%),linear-gradient(155deg,#191d20,#0b0d0e)]"
        >
            {tile.streamableVideo && inView && !failed && (
                <video
                    src={videoUrl}
                    muted
                    playsInline
                    preload="metadata"
                    onLoadedMetadata={(e) => {
                        const v = e.currentTarget;
                        if (v.videoWidth > 0 && v.videoHeight > 0) {
                            onMeasureRatio(tile.id, v.videoWidth / v.videoHeight);
                        }
                        if (Number.isFinite(v.duration) && v.duration > 0) {
                            setDuration(formatDuration(v.duration));
                        }
                    }}
                    onLoadedData={() => setReady(true)}
                    onError={() => setFailed(true)}
                    className={`absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-[1.03] ${
                        ready ? 'opacity-100' : 'opacity-0'
                    }`}
                />
            )}

            {!ready && (
                <div className="absolute inset-0 flex items-center justify-center">
                    <span className="flex h-12 w-12 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white/90 backdrop-blur-xs transition group-hover:scale-105 group-hover:border-primary-400/50">
                        <Film className="h-5 w-5" />
                    </span>
                </div>
            )}

            <span className="pointer-events-none absolute bottom-2.5 left-2.5 inline-flex h-7 items-center gap-1.5 rounded-full bg-[rgba(8,10,10,0.72)] px-2.5 pl-2 text-[12px] font-semibold text-white backdrop-blur-xs">
                <Play className="h-3 w-3 fill-current" aria-hidden />
                {duration || 'Video'}
            </span>
        </div>
    );
}

function FolderSubtitle(folder: FolderCardData): string {
    const parts: string[] = [];
    if (folder.photoCount > 0) parts.push(folder.photoCount === 1 ? '1 photo' : `${folder.photoCount} photos`);
    if (folder.videoCount > 0) parts.push(folder.videoCount === 1 ? '1 video' : `${folder.videoCount} videos`);
    if (folder.otherCount > 0) parts.push(folder.otherCount === 1 ? '1 file' : `${folder.otherCount} files`);
    if (parts.length === 0) parts.push(folder.fileCount === 1 ? '1 file' : `${folder.fileCount} files`);
    if (folder.totalSize > 0) parts.push(formatBytes(folder.totalSize));
    return parts.join(' · ');
}

/**
 * Claude-designed editorial mosaic gallery for public shares.
 * Order at each folder path: Folders → Media (Editorial Bento + varied justified rows on desktop / playful 2-col mosaic on mobile) → Non-media files.
 * Supports cross-folder "All media" mode, instant cross-folder search, Shift+click range select, and desktop rubber-band marquee drag-select.
 */
export function ShareGallery({
    files,
    shareId,
    apiUrl,
    currentPath,
    onNavigate,
    onPreview,
    flatMode,
    onFlatModeChange,
    searchQuery,
    onClearSearch,
    selectedIds,
    onSelectedIdsChange,
    mobileSelectMode,
    isPreviewing = false,
}: ShareGalleryProps) {
    const containerRef = useRef<HTMLDivElement>(null);
    const containerWidth = useContainerWidth(containerRef);
    const isDesktop = containerWidth >= 680;

    const [filter, setFilter] = useState<FilterTab>('all');
    const [measuredRatios, setMeasuredRatios] = useState<Record<string, number>>({});

    const isSearching = searchQuery.trim().length > 0;

    useEffect(() => {
        setFilter('all');
    }, [currentPath, flatMode, isSearching]);

    const scope = useMemo(
        () => computeGalleryScope(files, currentPath, flatMode),
        [files, currentPath, flatMode]
    );

    const searchResults = useMemo(
        () => (isSearching ? searchShareFiles(files, searchQuery) : null),
        [files, isSearching, searchQuery]
    );

    const handleMeasureRatio = useCallback((id: string, ratio: number) => {
        if (!Number.isFinite(ratio) || ratio <= 0) return;
        setMeasuredRatios((prev) => {
            const existing = prev[id];
            if (existing && Math.abs(existing - ratio) < 0.04) return prev;
            return { ...prev, [id]: ratio };
        });
    }, []);

    const getTileRatio = useCallback(
        (tile: GalleryTile): number => {
            if (tile.aspectRatio) return clampAspectRatio(tile.aspectRatio);
            const measured = measuredRatios[tile.id];
            if (measured) return clampAspectRatio(measured);
            return tile.media === 'video' ? 16 / 9 : 4 / 3;
        },
        [measuredRatios]
    );

    const activeFoldersPool = isSearching ? searchResults!.folders : scope.folders;
    const activeMediaPool = isSearching ? searchResults!.media : scope.media;
    const activeOthersPool = isSearching ? searchResults!.others : scope.others;

    const currentPhotoCount = useMemo(
        () => activeMediaPool.filter((t) => t.media === 'image').length,
        [activeMediaPool]
    );
    const currentVideoCount = useMemo(
        () => activeMediaPool.filter((t) => t.media === 'video').length,
        [activeMediaPool]
    );
    const currentOtherCount = activeOthersPool.length;

    const visibleFolders = !flatMode && filter === 'all' ? activeFoldersPool : [];
    const visibleMedia = useMemo(() => {
        if (filter === 'file') return [];
        if (filter === 'photo') return activeMediaPool.filter((t) => t.media === 'image');
        if (filter === 'video') return activeMediaPool.filter((t) => t.media === 'video');
        return activeMediaPool;
    }, [activeMediaPool, filter]);
    const visibleOthers = useMemo(() => {
        if (filter === 'photo' || filter === 'video') return [];
        return activeOthersPool;
    }, [activeOthersPool, filter]);

    const orderedFileIds = useMemo(
        () => [...visibleMedia.map((t) => t.id), ...visibleOthers.map((t) => t.id)],
        [visibleMedia, visibleOthers]
    );

    const { marqueeRect, toggleItem, consumeRecentDrag } = useMultiSelect({
        orderedIds: orderedFileIds,
        selectedIds,
        onSelectedIdsChange,
        containerRef,
        disabled: isPreviewing,
    });

    const showFolderContext = flatMode || isSearching;

    const mediaPreviewItems = useMemo<PreviewItem[]>(
        () =>
            visibleMedia.map((tile) => ({
                file: `${apiUrl}/shares/${shareId}/files/${tile.id}`,
                name: tile.name,
                type: tile.file.mime_type || undefined,
                sizeBytes: tile.size > 0 ? tile.size : undefined,
                subtitle: [
                    showFolderContext && tile.folderPath ? tile.folderPath : '',
                    tile.size > 0 ? formatBytes(tile.size) : '',
                ]
                    .filter(Boolean)
                    .join(' · ') || undefined,
            })),
        [visibleMedia, apiUrl, shareId, showFolderContext]
    );

    const otherPreviewItems = useMemo<PreviewItem[]>(
        () =>
            visibleOthers.map((tile) => ({
                file: `${apiUrl}/shares/${shareId}/files/${tile.id}`,
                name: tile.name,
                type: tile.file.mime_type || undefined,
                sizeBytes: tile.size > 0 ? tile.size : undefined,
                subtitle: [
                    showFolderContext && tile.folderPath ? tile.folderPath : '',
                    tile.size > 0 ? formatBytes(tile.size) : '',
                ]
                    .filter(Boolean)
                    .join(' · ') || undefined,
            })),
        [visibleOthers, apiUrl, shareId, showFolderContext]
    );

    const editorialBlocks = useMemo(() => {
        if (!isDesktop || visibleMedia.length === 0) return [];
        return packEditorialDesktopBlocks(
            visibleMedia.map((tile) => ({ item: tile, ratio: getTileRatio(tile) })),
            containerWidth,
            { gap: 8 }
        );
    }, [isDesktop, visibleMedia, containerWidth, getTileRatio]);

    const handleTileActivate = (
        e: React.MouseEvent,
        tile: GalleryTile,
        list: PreviewItem[],
        index: number
    ) => {
        if (consumeRecentDrag()) return;
        if (e.shiftKey || e.ctrlKey || e.metaKey) {
            e.preventDefault();
            toggleItem(tile.id, e.shiftKey);
            return;
        }
        if (mobileSelectMode || (!isDesktop && selectedIds.size > 0)) {
            toggleItem(tile.id, false);
            return;
        }
        onPreview(tile.file, tile.name, list, index);
    };

    const categoryCountInView =
        (currentPhotoCount > 0 ? 1 : 0) +
        (currentVideoCount > 0 ? 1 : 0) +
        (currentOtherCount > 0 ? 1 : 0);
    const showCategoryChips = categoryCountInView >= 2;
    const showFlatToggle = !isSearching && scope.summary.hasFolders;
    const showChipBar = showCategoryChips || showFlatToggle;

    const currentTotalCount = currentPhotoCount + currentVideoCount + currentOtherCount;
    const empty =
        visibleFolders.length === 0 && visibleMedia.length === 0 && visibleOthers.length === 0;

    const chipBase =
        'flex-none inline-flex h-10 sm:h-11 items-center gap-2 rounded-full px-4 text-[13px] sm:text-[14px] font-semibold transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400/60';
    const chipActive = 'bg-primary-400 text-[#04201c] border border-primary-400';
    const chipInactive =
        'bg-[#151719] text-[#d5dbd9] border border-[#25292b] hover:border-[#373d41] hover:text-white';

    const renderMediaTile = (
        tile: GalleryTile,
        index: number,
        style: React.CSSProperties,
        extraClassName = '',
        highRes = false
    ) => {
        const isSelected = selectedIds.has(tile.id);
        const showCheckAlways = isSelected || mobileSelectMode || selectedIds.size > 0;
        const singleDownloadUrl = `${apiUrl}/shares/${encodeURIComponent(shareId)}/files/${encodeURIComponent(tile.id)}`;

        return (
            <div
                key={tile.id}
                data-select-id={tile.id}
                style={style}
                className={`group relative overflow-hidden rounded-[16px] sm:rounded-[18px] bg-[#151719] select-none ${extraClassName}`}
            >
                <button
                    type="button"
                    onClick={(e) => handleTileActivate(e, tile, mediaPreviewItems, index)}
                    title={tile.name}
                    aria-label={`Open ${tile.name}`}
                    className="block h-full w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-400"
                >
                    {tile.media === 'image' ? (
                        <ImageTileMedia
                            tile={tile}
                            shareId={shareId}
                            apiUrl={apiUrl}
                            highRes={highRes}
                            onMeasureRatio={handleMeasureRatio}
                        />
                    ) : (
                        <VideoTileMedia
                            tile={tile}
                            shareId={shareId}
                            apiUrl={apiUrl}
                            onMeasureRatio={handleMeasureRatio}
                        />
                    )}

                    <span
                        className={`pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-[rgba(4,6,6,0.62)] to-transparent transition-opacity duration-200 ${
                            showCheckAlways ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
                        }`}
                    />

                    <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-[rgba(4,6,6,0.84)] via-[rgba(4,6,6,0.42)] to-transparent px-3.5 pb-3 pt-10 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">
                        <span className="block truncate text-[13px] font-semibold leading-[18px] text-white">
                            {tile.name}
                            {tile.size > 0 && (
                                <span className="font-normal text-white/80"> · {formatBytes(tile.size)}</span>
                            )}
                        </span>
                        {showFolderContext && tile.folderPath && (
                            <span className="mt-0.5 block truncate text-[11px] font-medium text-primary-300/90">
                                {tile.folderPath}
                            </span>
                        )}
                    </span>

                    {isSelected && (
                        <span
                            className="pointer-events-none absolute inset-0 rounded-[16px] bg-primary-400/12 shadow-[inset_0_0_0_3px_#2dd4bf] sm:rounded-[18px]"
                            aria-hidden
                        />
                    )}
                </button>

                {/* Top-left selection toggle (supports Shift+click range select) */}
                <button
                    type="button"
                    data-no-marquee
                    onClick={(e) => {
                        e.stopPropagation();
                        toggleItem(tile.id, e.shiftKey);
                    }}
                    aria-label={isSelected ? `Deselect ${tile.name}` : `Select ${tile.name}`}
                    aria-pressed={isSelected}
                    className={`absolute left-2.5 top-2.5 z-10 flex h-7 w-7 items-center justify-center rounded-full transition-all duration-150 ${
                        isSelected
                            ? 'bg-primary-400 text-[#04201c] opacity-100 shadow-md'
                            : showCheckAlways
                                ? 'border-2 border-white/90 bg-black/35 text-transparent opacity-100 hover:border-primary-300'
                                : 'border-2 border-white/90 bg-black/30 text-transparent opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:border-primary-300'
                    }`}
                >
                    <Check className="h-4 w-4 stroke-[3]" aria-hidden />
                </button>

                {/* Top-right single-file quick download button (desktop hover) */}
                <a
                    href={singleDownloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-no-marquee
                    onClick={(e) => e.stopPropagation()}
                    title="Download"
                    aria-label={`Download ${tile.name}`}
                    className="absolute right-2.5 top-2.5 z-10 hidden h-8 w-8 items-center justify-center rounded-full bg-[rgba(8,10,10,0.64)] text-white/90 opacity-0 backdrop-blur-xs transition hover:bg-primary-400 hover:text-[#04201c] group-hover:opacity-100 focus-visible:opacity-100 md:inline-flex"
                >
                    <Download className="h-3.5 w-3.5" aria-hidden />
                </a>
            </div>
        );
    };

    const renderNonMediaCard = (tile: GalleryTile, index: number) => {
        const isSelected = selectedIds.has(tile.id);
        const showCheckAlways = isSelected || mobileSelectMode || selectedIds.size > 0;
        const badge = extBadgeColors(tile.ext);
        const singleDownloadUrl = `${apiUrl}/shares/${encodeURIComponent(shareId)}/files/${encodeURIComponent(tile.id)}`;
        const isPaperCard = tile.nonMediaKind === 'doc' || tile.nonMediaKind === 'sheet';
        const isAudio = tile.nonMediaKind === 'audio';
        const isArchive = tile.nonMediaKind === 'archive';
        const isHtml = tile.ext === 'HTML' || tile.ext === 'HTM';

        return (
            <div
                key={tile.id}
                data-select-id={tile.id}
                className={`group relative overflow-hidden rounded-[18px] border bg-[#151719] select-none transition ${
                    isSelected
                        ? 'border-primary-400 shadow-[inset_0_0_0_2px_#2dd4bf]'
                        : 'border-[#25292b] hover:border-[#3b4247]'
                } ${isPaperCard ? 'h-[216px]' : 'h-[136px]'}`}
            >
                <button
                    type="button"
                    {...officePreviewPrefetchProps(tile.name)}
                    onClick={(e) => handleTileActivate(e, tile, otherPreviewItems, index)}
                    title={tile.name}
                    aria-label={`Open ${tile.name}`}
                    className="relative block h-full w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-400"
                >
                    {isPaperCard && (
                        <>
                            <span
                                className="absolute inset-x-3 bottom-[60px] top-3 block overflow-hidden rounded-[6px] bg-[#f4f1ea] shadow-[0_6px_14px_rgba(0,0,0,0.45)] transition-transform duration-300 group-hover:scale-[1.015]"
                                aria-hidden
                            >
                                <span
                                    className={`absolute left-3 top-3 h-2 w-[46%] rounded-[2px] ${
                                        isHtml ? 'bg-[#0d9488]' : 'bg-[#33332f]'
                                    }`}
                                />
                                <span
                                    style={tile.nonMediaKind === 'sheet' ? PAPER_GRID_STYLE : PAPER_TEXT_STYLE}
                                    className="absolute bottom-3 left-3 right-3 top-8 block"
                                />
                            </span>
                            <span className="absolute bottom-2.5 left-3 right-10 flex h-[40px] items-center gap-2">
                                <span
                                    className="flex h-[22px] shrink-0 items-center rounded-[7px] px-[7px] text-[10px] font-bold tracking-[0.05em]"
                                    style={{ background: badge.bg, color: badge.fg }}
                                >
                                    {tile.ext.slice(0, 5)}
                                </span>
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-[13px] font-semibold leading-[17px] text-[#f2f4f3]">
                                        {tile.name}
                                    </span>
                                    <span className="block truncate text-[12px] leading-[16px] text-[#9aa3a0]">
                                        {showFolderContext && tile.folderPath
                                            ? `${tile.folderPath} · ${tile.size > 0 ? formatBytes(tile.size) : '—'}`
                                            : tile.size > 0
                                                ? formatBytes(tile.size)
                                                : '—'}
                                    </span>
                                </span>
                            </span>
                        </>
                    )}

                    {isAudio && (
                        <>
                            <span
                                className="absolute left-3.5 top-3.5 flex h-10 w-10 items-center justify-center rounded-[12px]"
                                style={{ background: badge.bg, color: badge.fg }}
                                aria-hidden
                            >
                                <Play className="h-4 w-4 fill-current" />
                            </span>
                            <span
                                className="absolute left-16 right-3.5 top-3.5 flex h-10 items-center gap-1 overflow-hidden"
                                aria-hidden
                            >
                                {WAVEFORM_BARS.map((h, i) => (
                                    <span
                                        key={i}
                                        style={{ height: `${h}px` }}
                                        className="w-[3px] shrink-0 rounded-[2px] bg-[#d8b4fe]/85 transition-transform duration-300 group-hover:scale-y-110"
                                    />
                                ))}
                            </span>
                            <span className="absolute bottom-3 left-3.5 right-11 block">
                                <span className="block truncate text-[13px] font-semibold leading-[17px] text-[#f2f4f3]">
                                    {tile.name}
                                </span>
                                <span className="block truncate text-[12px] leading-[16px] text-[#9aa3a0]">
                                    {showFolderContext && tile.folderPath
                                        ? `${tile.folderPath} · ${tile.size > 0 ? formatBytes(tile.size) : '—'}`
                                        : tile.size > 0
                                            ? formatBytes(tile.size)
                                            : '—'}
                                </span>
                            </span>
                        </>
                    )}

                    {!isPaperCard && !isAudio && (
                        <>
                            <span
                                className="absolute left-3.5 top-3.5 flex h-10 w-10 items-center justify-center rounded-[12px]"
                                style={{ background: badge.bg, color: badge.fg }}
                                aria-hidden
                            >
                                {isArchive ? (
                                    <Archive className="h-5 w-5" />
                                ) : isHtml ? (
                                    <Code2 className="h-5 w-5" />
                                ) : (
                                    <FileText className="h-5 w-5" />
                                )}
                            </span>
                            <span
                                className="absolute right-3.5 top-3.5 flex h-[22px] items-center rounded-[7px] px-[7px] text-[10px] font-bold tracking-[0.05em]"
                                style={{ background: badge.bg, color: badge.fg }}
                            >
                                {tile.ext.slice(0, 5)}
                            </span>
                            <span className="absolute bottom-3 left-3.5 right-11 block">
                                <span className="block truncate text-[13px] font-semibold leading-[17px] text-[#f2f4f3]">
                                    {tile.name}
                                </span>
                                <span className="block truncate text-[12px] leading-[16px] text-[#9aa3a0]">
                                    {showFolderContext && tile.folderPath
                                        ? `${tile.folderPath} · ${tile.size > 0 ? formatBytes(tile.size) : '—'}`
                                        : tile.size > 0
                                            ? formatBytes(tile.size)
                                            : '—'}
                                </span>
                            </span>
                        </>
                    )}
                </button>

                {/* Selection toggle (bottom-right, supports Shift+click range select) */}
                <button
                    type="button"
                    data-no-marquee
                    onClick={(e) => {
                        e.stopPropagation();
                        toggleItem(tile.id, e.shiftKey);
                    }}
                    aria-label={isSelected ? `Deselect ${tile.name}` : `Select ${tile.name}`}
                    aria-pressed={isSelected}
                    className={`absolute bottom-3 right-3 z-10 flex h-6 w-6 items-center justify-center rounded-full transition-all duration-150 ${
                        isSelected
                            ? 'bg-primary-400 text-[#04201c] opacity-100 shadow-md'
                            : showCheckAlways
                                ? 'border-2 border-neutral-400/90 bg-[#151719]/90 text-transparent opacity-100 hover:border-primary-300'
                                : 'border-2 border-neutral-400/80 bg-[#151719]/90 text-transparent opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:border-primary-300'
                    }`}
                >
                    <Check className="h-3.5 w-3.5 stroke-[3]" aria-hidden />
                </button>

                <a
                    href={singleDownloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-no-marquee
                    onClick={(e) => e.stopPropagation()}
                    title="Download"
                    aria-label={`Download ${tile.name}`}
                    className="absolute right-2.5 top-2.5 z-10 hidden h-7 w-7 items-center justify-center rounded-full bg-[#0b0c0d]/85 text-neutral-300 opacity-0 transition hover:bg-primary-400 hover:text-[#04201c] group-hover:opacity-100 focus-visible:opacity-100 md:inline-flex"
                >
                    <Download className="h-3.5 w-3.5" aria-hidden />
                </a>
            </div>
        );
    };

    return (
        <div ref={containerRef} className="space-y-5">
            {/* Breadcrumb navigation when inside a folder */}
            {!isSearching && !flatMode && scope.crumbs.length > 0 && (
                <nav
                    aria-label="Gallery path"
                    data-no-marquee
                    className="flex flex-wrap items-center gap-1 rounded-xl border border-[#25292b] bg-[#151719]/80 px-3 py-2 text-sm text-[#9aa3a0]"
                >
                    <button
                        type="button"
                        onClick={() => onNavigate('')}
                        className="rounded-lg px-2 py-0.5 font-medium text-[#9aa3a0] transition hover:bg-white/5 hover:text-white"
                    >
                        All files
                    </button>
                    {scope.crumbs.map((c, idx) => {
                        const isLast = idx === scope.crumbs.length - 1;
                        return (
                            <span key={c.path} className="inline-flex items-center gap-1">
                                <ChevronRight className="h-3.5 w-3.5 text-neutral-600" aria-hidden />
                                <button
                                    type="button"
                                    onClick={() => onNavigate(c.path)}
                                    disabled={isLast}
                                    aria-current={isLast ? 'page' : undefined}
                                    className={`max-w-[12rem] truncate rounded-lg px-2 py-0.5 transition ${
                                        isLast
                                            ? 'font-semibold text-white'
                                            : 'text-[#9aa3a0] hover:bg-white/5 hover:text-white'
                                    }`}
                                >
                                    {c.name}
                                </button>
                            </span>
                        );
                    })}
                </nav>
            )}

            {/* Search results summary bar */}
            {isSearching && (
                <div
                    data-no-marquee
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#25292b] bg-[#151719]/75 px-3.5 py-2 text-xs text-[#9aa3a0]"
                >
                    <span>
                        <strong className="font-semibold text-[#f2f4f3]">
                            {searchResults!.allFiles.length + searchResults!.folders.length}
                        </strong>{' '}
                        {searchResults!.allFiles.length + searchResults!.folders.length === 1
                            ? 'result'
                            : 'results'}{' '}
                        across all folders for &ldquo;{searchResults!.query}&rdquo;
                    </span>
                    <button
                        type="button"
                        onClick={onClearSearch}
                        className="font-semibold text-primary-400 transition hover:text-primary-300"
                    >
                        Clear search
                    </button>
                </div>
            )}

            {/* Filter & scope chip bar */}
            {showChipBar && (
                <div
                    role="toolbar"
                    aria-label="Filter gallery"
                    data-no-marquee
                    className="flex items-center gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                >
                    {flatMode && !isSearching ? (
                        <>
                            <button
                                type="button"
                                onClick={() => onFlatModeChange(false)}
                                className={`${chipBase} ${chipInactive}`}
                                title="Return to folder view"
                            >
                                <ArrowLeft className="h-4 w-4" aria-hidden />
                                <span>Folders</span>
                            </button>
                            <span className="h-5 w-px shrink-0 bg-[#25292b]" aria-hidden />
                            <button
                                type="button"
                                onClick={() => setFilter('all')}
                                aria-pressed={filter === 'all'}
                                className={`${chipBase} ${filter === 'all' ? chipActive : chipInactive}`}
                            >
                                <Layers className="h-4 w-4" aria-hidden />
                                <span>Show all</span>
                                <span className="font-medium opacity-70">{scope.summary.totalFiles}</span>
                            </button>
                            {showCategoryChips && (
                                <>
                                    {currentPhotoCount > 0 && (
                                        <button
                                            type="button"
                                            onClick={() => setFilter('photo')}
                                            aria-pressed={filter === 'photo'}
                                            className={`${chipBase} ${filter === 'photo' ? chipActive : chipInactive}`}
                                        >
                                            <span>Photos</span>
                                            <span className="font-medium opacity-70">{currentPhotoCount}</span>
                                        </button>
                                    )}
                                    {currentVideoCount > 0 && (
                                        <button
                                            type="button"
                                            onClick={() => setFilter('video')}
                                            aria-pressed={filter === 'video'}
                                            className={`${chipBase} ${filter === 'video' ? chipActive : chipInactive}`}
                                        >
                                            <span>Videos</span>
                                            <span className="font-medium opacity-70">{currentVideoCount}</span>
                                        </button>
                                    )}
                                    {currentOtherCount > 0 && (
                                        <button
                                            type="button"
                                            onClick={() => setFilter('file')}
                                            aria-pressed={filter === 'file'}
                                            className={`${chipBase} ${filter === 'file' ? chipActive : chipInactive}`}
                                        >
                                            <span>Files</span>
                                            <span className="font-medium opacity-70">{currentOtherCount}</span>
                                        </button>
                                    )}
                                </>
                            )}
                        </>
                    ) : (
                        <>
                            {showCategoryChips && (
                                <button
                                    type="button"
                                    onClick={() => setFilter('all')}
                                    aria-pressed={filter === 'all'}
                                    className={`${chipBase} ${filter === 'all' ? chipActive : chipInactive}`}
                                >
                                    <span>All</span>
                                    <span className="font-medium opacity-70">{currentTotalCount}</span>
                                </button>
                            )}

                            {showFlatToggle && (
                                <button
                                    type="button"
                                    onClick={() => onFlatModeChange(true)}
                                    aria-pressed={false}
                                    className={`${chipBase} ${chipInactive}`}
                                    title="Show all files across all folders without folders"
                                >
                                    <Layers className="h-4 w-4 text-primary-400" aria-hidden />
                                    <span>Show all</span>
                                    <span className="font-medium opacity-70">{scope.summary.totalFiles}</span>
                                </button>
                            )}

                            {showCategoryChips && (
                                <>
                                    {showFlatToggle && (
                                        <span className="h-5 w-px shrink-0 bg-[#25292b]" aria-hidden />
                                    )}
                                    {currentPhotoCount > 0 && (
                                        <button
                                            type="button"
                                            onClick={() => setFilter('photo')}
                                            aria-pressed={filter === 'photo'}
                                            className={`${chipBase} ${filter === 'photo' ? chipActive : chipInactive}`}
                                        >
                                            <span>Photos</span>
                                            <span className="font-medium opacity-70">{currentPhotoCount}</span>
                                        </button>
                                    )}
                                    {currentVideoCount > 0 && (
                                        <button
                                            type="button"
                                            onClick={() => setFilter('video')}
                                            aria-pressed={filter === 'video'}
                                            className={`${chipBase} ${filter === 'video' ? chipActive : chipInactive}`}
                                        >
                                            <span>Videos</span>
                                            <span className="font-medium opacity-70">{currentVideoCount}</span>
                                        </button>
                                    )}
                                    {currentOtherCount > 0 && (
                                        <button
                                            type="button"
                                            onClick={() => setFilter('file')}
                                            aria-pressed={filter === 'file'}
                                            className={`${chipBase} ${filter === 'file' ? chipActive : chipInactive}`}
                                        >
                                            <span>Files</span>
                                            <span className="font-medium opacity-70">{currentOtherCount}</span>
                                        </button>
                                    )}
                                </>
                            )}
                        </>
                    )}
                </div>
            )}

            {/* Empty state */}
            {empty ? (
                <div className="flex flex-col items-center justify-center rounded-[20px] border border-[#25292b] bg-[#151719]/60 px-6 py-12 text-center">
                    {isSearching && <SearchX className="mb-3 h-9 w-9 text-neutral-600" aria-hidden />}
                    <p className="text-sm text-[#9aa3a0]">
                        {isSearching
                            ? `No files or folders match "${searchResults!.query}".`
                            : !scope.pathExists
                                ? 'This folder could not be found.'
                                : filter !== 'all'
                                    ? 'No items match this filter in the current folder.'
                                    : 'This folder is empty.'}
                    </p>
                    {(isSearching || currentPath || filter !== 'all' || flatMode) && (
                        <button
                            type="button"
                            onClick={() => {
                                if (isSearching) onClearSearch();
                                else if (filter !== 'all') setFilter('all');
                                else if (flatMode) onFlatModeChange(false);
                                else onNavigate('');
                            }}
                            className="mt-4 inline-flex items-center gap-2 rounded-full border border-[#25292b] bg-[#1b1e21] px-4 py-2 text-xs font-semibold text-white transition hover:border-primary-400/50"
                        >
                            {isSearching
                                ? 'Clear search'
                                : filter !== 'all'
                                    ? 'Show all items'
                                    : 'Back to all files'}
                        </button>
                    )}
                </div>
            ) : (
                <div className="space-y-7">
                    {/* SECTION 1: FOLDERS ON TOP */}
                    {visibleFolders.length > 0 && (
                        <section aria-label="Folders" className="space-y-3">
                            {(visibleMedia.length > 0 || visibleOthers.length > 0) && (
                                <div className="flex items-baseline gap-2.5">
                                    <h2 className="text-[15px] font-bold tracking-tight text-[#f2f4f3]">
                                        Folders
                                    </h2>
                                    <span className="text-[13px] text-[#9aa3a0]">{visibleFolders.length}</span>
                                </div>
                            )}
                            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                                {visibleFolders.map((folder) => (
                                    <button
                                        key={`folder:${folder.path}`}
                                        type="button"
                                        data-no-marquee
                                        onClick={() => {
                                            if (isSearching) onClearSearch();
                                            onNavigate(folder.path);
                                        }}
                                        className="group flex items-center gap-3.5 rounded-[18px] border border-[#25292b] bg-[#151719] p-3 text-left transition hover:border-primary-400/45 hover:bg-[#191c1f] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400/50"
                                    >
                                        <FolderThumbPreview
                                            imageIds={folder.previewImageIds}
                                            shareId={shareId}
                                            apiUrl={apiUrl}
                                        />
                                        <span className="min-w-0 flex-1">
                                            <span className="block truncate text-[14px] font-semibold text-[#f2f4f3] group-hover:text-white">
                                                {folder.name}
                                            </span>
                                            <span className="mt-0.5 block truncate text-[12px] text-[#9aa3a0]">
                                                {isSearching && folder.path !== folder.name
                                                    ? `${folder.path} · ${FolderSubtitle(folder)}`
                                                    : FolderSubtitle(folder)}
                                            </span>
                                        </span>
                                        <ChevronRight
                                            className="h-4 w-4 shrink-0 text-neutral-600 transition group-hover:translate-x-0.5 group-hover:text-primary-400"
                                            aria-hidden
                                        />
                                    </button>
                                ))}
                            </div>
                        </section>
                    )}

                    {/* SECTION 2: MEDIA IN EDITORIAL HYBRID MOSAIC / MOBILE MOSAIC */}
                    {visibleMedia.length > 0 && (
                        <section aria-label="Media" className="space-y-3">
                            {(visibleFolders.length > 0 || visibleOthers.length > 0 || flatMode || isSearching) && (
                                <div className="flex items-baseline justify-between gap-3">
                                    <div className="flex items-baseline gap-2.5">
                                        <h2 className="text-[15px] font-bold tracking-tight text-[#f2f4f3]">
                                            Media
                                        </h2>
                                        <span className="text-[13px] text-[#9aa3a0]">
                                            {visibleMedia.length}
                                            {flatMode && !isSearching ? ' across all folders' : ''}
                                        </span>
                                    </div>
                                </div>
                            )}

                            {isDesktop ? (
                                /* Desktop: Playful Editorial Hybrid Mosaic (Featured Bento Clusters + Varied Justified Rows) */
                                <div className="space-y-2">
                                    {(() => {
                                        let runningIdx = 0;
                                        return editorialBlocks.map((block, blockIdx) => {
                                            if (block.kind === 'feature') {
                                                const heroIdx = runningIdx++;
                                                const topIndices = block.topRow.map(() => runningIdx++);
                                                const bottomIndices = block.bottomRow.map(() => runningIdx++);

                                                const stackWidth = Math.max(0, (containerWidth - 8) * block.stackFlex);
                                                const stackRowHeight = block.bottomRow.length > 0 ? (block.height - 8) / 2 : block.height;
                                                const topRatioSum = block.topRow.reduce((s, e) => s + e.ratio, 0) || 1;
                                                const bottomRatioSum = block.bottomRow.reduce((s, e) => s + e.ratio, 0) || 1;

                                                // Hero bento tile always receives crisp high-res (1440px) thumbnail.
                                                const heroNode = renderMediaTile(
                                                    block.hero.item,
                                                    heroIdx,
                                                    { flex: `${block.heroFlex} 1 0%`, minWidth: 0, height: '100%' },
                                                    '',
                                                    true
                                                );

                                                const stackNode = (
                                                    <div
                                                        className="flex min-w-0 flex-col gap-2"
                                                        style={{ flex: `${block.stackFlex} 1 0%`, height: '100%' }}
                                                    >
                                                        <div className="flex min-h-0 flex-1 gap-2">
                                                            {block.topRow.map((entry, ti) => {
                                                                const estW =
                                                                    (stackWidth - 8 * (block.topRow.length - 1)) *
                                                                    (entry.ratio / topRatioSum);
                                                                const isLarge = estW >= 310 || stackRowHeight >= 220;
                                                                return renderMediaTile(
                                                                    entry.item,
                                                                    topIndices[ti],
                                                                    {
                                                                        flex: `${entry.ratio} 1 0%`,
                                                                        minWidth: 0,
                                                                        height: '100%',
                                                                    },
                                                                    '',
                                                                    isLarge
                                                                );
                                                            })}
                                                        </div>
                                                        {block.bottomRow.length > 0 && (
                                                            <div className="flex min-h-0 flex-1 gap-2">
                                                                {block.bottomRow.map((entry, bi) => {
                                                                    const estW =
                                                                        (stackWidth - 8 * (block.bottomRow.length - 1)) *
                                                                        (entry.ratio / bottomRatioSum);
                                                                    const isLarge = estW >= 310 || stackRowHeight >= 220;
                                                                    return renderMediaTile(
                                                                        entry.item,
                                                                        bottomIndices[bi],
                                                                        {
                                                                            flex: `${entry.ratio} 1 0%`,
                                                                            minWidth: 0,
                                                                            height: '100%',
                                                                        },
                                                                        '',
                                                                        isLarge
                                                                    );
                                                                })}
                                                            </div>
                                                        )}
                                                    </div>
                                                );

                                                return (
                                                    <div
                                                        key={`feature-${blockIdx}`}
                                                        className="flex gap-2"
                                                        style={{ height: `${block.height}px` }}
                                                    >
                                                        {block.side === 'left' ? (
                                                            <>
                                                                {heroNode}
                                                                {stackNode}
                                                            </>
                                                        ) : (
                                                            <>
                                                                {stackNode}
                                                                {heroNode}
                                                            </>
                                                        )}
                                                    </div>
                                                );
                                            }

                                            const row = block.row;
                                            const totalRatio = row.items.reduce((s, e) => s + e.ratio, 0) || 1;
                                            const usableRowWidth = Math.max(0, containerWidth - 8 * (row.items.length - 1));
                                            return (
                                                <div
                                                    key={`row-${blockIdx}`}
                                                    className="flex gap-2"
                                                    style={{ height: `${row.height}px` }}
                                                >
                                                    {row.items.map((entry) => {
                                                        const tileIndex = runningIdx++;
                                                        const estWidth = row.fill
                                                            ? usableRowWidth * (entry.ratio / totalRatio)
                                                            : (entry.widthPx ?? row.height * entry.ratio);
                                                        // Larger tiles (showcase rows, wide photos, or small galleries) load crisp 1440px thumbs.
                                                        const isLarge = estWidth >= 320 || row.height >= 230;
                                                        const tileStyle: React.CSSProperties = row.fill
                                                            ? { flex: `${entry.ratio} 1 0%`, minWidth: 0, height: '100%' }
                                                            : { width: `${entry.widthPx}px`, flex: '0 0 auto', height: '100%' };
                                                        return renderMediaTile(entry.item, tileIndex, tileStyle, '', isLarge);
                                                    })}
                                                </div>
                                            );
                                        });
                                    })()}
                                </div>
                            ) : (
                                /* Mobile: Playful 2-column dense mosaic with periodic landscape hero tiles */
                                <div className="grid grid-cols-2 gap-2 [grid-auto-flow:dense] [grid-auto-rows:8px]">
                                    {visibleMedia.map((tile, index) => {
                                        const slot = computeMobileMosaicSlot(
                                            index,
                                            visibleMedia.length,
                                            getTileRatio(tile),
                                            tile.media === 'video'
                                        );
                                        const isLarge = slot.wide || slot.span >= 15;
                                        return renderMediaTile(
                                            tile,
                                            index,
                                            { gridRow: `span ${slot.span}` },
                                            slot.wide ? 'col-span-2' : '',
                                            isLarge
                                        );
                                    })}
                                </div>
                            )}
                        </section>
                    )}

                    {/* SECTION 3: NON-MEDIA FILES UNDERNEATH */}
                    {visibleOthers.length > 0 && (
                        <section aria-label="Files" className="space-y-3">
                            {(visibleFolders.length > 0 || visibleMedia.length > 0) && (
                                <div className="flex items-baseline gap-2.5">
                                    <h2 className="text-[15px] font-bold tracking-tight text-[#f2f4f3]">
                                        Files
                                    </h2>
                                    <span className="text-[13px] text-[#9aa3a0]">{visibleOthers.length}</span>
                                </div>
                            )}
                            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                                {visibleOthers.map((tile, index) => renderNonMediaCard(tile, index))}
                            </div>
                        </section>
                    )}
                </div>
            )}

            {/* Rubber-band marquee drag overlay */}
            {marqueeRect && marqueeRect.width > 2 && marqueeRect.height > 2 && (
                <div
                    aria-hidden
                    style={{
                        left: `${marqueeRect.left}px`,
                        top: `${marqueeRect.top}px`,
                        width: `${marqueeRect.width}px`,
                        height: `${marqueeRect.height}px`,
                    }}
                    className="pointer-events-none fixed z-50 rounded-lg border border-primary-400 bg-primary-400/15 shadow-[0_0_0_1px_rgba(45,212,191,0.2)]"
                />
            )}
        </div>
    );
}
