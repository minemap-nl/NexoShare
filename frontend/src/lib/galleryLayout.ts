import { fileExtension } from './previewFileType';

export type GalleryFile = {
    id: string | number;
    original_name: string;
    mime_type?: string | null;
    size?: number | string | null;
    width?: number | null;
    height?: number | null;
};

export type MediaKind = 'image' | 'video' | 'other';

export type NonMediaVisualKind = 'doc' | 'sheet' | 'audio' | 'archive' | 'generic';

export type GalleryTile = {
    id: string;
    file: GalleryFile;
    name: string;
    path: string;
    folderPath: string;
    size: number;
    media: MediaKind;
    ext: string;
    nonMediaKind: NonMediaVisualKind;
    aspectRatio: number | null;
    streamableVideo: boolean;
};

export type FolderCardData = {
    path: string;
    name: string;
    photoCount: number;
    videoCount: number;
    otherCount: number;
    mediaCount: number;
    fileCount: number;
    totalSize: number;
    previewImageIds: string[];
};

export type ShareSummary = {
    photoCount: number;
    videoCount: number;
    otherCount: number;
    mediaCount: number;
    totalFiles: number;
    totalBytes: number;
    hasFolders: boolean;
};

export type GalleryCrumb = {
    name: string;
    path: string;
};

export type GalleryScope = {
    folders: FolderCardData[];
    media: GalleryTile[];
    others: GalleryTile[];
    allMedia: GalleryTile[];
    allOthers: GalleryTile[];
    crumbs: GalleryCrumb[];
    summary: ShareSummary;
    pathExists: boolean;
};

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif', 'tif', 'tiff']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'ogg', 'mov', 'avi', 'mkv', 'm4v']);
const STREAMABLE_VIDEO_EXTS = new Set(['mp4', 'webm', 'm4v']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'm4a', 'flac', 'aac', 'ogg', 'oga', 'opus']);
const ARCHIVE_EXTS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz']);
const SHEET_EXTS = new Set(['xlsx', 'xls', 'csv', 'ods']);
const DOC_EXTS = new Set(['pdf', 'doc', 'docx', 'ppt', 'pptx', 'rtf', 'odt', 'md', 'html', 'htm']);

export function normalizePath(raw: string | null | undefined): string {
    return (raw || '')
        .replace(/\\/g, '/')
        .replace(/^\/+|\/+$/g, '')
        .replace(/\/+/g, '/');
}

export function basename(path: string): string {
    const parts = normalizePath(path).split('/').filter(Boolean);
    return parts[parts.length - 1] || path;
}

export function parentDir(path: string): string {
    const parts = normalizePath(path).split('/').filter(Boolean);
    if (parts.length <= 1) return '';
    return parts.slice(0, -1).join('/');
}

export function toFileSize(size: number | string | null | undefined): number {
    const n = typeof size === 'number' ? size : Number(size);
    return Number.isFinite(n) && n > 0 ? n : 0;
}

export function isImageFile(f: Pick<GalleryFile, 'mime_type' | 'original_name'>): boolean {
    const mime = (f.mime_type || '').split(';')[0].trim().toLowerCase();
    if (mime === 'image/svg+xml' || mime.endsWith('+xml')) return false;
    if (mime.startsWith('image/')) return true;
    return IMAGE_EXTS.has(fileExtension(f.original_name || ''));
}

export function isVideoFile(f: Pick<GalleryFile, 'mime_type' | 'original_name'>): boolean {
    const mime = (f.mime_type || '').split(';')[0].trim().toLowerCase();
    if (mime.startsWith('video/')) return true;
    return VIDEO_EXTS.has(fileExtension(f.original_name || ''));
}

export function isStreamableVideoFile(f: Pick<GalleryFile, 'mime_type' | 'original_name'>): boolean {
    const ext = fileExtension(f.original_name || '');
    if (STREAMABLE_VIDEO_EXTS.has(ext)) return true;
    const mime = (f.mime_type || '').split(';')[0].trim().toLowerCase();
    return mime === 'video/mp4' || mime === 'video/webm';
}

export function mediaKind(f: Pick<GalleryFile, 'mime_type' | 'original_name'>): MediaKind {
    if (isImageFile(f)) return 'image';
    if (isVideoFile(f)) return 'video';
    return 'other';
}

export function nonMediaVisualKind(f: Pick<GalleryFile, 'mime_type' | 'original_name'>): NonMediaVisualKind {
    const ext = fileExtension(f.original_name || '');
    const mime = (f.mime_type || '').split(';')[0].trim().toLowerCase();
    if (AUDIO_EXTS.has(ext) || mime.startsWith('audio/')) return 'audio';
    if (SHEET_EXTS.has(ext)) return 'sheet';
    if (DOC_EXTS.has(ext) || mime === 'application/pdf') return 'doc';
    if (ARCHIVE_EXTS.has(ext) || mime === 'application/zip' || mime === 'application/x-zip-compressed') return 'archive';
    return 'generic';
}

export function extBadgeColors(ext: string): { bg: string; fg: string } {
    const u = ext.toUpperCase();
    if (u === 'PDF') return { bg: 'rgba(248,113,113,.16)', fg: '#fca5a5' };
    if (['DOC', 'DOCX', 'RTF', 'ODT'].includes(u)) return { bg: 'rgba(96,165,250,.16)', fg: '#93c5fd' };
    if (['XLS', 'XLSX', 'CSV', 'ODS'].includes(u)) return { bg: 'rgba(74,222,128,.16)', fg: '#86efac' };
    if (['PPT', 'PPTX'].includes(u)) return { bg: 'rgba(251,146,60,.16)', fg: '#fdba74' };
    if (['HTML', 'HTM'].includes(u)) return { bg: 'rgba(45,212,191,.16)', fg: '#5eead4' };
    if (['ZIP', 'RAR', '7Z', 'TAR', 'GZ'].includes(u)) return { bg: 'rgba(251,191,36,.16)', fg: '#fcd34d' };
    if (['MP3', 'WAV', 'M4A', 'FLAC', 'AAC', 'OGG', 'OPUS'].includes(u)) return { bg: 'rgba(192,132,252,.16)', fg: '#d8b4fe' };
    return { bg: 'rgba(156,163,160,.18)', fg: '#cfd6d3' };
}

export function clampAspectRatio(ratio: number | null | undefined, fallback = 4 / 3): number {
    if (!ratio || !Number.isFinite(ratio) || ratio <= 0) return fallback;
    return Math.max(0.55, Math.min(2.35, ratio));
}

export function formatDuration(seconds: number | null | undefined): string {
    if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '';
    const total = Math.round(seconds);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    if (hrs > 0) {
        return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${mins}:${String(secs).padStart(2, '0')}`;
}

const naturalCompare = (a: string, b: string) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

function toTile(f: GalleryFile): GalleryTile {
    const path = normalizePath(f.original_name);
    const name = basename(path);
    const kind = mediaKind(f);
    const w = f.width && f.width > 0 ? f.width : null;
    const h = f.height && f.height > 0 ? f.height : null;
    return {
        id: String(f.id),
        file: f,
        name,
        path,
        folderPath: parentDir(path),
        size: toFileSize(f.size),
        media: kind,
        ext: fileExtension(name).toUpperCase() || 'FILE',
        nonMediaKind: nonMediaVisualKind(f),
        aspectRatio: w && h ? w / h : null,
        streamableVideo: kind === 'video' && isStreamableVideoFile(f),
    };
}

export function summarizeShareFiles(files: GalleryFile[]): ShareSummary {
    let photoCount = 0;
    let videoCount = 0;
    let otherCount = 0;
    let totalBytes = 0;
    let hasFolders = false;

    for (const f of files) {
        const path = normalizePath(f.original_name);
        if (!path) continue;
        if (path.includes('/')) hasFolders = true;
        totalBytes += toFileSize(f.size);
        const kind = mediaKind(f);
        if (kind === 'image') photoCount++;
        else if (kind === 'video') videoCount++;
        else otherCount++;
    }

    return {
        photoCount,
        videoCount,
        otherCount,
        mediaCount: photoCount + videoCount,
        totalFiles: photoCount + videoCount + otherCount,
        totalBytes,
        hasFolders,
    };
}

export function formatSummaryParts(summary: ShareSummary, formattedSize: string): string {
    const parts: string[] = [];
    if (summary.photoCount > 0) {
        parts.push(summary.photoCount === 1 ? '1 photo' : `${summary.photoCount} photos`);
    }
    if (summary.videoCount > 0) {
        parts.push(summary.videoCount === 1 ? '1 video' : `${summary.videoCount} videos`);
    }
    if (summary.otherCount > 0) {
        parts.push(summary.otherCount === 1 ? '1 file' : `${summary.otherCount} files`);
    }
    if (summary.totalBytes > 0) {
        parts.push(formattedSize);
    }
    return parts.join(' · ');
}

/**
 * Slices a share's flat file list into folders, media, and non-media at `currentPath`
 * (or flattens ALL files — both media and non-media — across all folders when `flatMode` is true).
 */
export function computeGalleryScope(
    files: GalleryFile[],
    currentPath: string,
    flatMode: boolean
): GalleryScope {
    const base = normalizePath(currentPath);
    const prefix = base ? `${base}/` : '';
    const summary = summarizeShareFiles(files);

    const folderMap = new Map<string, FolderCardData>();
    const mediaList: GalleryTile[] = [];
    const otherList: GalleryTile[] = [];
    const allMediaList: GalleryTile[] = [];
    const allOtherList: GalleryTile[] = [];
    let matchedCurrentPath = !base;

    for (const f of files) {
        const path = normalizePath(f.original_name);
        if (!path) continue;
        const tile = toTile(f);

        if (tile.media !== 'other') {
            allMediaList.push(tile);
        } else {
            allOtherList.push(tile);
        }

        if (base) {
            if (!path.startsWith(prefix)) continue;
            matchedCurrentPath = true;
        }

        const relative = base ? path.slice(prefix.length) : path;
        if (!relative) continue;

        const slash = relative.indexOf('/');
        if (slash >= 0) {
            const top = relative.slice(0, slash);
            const folderPath = base ? `${base}/${top}` : top;
            let folder = folderMap.get(folderPath);
            if (!folder) {
                folder = {
                    path: folderPath,
                    name: top,
                    photoCount: 0,
                    videoCount: 0,
                    otherCount: 0,
                    mediaCount: 0,
                    fileCount: 0,
                    totalSize: 0,
                    previewImageIds: [],
                };
                folderMap.set(folderPath, folder);
            }
            folder.fileCount += 1;
            folder.totalSize += tile.size;
            if (tile.media === 'image') {
                folder.photoCount += 1;
                folder.mediaCount += 1;
                if (folder.previewImageIds.length < 3) {
                    folder.previewImageIds.push(tile.id);
                }
            } else if (tile.media === 'video') {
                folder.videoCount += 1;
                folder.mediaCount += 1;
            } else {
                folder.otherCount += 1;
            }
            continue;
        }

        if (tile.media === 'other') otherList.push(tile);
        else mediaList.push(tile);
    }

    const folders = [...folderMap.values()].sort((a, b) => naturalCompare(a.name, b.name));
    mediaList.sort((a, b) => naturalCompare(a.name, b.name));
    otherList.sort((a, b) => naturalCompare(a.name, b.name));
    const sortByDirThenName = (a: GalleryTile, b: GalleryTile) => {
        const dirCmp = naturalCompare(a.folderPath, b.folderPath);
        return dirCmp !== 0 ? dirCmp : naturalCompare(a.name, b.name);
    };
    allMediaList.sort(sortByDirThenName);
    allOtherList.sort(sortByDirThenName);

    const crumbParts = base ? base.split('/').filter(Boolean) : [];
    const crumbs: GalleryCrumb[] = crumbParts.map((seg, i) => ({
        name: seg,
        path: crumbParts.slice(0, i + 1).join('/'),
    }));

    return {
        folders: flatMode ? [] : folders,
        media: flatMode ? allMediaList : mediaList,
        others: flatMode ? allOtherList : otherList,
        allMedia: allMediaList,
        allOthers: allOtherList,
        crumbs,
        summary,
        pathExists: matchedCurrentPath,
    };
}

export type JustifiedItem<T> = {
    item: T;
    ratio: number;
    /** Explicit pixel width used only on incomplete trailing rows (fill === false). */
    widthPx?: number;
};

export type JustifiedRow<T> = {
    items: JustifiedItem<T>[];
    height: number;
    /** When true, tiles flex to fill 100% of the row width; when false (sparse last row), tiles use widthPx. */
    fill: boolean;
};

/**
 * Packs media items into Google Photos / Claude Desktop-style justified horizontal rows.
 * Preserves natural aspect ratios with zero distortion and never over-stretches a sparse last row.
 */
export function packJustifiedRows<T>(
    items: Array<{ item: T; ratio: number }>,
    containerWidth: number,
    options?: {
        targetRowHeight?: number;
        minRowHeight?: number;
        maxRowHeight?: number;
        gap?: number;
    }
): JustifiedRow<T>[] {
    if (items.length === 0) return [];
    const width = Math.max(320, containerWidth);
    const targetRowHeight = options?.targetRowHeight ?? 216;
    const minRowHeight = options?.minRowHeight ?? 140;
    const maxRowHeight = options?.maxRowHeight ?? 280;
    const gap = options?.gap ?? 8;

    const rows: JustifiedRow<T>[] = [];
    let current: Array<{ item: T; ratio: number }> = [];
    let ratioSum = 0;

    for (let i = 0; i < items.length; i++) {
        const entry = { item: items[i].item, ratio: clampAspectRatio(items[i].ratio) };
        const nextSum = ratioSum + entry.ratio;
        const nextGapTotal = gap * current.length;
        const nextHeight = (width - nextGapTotal) / nextSum;

        if (current.length === 0) {
            current.push(entry);
            ratioSum = nextSum;
            continue;
        }

        const prevGapTotal = gap * (current.length - 1);
        const prevHeight = (width - prevGapTotal) / ratioSum;

        // If adding this item crosses below targetRowHeight, pick whichever break is closer to targetRowHeight.
        if (nextHeight <= targetRowHeight) {
            const diffWith = Math.abs(nextHeight - targetRowHeight);
            const diffWithout = Math.abs(prevHeight - targetRowHeight);
            if (prevHeight <= maxRowHeight && diffWithout < diffWith) {
                rows.push({
                    items: current,
                    height: Math.max(minRowHeight, Math.min(maxRowHeight, Math.round(prevHeight))),
                    fill: true,
                });
                current = [entry];
                ratioSum = entry.ratio;
            } else {
                current.push(entry);
                rows.push({
                    items: current,
                    height: Math.max(minRowHeight, Math.min(maxRowHeight, Math.round(nextHeight))),
                    fill: true,
                });
                current = [];
                ratioSum = 0;
            }
        } else {
            current.push(entry);
            ratioSum = nextSum;
        }
    }

    if (current.length > 0) {
        const gapTotal = gap * (current.length - 1);
        const naturalWidthAtTarget = ratioSum * targetRowHeight + gapTotal;
        const fillFraction = naturalWidthAtTarget / width;
        if (fillFraction >= 0.72) {
            const justifiedHeight = (width - gapTotal) / ratioSum;
            rows.push({
                items: current,
                height: Math.max(minRowHeight, Math.min(maxRowHeight, Math.round(justifiedHeight))),
                fill: true,
            });
        } else {
            // Keep sparse last row at natural aspect width so a single portrait isn't stretched across the screen.
            const maxSingleWidth = Math.max(160, width - gapTotal);
            rows.push({
                items: current.map((c) => ({
                    ...c,
                    widthPx: Math.min(maxSingleWidth, Math.round(c.ratio * targetRowHeight)),
                })),
                height: targetRowHeight,
                fill: false,
            });
        }
    }

    return rows;
}

export type MobileMosaicSlot = {
    wide: boolean;
    span: number;
};

/**
 * Computes Claude Mobile-style 2-column dense mosaic grid spans (`grid-auto-rows: 8px; gap: 8px`)
 * driven by each item's real aspect ratio with periodic landscape hero breathers for playful variety.
 */
export function computeMobileMosaicSlot(
    index: number,
    totalCount: number,
    aspectRatio: number | null | undefined,
    isVideo: boolean
): MobileMosaicSlot {
    const ratio = clampAspectRatio(aspectRatio, isVideo ? 16 / 9 : 4 / 3);
    // Hero full-width tile on mobile for the first landscape photo (when >= 3 items) and periodic landscape breathers.
    const isPeriodicHero = index > 0 && index % 7 === 0 && totalCount - index >= 3 && ratio >= 1.3;
    if ((index === 0 && totalCount >= 3 && ratio >= 1.2) || isPeriodicHero) {
        const heroHeight = Math.max(180, Math.min(255, 366 / ratio));
        return { wide: true, span: Math.max(11, Math.min(16, Math.round((heroHeight + 8) / 16))) };
    }
    // Single column (~178px) with a subtle rhythmic accent so adjacent same-ratio photos still feel lively.
    const rhythmNudge = index % 5 === 2 ? 2 : index % 5 === 4 ? -1 : 0;
    const colHeight = 178 / ratio;
    const baseSpan = Math.round((colHeight + 8) / 16) + rhythmNudge;
    const span = Math.max(9, Math.min(21, baseSpan));
    return { wide: false, span };
}

export type EditorialBlock<T> =
    | {
          kind: 'row';
          row: JustifiedRow<T>;
      }
    | {
          kind: 'feature';
          side: 'left' | 'right';
          height: number;
          hero: JustifiedItem<T>;
          heroFlex: number;
          stackFlex: number;
          topRow: JustifiedItem<T>[];
          bottomRow: JustifiedItem<T>[];
      };

/**
 * Packs desktop media into a playful editorial hybrid mosaic combining:
 * - Featured Bento Clusters (1 large hero tile spanning 2 stacked rows alongside 3–4 varied tiles, alternating left/right)
 * - Rhythmic varied-height justified rows (snappy compact strips alternating with taller showcase rows)
 * Preserves every photo's natural aspect ratio and never over-stretches sparse trailing items.
 */
export function packEditorialDesktopBlocks<T>(
    items: Array<{ item: T; ratio: number }>,
    containerWidth: number,
    options?: { gap?: number }
): EditorialBlock<T>[] {
    if (items.length === 0) return [];
    const gap = options?.gap ?? 8;
    const width = Math.max(360, containerWidth);

    // Small galleries (< 5 items) or narrow containers use clean generous justified rows.
    if (items.length < 5 || width < 760) {
        const target = width >= 1000 ? 250 : 210;
        return packJustifiedRows(items, width, {
            targetRowHeight: target,
            minRowHeight: 150,
            maxRowHeight: 320,
            gap,
        }).map((row) => ({ kind: 'row', row }));
    }

    const blocks: EditorialBlock<T>[] = [];
    const rowRhythm = width >= 1100 ? [184, 272, 214] : [168, 244, 196];
    let rhythmIdx = 0;
    let featureSide: 'left' | 'right' = 'left';
    let i = 0;
    let rowsSinceFeature = 99; // Allow opening with a feature cluster when suitable.

    const normalized = items.map((e) => ({ item: e.item, ratio: clampAspectRatio(e.ratio) }));

    while (i < normalized.length) {
        const remaining = normalized.length - i;
        const heroCandidate = normalized[i];
        const heroFitsSlot = heroCandidate.ratio >= 0.72 && heroCandidate.ratio <= 1.85;

        // Form a Featured Bento Cluster (1 hero + 4 stack items, or 1 hero + 3 stack items) every ~2 rows.
        if (rowsSinceFeature >= 2 && remaining >= 5 && heroFitsSlot) {
            const takeStack = remaining >= 5 ? 4 : 3;
            const stack = normalized.slice(i + 1, i + 1 + takeStack);
            const topRow = stack.slice(0, 2);
            const bottomRow = stack.slice(2);

            // Height scales gently with container width for magazine-style impact.
            const clusterHeight = Math.round(Math.max(320, Math.min(410, width * 0.31)));
            // Compute balanced hero vs stack flex weights based on hero aspect ratio so hero isn't over-cropped.
            const idealHeroWidth = Math.min(width * 0.52, Math.max(width * 0.38, clusterHeight * heroCandidate.ratio));
            const heroFlex = Number((idealHeroWidth / width).toFixed(3));
            const stackFlex = Number((1 - heroFlex).toFixed(3));

            blocks.push({
                kind: 'feature',
                side: featureSide,
                height: clusterHeight,
                hero: heroCandidate,
                heroFlex,
                stackFlex,
                topRow,
                bottomRow,
            });
            featureSide = featureSide === 'left' ? 'right' : 'left';
            rowsSinceFeature = 0;
            i += 1 + takeStack;
            continue;
        }

        // Pack 1 justified row at the next rhythmic target height so consecutive rows visibly vary in size.
        const targetH = rowRhythm[rhythmIdx % rowRhythm.length];
        rhythmIdx++;

        // Slice enough items for up to ~2 rows, take the first packed row, and advance by its length.
        const lookahead = normalized.slice(i, i + 10);
        const packed = packJustifiedRows(lookahead, width, {
            targetRowHeight: targetH,
            minRowHeight: 144,
            maxRowHeight: 310,
            gap,
        });

        const firstRow = packed[0];
        if (!firstRow || firstRow.items.length === 0) break;

        // If this row consumes all remaining items, keep sparse-last-row protection from packJustifiedRows.
        blocks.push({ kind: 'row', row: firstRow });
        i += firstRow.items.length;
        rowsSinceFeature++;
    }

    return blocks;
}

export type ShareSearchResults = {
    query: string;
    folders: FolderCardData[];
    media: GalleryTile[];
    others: GalleryTile[];
    allFiles: GalleryTile[];
};

/**
 * Instant multi-token cross-folder search across the entire share.
 * Matches every whitespace-separated term against filename, folder path, and extension.
 */
export function searchShareFiles(files: GalleryFile[], rawQuery: string): ShareSearchResults {
    const query = rawQuery.trim();
    const tokens = query
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);

    if (tokens.length === 0) {
        return { query: '', folders: [], media: [], others: [], allFiles: [] };
    }

    const folderMap = new Map<string, FolderCardData>();
    const media: GalleryTile[] = [];
    const others: GalleryTile[] = [];
    const allFiles: GalleryTile[] = [];

    for (const f of files) {
        const path = normalizePath(f.original_name);
        if (!path) continue;
        const tile = toTile(f);

        // Index every ancestor folder so folder-name searches work too.
        const segs = path.split('/');
        for (let d = 0; d < segs.length - 1; d++) {
            const fPath = segs.slice(0, d + 1).join('/');
            const fName = segs[d];
            let entry = folderMap.get(fPath);
            if (!entry) {
                entry = {
                    path: fPath,
                    name: fName,
                    photoCount: 0,
                    videoCount: 0,
                    otherCount: 0,
                    mediaCount: 0,
                    fileCount: 0,
                    totalSize: 0,
                    previewImageIds: [],
                };
                folderMap.set(fPath, entry);
            }
            entry.fileCount += 1;
            entry.totalSize += tile.size;
            if (tile.media === 'image') {
                entry.photoCount += 1;
                entry.mediaCount += 1;
                if (entry.previewImageIds.length < 3) entry.previewImageIds.push(tile.id);
            } else if (tile.media === 'video') {
                entry.videoCount += 1;
                entry.mediaCount += 1;
            } else {
                entry.otherCount += 1;
            }
        }

        const haystack = `${tile.name} ${tile.folderPath} ${tile.ext}`.toLowerCase();
        if (tokens.every((tok) => haystack.includes(tok))) {
            allFiles.push(tile);
            if (tile.media === 'other') others.push(tile);
            else media.push(tile);
        }
    }

    const folders = [...folderMap.values()]
        .filter((folder) => {
            const hay = `${folder.name} ${folder.path}`.toLowerCase();
            return tokens.every((tok) => hay.includes(tok));
        })
        .sort((a, b) => naturalCompare(a.path, b.path));

    const sortTiles = (list: GalleryTile[]) =>
        list.sort((a, b) => {
            const nameCmp = naturalCompare(a.name, b.name);
            return nameCmp !== 0 ? nameCmp : naturalCompare(a.folderPath, b.folderPath);
        });

    sortTiles(media);
    sortTiles(others);
    sortTiles(allFiles);

    return { query, folders, media, others, allFiles };
}

/** Formats a share's expiration timestamp into a compact recipient-friendly badge label. */
export function formatExpiryLabel(expiresAt: string | null | undefined, nowMs = Date.now()): string | null {
    if (!expiresAt) return null;
    const expMs = Date.parse(expiresAt);
    if (!Number.isFinite(expMs)) return null;
    const diffMs = expMs - nowMs;
    if (diffMs <= 0) return 'Expired';
    const hours = Math.floor(diffMs / (60 * 60 * 1000));
    if (hours < 1) return 'Expires in <1h';
    if (hours < 24) return `Expires in ${hours}h`;
    const days = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
    if (days === 1) return 'Expires tomorrow';
    if (days <= 30) return `Expires in ${days} days`;
    const d = new Date(expMs);
    return `Expires ${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}
