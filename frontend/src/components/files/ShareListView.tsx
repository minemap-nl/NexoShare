import React, { useMemo, useRef, useState } from 'react';
import {
    Folder,
    ChevronRight,
    Download,
    Eye,
    Check,
    Film,
    Music,
    Archive,
    FileText,
    Code2,
    ArrowUpDown,
    SearchX,
    Layers,
} from 'lucide-react';
import { formatBytes } from '../../lib';
import {
    computeGalleryScope,
    extBadgeColors,
    searchShareFiles,
    type FolderCardData,
    type GalleryFile,
    type GalleryTile,
} from '../../lib/galleryLayout';
import { useMultiSelect } from '../../hooks/useMultiSelect';
import { isSilurusOfficeName, prefetchSilurusForName } from '../../lib/preview/prefetchSilurus';
import type { PreviewItem } from '../../types/ui';

function officePreviewPrefetchProps(fileName: string) {
    if (!isSilurusOfficeName(fileName)) return {};
    const run = () => prefetchSilurusForName(fileName, 'intent');
    return {
        onPointerEnter: run,
        onTouchStart: run,
    };
}

type SortKey = 'name' | 'type' | 'size';
type SortDir = 'asc' | 'desc';

export type ShareListViewProps = {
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

function RowThumb({
    tile,
    shareId,
    apiUrl,
}: {
    tile: GalleryTile;
    shareId: string;
    apiUrl: string;
}) {
    const [failed, setFailed] = useState(false);

    if (tile.media === 'image' && !failed) {
        return (
            <span className="relative h-10 w-10 shrink-0 overflow-hidden rounded-[10px] border border-[#2a2f33] bg-[#0e1012]">
                <img
                    src={`${apiUrl}/shares/${shareId}/files/${tile.id}/thumbnail`}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    onError={() => setFailed(true)}
                    className="h-full w-full object-cover"
                />
            </span>
        );
    }

    if (tile.media === 'video') {
        return (
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-primary-400/20 bg-primary-400/10 text-primary-300">
                <Film className="h-[18px] w-[18px]" aria-hidden />
            </span>
        );
    }

    const badge = extBadgeColors(tile.ext);
    const isHtml = tile.ext === 'HTML' || tile.ext === 'HTM';
    return (
        <span
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px]"
            style={{ background: badge.bg, color: badge.fg }}
            aria-hidden
        >
            {tile.nonMediaKind === 'audio' ? (
                <Music className="h-[18px] w-[18px]" />
            ) : tile.nonMediaKind === 'archive' ? (
                <Archive className="h-[18px] w-[18px]" />
            ) : isHtml ? (
                <Code2 className="h-[18px] w-[18px]" />
            ) : (
                <FileText className="h-[18px] w-[18px]" />
            )}
        </span>
    );
}

function FolderThumb({
    folder,
    shareId,
    apiUrl,
}: {
    folder: FolderCardData;
    shareId: string;
    apiUrl: string;
}) {
    const [failed, setFailed] = useState(false);
    const coverId = folder.previewImageIds[0];

    if (!coverId || failed) {
        return (
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-primary-400/25 bg-primary-400/12 text-primary-400">
                <Folder className="h-[18px] w-[18px]" aria-hidden />
            </span>
        );
    }

    return (
        <span className="relative h-10 w-10 shrink-0 overflow-hidden rounded-[10px] border border-[#2a2f33] bg-[#0e1012]">
            <img
                src={`${apiUrl}/shares/${shareId}/files/${coverId}/thumbnail`}
                alt=""
                loading="lazy"
                decoding="async"
                draggable={false}
                onError={() => setFailed(true)}
                className="h-full w-full object-cover"
            />
            <span className="absolute bottom-0.5 right-0.5 flex h-4 w-4 items-center justify-center rounded bg-black/75 text-primary-400">
                <Folder className="h-2.5 w-2.5" aria-hidden />
            </span>
        </span>
    );
}

function folderSummaryText(folder: FolderCardData): string {
    const parts: string[] = [];
    if (folder.photoCount > 0) parts.push(folder.photoCount === 1 ? '1 photo' : `${folder.photoCount} photos`);
    if (folder.videoCount > 0) parts.push(folder.videoCount === 1 ? '1 video' : `${folder.videoCount} videos`);
    if (folder.otherCount > 0) parts.push(folder.otherCount === 1 ? '1 file' : `${folder.otherCount} files`);
    if (parts.length === 0) parts.push(folder.fileCount === 1 ? '1 file' : `${folder.fileCount} files`);
    return parts.join(' · ');
}

/**
 * Dedicated Nexo Share recipient file browser view.
 * Full-canvas modern table with live thumbnails, sorting, cross-folder search,
 * Shift+click range select, and rubber-band marquee drag-select.
 */
export function ShareListView({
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
}: ShareListViewProps) {
    const listRef = useRef<HTMLDivElement>(null);
    const [sortKey, setSortKey] = useState<SortKey>('name');
    const [sortDir, setSortDir] = useState<SortDir>('asc');

    const isSearching = searchQuery.trim().length > 0;

    const scope = useMemo(
        () => computeGalleryScope(files, currentPath, flatMode),
        [files, currentPath, flatMode]
    );

    const searchResults = useMemo(
        () => (isSearching ? searchShareFiles(files, searchQuery) : null),
        [files, isSearching, searchQuery]
    );

    const folders = isSearching ? searchResults!.folders : scope.folders;
    const rawFiles = useMemo(
        () => (isSearching ? searchResults!.allFiles : [...scope.media, ...scope.others]),
        [isSearching, searchResults, scope.media, scope.others]
    );

    const sortedFiles = useMemo(() => {
        const list = [...rawFiles];
        const mult = sortDir === 'asc' ? 1 : -1;
        list.sort((a, b) => {
            if (sortKey === 'size') return (a.size - b.size) * mult;
            if (sortKey === 'type') {
                const cmp = a.ext.localeCompare(b.ext, undefined, { sensitivity: 'base' });
                if (cmp !== 0) return cmp * mult;
            }
            return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) * mult;
        });
        return list;
    }, [rawFiles, sortKey, sortDir]);

    const sortedFolders = useMemo(() => {
        const list = [...folders];
        const mult = sortDir === 'asc' ? 1 : -1;
        list.sort((a, b) => {
            if (sortKey === 'size') return (a.totalSize - b.totalSize) * mult;
            return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) * mult;
        });
        return list;
    }, [folders, sortKey, sortDir]);

    const orderedFileIds = useMemo(() => sortedFiles.map((t) => t.id), [sortedFiles]);

    const { marqueeRect, toggleItem, selectAll, consumeRecentDrag } = useMultiSelect({
        orderedIds: orderedFileIds,
        selectedIds,
        onSelectedIdsChange,
        containerRef: listRef,
        disabled: isPreviewing,
    });

    const previewItems = useMemo<PreviewItem[]>(
        () =>
            sortedFiles.map((tile) => ({
                file: `${apiUrl}/shares/${shareId}/files/${tile.id}`,
                name: tile.name,
                type: tile.file.mime_type || undefined,
                sizeBytes: tile.size > 0 ? tile.size : undefined,
                subtitle: [
                    tile.folderPath ? tile.folderPath : '',
                    tile.size > 0 ? formatBytes(tile.size) : '',
                ]
                    .filter(Boolean)
                    .join(' · ') || undefined,
            })),
        [sortedFiles, apiUrl, shareId]
    );

    const handleToggleSort = (nextKey: SortKey) => {
        if (sortKey === nextKey) {
            setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
        } else {
            setSortKey(nextKey);
            setSortDir(nextKey === 'size' ? 'desc' : 'asc');
        }
    };

    const allVisibleSelected =
        orderedFileIds.length > 0 && orderedFileIds.every((id) => selectedIds.has(id));

    const handleMasterCheckbox = () => {
        if (allVisibleSelected) {
            onSelectedIdsChange((prev) => {
                const next = new Set(prev);
                for (const id of orderedFileIds) next.delete(id);
                return next;
            });
        } else {
            selectAll();
        }
    };

    const showFolderContext = flatMode || isSearching;
    const empty = sortedFolders.length === 0 && sortedFiles.length === 0;

    return (
        <div ref={listRef} className="space-y-4">
            {/* Folder / Show-all bar + Breadcrumbs (when share has folders and not searching) */}
            {!isSearching && (scope.summary.hasFolders || scope.crumbs.length > 0) && (
                <div
                    data-no-marquee
                    className="flex flex-wrap items-center justify-between gap-2.5"
                >
                    {!flatMode && scope.crumbs.length > 0 ? (
                        <nav
                            aria-label="Folder path"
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
                                            className={`max-w-[14rem] truncate rounded-lg px-2 py-0.5 transition ${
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
                    ) : (
                        <div />
                    )}

                    {scope.summary.hasFolders && (
                        <div
                            role="group"
                            aria-label="Folder grouping"
                            className="inline-flex items-center gap-1 rounded-full border border-[#25292b] bg-[#151719] p-1"
                        >
                            <button
                                type="button"
                                onClick={() => onFlatModeChange(false)}
                                aria-pressed={!flatMode}
                                className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition ${
                                    !flatMode
                                        ? 'bg-primary-400 text-[#04201c]'
                                        : 'text-[#9aa3a0] hover:text-white'
                                }`}
                            >
                                <Folder className="h-3.5 w-3.5" aria-hidden />
                                <span>Folders</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => onFlatModeChange(true)}
                                aria-pressed={flatMode}
                                title="Show all files across all folders without folders"
                                className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition ${
                                    flatMode
                                        ? 'bg-primary-400 text-[#04201c]'
                                        : 'text-[#9aa3a0] hover:text-white'
                                }`}
                            >
                                <Layers className="h-3.5 w-3.5" aria-hidden />
                                <span>Show all</span>
                                <span className="font-medium opacity-75">{scope.summary.totalFiles}</span>
                            </button>
                        </div>
                    )}
                </div>
            )}

            {/* Search summary bar */}
            {isSearching && (
                <div
                    data-no-marquee
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#25292b] bg-[#151719]/75 px-3.5 py-2 text-xs text-[#9aa3a0]"
                >
                    <span>
                        <strong className="font-semibold text-[#f2f4f3]">
                            {sortedFiles.length + sortedFolders.length}
                        </strong>{' '}
                        {sortedFiles.length + sortedFolders.length === 1 ? 'result' : 'results'} across all
                        folders for &ldquo;{searchResults!.query}&rdquo;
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

            {empty ? (
                <div className="flex flex-col items-center justify-center rounded-[20px] border border-[#25292b] bg-[#151719]/60 px-6 py-14 text-center">
                    {isSearching && <SearchX className="mb-3 h-9 w-9 text-neutral-600" aria-hidden />}
                    <p className="text-sm text-[#9aa3a0]">
                        {isSearching
                            ? `No files or folders match "${searchResults!.query}".`
                            : !scope.pathExists
                                ? 'This folder could not be found.'
                                : 'This folder is empty.'}
                    </p>
                    {(isSearching || currentPath) && (
                        <button
                            type="button"
                            onClick={() => (isSearching ? onClearSearch() : onNavigate(''))}
                            className="mt-4 inline-flex items-center gap-2 rounded-full border border-[#25292b] bg-[#1b1e21] px-4 py-2 text-xs font-semibold text-white transition hover:border-primary-400/50"
                        >
                            {isSearching ? 'Clear search' : 'Back to all files'}
                        </button>
                    )}
                </div>
            ) : (
                <div className="overflow-hidden rounded-[20px] border border-[#25292b] bg-[#151719]">
                    {/* Column header bar */}
                    <div
                        data-no-marquee
                        className="flex items-center gap-3 border-b border-[#25292b] bg-[#111315]/90 px-3.5 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-[#7f8986] sm:px-5"
                    >
                        <div className="flex w-7 shrink-0 items-center justify-center">
                            {orderedFileIds.length > 0 && (
                                <button
                                    type="button"
                                    onClick={handleMasterCheckbox}
                                    aria-label={allVisibleSelected ? 'Deselect all visible' : 'Select all visible'}
                                    aria-pressed={allVisibleSelected}
                                    className={`flex h-5 w-5 items-center justify-center rounded-md border transition ${
                                        allVisibleSelected
                                            ? 'border-primary-400 bg-primary-400 text-[#04201c]'
                                            : 'border-[#383f44] bg-transparent text-transparent hover:border-primary-400/70'
                                    }`}
                                >
                                    <Check className="h-3.5 w-3.5 stroke-[3]" aria-hidden />
                                </button>
                            )}
                        </div>
                        <button
                            type="button"
                            onClick={() => handleToggleSort('name')}
                            className={`inline-flex min-w-0 flex-1 items-center gap-1.5 text-left transition hover:text-white ${
                                sortKey === 'name' ? 'text-[#d5dbd9]' : ''
                            }`}
                        >
                            <span>Name</span>
                            <ArrowUpDown className="h-3 w-3 opacity-70" aria-hidden />
                        </button>
                        <button
                            type="button"
                            onClick={() => handleToggleSort('type')}
                            className={`hidden w-24 shrink-0 items-center gap-1 text-left transition hover:text-white md:inline-flex ${
                                sortKey === 'type' ? 'text-[#d5dbd9]' : ''
                            }`}
                        >
                            <span>Type</span>
                            <ArrowUpDown className="h-3 w-3 opacity-70" aria-hidden />
                        </button>
                        <button
                            type="button"
                            onClick={() => handleToggleSort('size')}
                            className={`hidden w-24 shrink-0 items-center justify-end gap-1 text-right transition hover:text-white sm:inline-flex ${
                                sortKey === 'size' ? 'text-[#d5dbd9]' : ''
                            }`}
                        >
                            <span>Size</span>
                            <ArrowUpDown className="h-3 w-3 opacity-70" aria-hidden />
                        </button>
                        <span className="w-[76px] shrink-0 text-right">Actions</span>
                    </div>

                    {/* Rows */}
                    <div role="list" className="divide-y divide-[#222629]">
                        {/* Folders on top */}
                        {sortedFolders.map((folder) => (
                            <div
                                key={`folder:${folder.path}`}
                                role="listitem"
                                className="group flex items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-white/[0.035] sm:px-5 sm:py-3"
                            >
                                <span className="w-7 shrink-0" aria-hidden />
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (consumeRecentDrag()) return;
                                        if (isSearching) onClearSearch();
                                        onNavigate(folder.path);
                                    }}
                                    className="flex min-w-0 flex-1 items-center gap-3.5 text-left focus-visible:outline-none"
                                >
                                    <FolderThumb folder={folder} shareId={shareId} apiUrl={apiUrl} />
                                    <span className="min-w-0 flex-1">
                                        <span className="block truncate text-[14px] font-semibold text-[#f2f4f3] group-hover:text-white">
                                            {folder.name}
                                        </span>
                                        <span className="mt-0.5 block truncate text-[12px] text-[#9aa3a0]">
                                            {isSearching && folder.path !== folder.name
                                                ? `${folder.path} · ${folderSummaryText(folder)}`
                                                : folderSummaryText(folder)}
                                        </span>
                                    </span>
                                </button>
                                <span className="hidden w-24 shrink-0 md:block">
                                    <span className="inline-flex h-[22px] items-center rounded-[7px] bg-primary-400/12 px-2 text-[10px] font-bold tracking-[0.05em] text-primary-300">
                                        FOLDER
                                    </span>
                                </span>
                                <span className="hidden w-24 shrink-0 text-right text-[13px] tabular-nums text-[#9aa3a0] sm:block">
                                    {folder.totalSize > 0 ? formatBytes(folder.totalSize) : '—'}
                                </span>
                                <span className="flex w-[76px] shrink-0 justify-end">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            if (isSearching) onClearSearch();
                                            onNavigate(folder.path);
                                        }}
                                        aria-label={`Open folder ${folder.name}`}
                                        className="flex h-8 w-8 items-center justify-center rounded-lg text-neutral-500 transition group-hover:text-primary-400"
                                    >
                                        <ChevronRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                                    </button>
                                </span>
                            </div>
                        ))}

                        {/* Files below */}
                        {sortedFiles.map((tile, index) => {
                            const isSelected = selectedIds.has(tile.id);
                            const badge = extBadgeColors(tile.ext);
                            const downloadHref = `${apiUrl}/shares/${encodeURIComponent(shareId)}/files/${encodeURIComponent(tile.id)}`;

                            return (
                                <div
                                    key={tile.id}
                                    role="listitem"
                                    data-select-id={tile.id}
                                    className={`group relative flex items-center gap-3 px-3.5 py-2.5 transition-colors sm:px-5 sm:py-3 ${
                                        isSelected
                                            ? 'bg-primary-400/[0.08]'
                                            : 'hover:bg-white/[0.03]'
                                    }`}
                                >
                                    {isSelected && (
                                        <span
                                            className="pointer-events-none absolute inset-y-0 left-0 w-[3px] bg-primary-400"
                                            aria-hidden
                                        />
                                    )}

                                    {/* Row checkbox (supports Shift+Click range select!) */}
                                    <div className="flex w-7 shrink-0 items-center justify-center">
                                        <button
                                            type="button"
                                            data-no-marquee
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                toggleItem(tile.id, e.shiftKey);
                                            }}
                                            aria-label={isSelected ? `Deselect ${tile.name}` : `Select ${tile.name}`}
                                            aria-pressed={isSelected}
                                            className={`flex h-5 w-5 items-center justify-center rounded-md border transition ${
                                                isSelected
                                                    ? 'border-primary-400 bg-primary-400 text-[#04201c]'
                                                    : 'border-[#383f44] bg-transparent text-transparent opacity-80 hover:border-primary-400/70 sm:opacity-50 sm:group-hover:opacity-100 sm:focus-visible:opacity-100'
                                            }`}
                                        >
                                            <Check className="h-3.5 w-3.5 stroke-[3]" aria-hidden />
                                        </button>
                                    </div>

                                    {/* Main clickable area: opens preview (or Shift+clicks range, or selects in mobileSelectMode) */}
                                    <button
                                        type="button"
                                        title={tile.name}
                                        {...officePreviewPrefetchProps(tile.name)}
                                        onClick={(e) => {
                                            if (consumeRecentDrag()) return;
                                            if (e.shiftKey || e.ctrlKey || e.metaKey) {
                                                e.preventDefault();
                                                toggleItem(tile.id, e.shiftKey);
                                                return;
                                            }
                                            if (mobileSelectMode) {
                                                toggleItem(tile.id, false);
                                                return;
                                            }
                                            onPreview(tile.file, tile.name, previewItems, index);
                                        }}
                                        className="flex min-w-0 flex-1 items-center gap-3.5 text-left focus-visible:outline-none"
                                    >
                                        <RowThumb tile={tile} shareId={shareId} apiUrl={apiUrl} />
                                        <span className="min-w-0 flex-1">
                                            <span className="block truncate text-[14px] font-medium text-[#f2f4f3] group-hover:text-white">
                                                {tile.name}
                                            </span>
                                            <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-[#9aa3a0]">
                                                {showFolderContext && tile.folderPath && (
                                                    <span className="max-w-[14rem] truncate rounded bg-white/[0.06] px-1.5 py-0.2 text-[11px] font-medium text-primary-300">
                                                        {tile.folderPath}
                                                    </span>
                                                )}
                                                <span className="sm:hidden">
                                                    {tile.ext}
                                                    {tile.size > 0 ? ` · ${formatBytes(tile.size)}` : ''}
                                                </span>
                                            </span>
                                        </span>
                                    </button>

                                    {/* Type badge (desktop) */}
                                    <span className="hidden w-24 shrink-0 md:block">
                                        <span
                                            className="inline-flex h-[22px] items-center rounded-[7px] px-[7px] text-[10px] font-bold tracking-[0.05em]"
                                            style={{ background: badge.bg, color: badge.fg }}
                                        >
                                            {tile.ext.slice(0, 6)}
                                        </span>
                                    </span>

                                    {/* Size (tablet/desktop) */}
                                    <span className="hidden w-24 shrink-0 text-right text-[13px] tabular-nums text-[#9aa3a0] sm:block">
                                        {tile.size > 0 ? formatBytes(tile.size) : '—'}
                                    </span>

                                    {/* Actions */}
                                    <div
                                        data-no-marquee
                                        className="flex w-[76px] shrink-0 items-center justify-end gap-1"
                                    >
                                        <button
                                            type="button"
                                            {...officePreviewPrefetchProps(tile.name)}
                                            onClick={() => onPreview(tile.file, tile.name, previewItems, index)}
                                            title="Preview"
                                            aria-label={`Preview ${tile.name}`}
                                            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#9aa3a0] transition hover:bg-white/8 hover:text-white"
                                        >
                                            <Eye className="h-4 w-4" />
                                        </button>
                                        <a
                                            href={downloadHref}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            title="Download"
                                            aria-label={`Download ${tile.name}`}
                                            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#9aa3a0] transition hover:bg-primary-400/15 hover:text-primary-300"
                                        >
                                            <Download className="h-4 w-4" />
                                        </a>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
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
