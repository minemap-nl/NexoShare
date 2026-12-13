import { describe, expect, it } from 'vitest';
import {
    computeGalleryScope,
    computeMobileMosaicSlot,
    formatDuration,
    formatExpiryLabel,
    formatSummaryParts,
    mediaKind,
    nonMediaVisualKind,
    packEditorialDesktopBlocks,
    packJustifiedRows,
    searchShareFiles,
    summarizeShareFiles,
    type GalleryFile,
} from './galleryLayout';

const sampleFiles: GalleryFile[] = [
    { id: 1, original_name: 'cover.jpg', mime_type: 'image/jpeg', size: '2048000', width: 1600, height: 1000 },
    { id: 2, original_name: 'notes.pdf', mime_type: 'application/pdf', size: 512000 },
    { id: 3, original_name: 'logo.svg', mime_type: 'image/svg+xml', size: 12000 },
    { id: 4, original_name: 'Day 1/beach.png', mime_type: 'image/png', size: 3000000, width: 1200, height: 1600 },
    { id: 5, original_name: 'Day 1/sunset.mp4', mime_type: 'video/mp4', size: 15000000 },
    { id: 6, original_name: 'Day 1/Sub/macro.webp', mime_type: 'image/webp', size: 900000, width: 1000, height: 1000 },
    { id: 7, original_name: 'Docs/budget.xlsx', mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 42000 },
    { id: 8, original_name: 'Docs/voice.m4a', mime_type: 'audio/mp4', size: 1800000 },
    { id: 9, original_name: 'Docs/archive.zip', mime_type: 'application/zip', size: 9000000 },
];

describe('galleryLayout classification & summary', () => {
    it('classifies images, videos, and keeps SVG as non-media', () => {
        expect(mediaKind({ original_name: 'a.jpg', mime_type: 'image/jpeg' })).toBe('image');
        expect(mediaKind({ original_name: 'a.jpg', mime_type: 'application/octet-stream' })).toBe('image');
        expect(mediaKind({ original_name: 'clip.mp4', mime_type: 'video/mp4' })).toBe('video');
        expect(mediaKind({ original_name: 'evil.svg', mime_type: 'image/svg+xml' })).toBe('other');
        expect(mediaKind({ original_name: 'report.pdf', mime_type: 'application/pdf' })).toBe('other');
    });

    it('maps non-media files to Claude card types', () => {
        expect(nonMediaVisualKind({ original_name: 'Offerte.pdf', mime_type: 'application/pdf' })).toBe('doc');
        expect(nonMediaVisualKind({ original_name: 'Programma.docx' })).toBe('doc');
        expect(nonMediaVisualKind({ original_name: 'Begroting.xlsx' })).toBe('sheet');
        expect(nonMediaVisualKind({ original_name: 'Voicemail.m4a', mime_type: 'audio/mp4' })).toBe('audio');
        expect(nonMediaVisualKind({ original_name: 'Raw.zip', mime_type: 'application/zip' })).toBe('archive');
        expect(nonMediaVisualKind({ original_name: 'README.txt', mime_type: 'text/plain' })).toBe('generic');
    });

    it('summarizes counts, BIGINT string sizes, and detects folders', () => {
        const sum = summarizeShareFiles(sampleFiles);
        expect(sum.photoCount).toBe(3);
        expect(sum.videoCount).toBe(1);
        expect(sum.otherCount).toBe(5);
        expect(sum.mediaCount).toBe(4);
        expect(sum.totalFiles).toBe(9);
        expect(sum.totalBytes).toBe(2048000 + 512000 + 12000 + 3000000 + 15000000 + 900000 + 42000 + 1800000 + 9000000);
        expect(sum.hasFolders).toBe(true);
        expect(formatSummaryParts(sum, '32.3 MB')).toBe('3 photos · 1 video · 5 files · 32.3 MB');

        const flat = summarizeShareFiles([sampleFiles[0], sampleFiles[1]]);
        expect(flat.hasFolders).toBe(false);
    });

    it('formats durations cleanly', () => {
        expect(formatDuration(42)).toBe('0:42');
        expect(formatDuration(68)).toBe('1:08');
        expect(formatDuration(3665)).toBe('1:01:05');
        expect(formatDuration(NaN)).toBe('');
    });
});

describe('computeGalleryScope', () => {
    it('shows only current-folder folders, media, and non-media at root', () => {
        const root = computeGalleryScope(sampleFiles, '', false);
        expect(root.pathExists).toBe(true);
        expect(root.crumbs).toEqual([]);
        expect(root.folders.map((f) => f.name)).toEqual(['Day 1', 'Docs']);
        expect(root.folders[0].photoCount).toBe(2);
        expect(root.folders[0].videoCount).toBe(1);
        expect(root.folders[0].previewImageIds).toEqual(['4', '6']);
        expect(root.folders[1].previewImageIds).toEqual([]);
        expect(root.media.map((m) => m.name)).toEqual(['cover.jpg']);
        expect(root.others.map((o) => o.name)).toEqual(['logo.svg', 'notes.pdf']);
    });

    it('scopes cleanly when entering a subfolder', () => {
        const day1 = computeGalleryScope(sampleFiles, 'Day 1', false);
        expect(day1.pathExists).toBe(true);
        expect(day1.crumbs).toEqual([{ name: 'Day 1', path: 'Day 1' }]);
        expect(day1.folders.map((f) => f.name)).toEqual(['Sub']);
        expect(day1.media.map((m) => m.name)).toEqual(['beach.png', 'sunset.mp4']);
        expect(day1.others).toEqual([]);
    });

    it('flattens all media and non-media files across all folders in flat mode', () => {
        const flat = computeGalleryScope(sampleFiles, 'Docs', true);
        expect(flat.folders).toEqual([]);
        expect(flat.media.map((m) => m.name)).toEqual(['cover.jpg', 'beach.png', 'sunset.mp4', 'macro.webp']);
        expect(flat.others.map((o) => o.name)).toEqual(['logo.svg', 'notes.pdf', 'archive.zip', 'budget.xlsx', 'voice.m4a']);
        expect(flat.media[3].folderPath).toBe('Day 1/Sub');
        expect(flat.others[3].folderPath).toBe('Docs');
    });

    it('marks nonexistent folder paths cleanly', () => {
        const missing = computeGalleryScope(sampleFiles, 'DoesNotExist', false);
        expect(missing.pathExists).toBe(false);
        expect(missing.folders).toEqual([]);
        expect(missing.media).toEqual([]);
        expect(missing.others).toEqual([]);
    });
});

describe('packJustifiedRows & computeMobileMosaicSlot', () => {
    it('packs desktop rows at natural aspect ratios and never stretches a sparse last row', () => {
        const items = [
            { item: 'a', ratio: 1.5 },
            { item: 'b', ratio: 1.0 },
            { item: 'c', ratio: 1.33 },
            { item: 'd', ratio: 0.75 },
            { item: 'e', ratio: 1.5 },
            { item: 'trailing-portrait', ratio: 0.75 },
        ];
        const rows = packJustifiedRows(items, 1200, { targetRowHeight: 210, gap: 8 });
        expect(rows.length).toBeGreaterThanOrEqual(2);
        expect(rows[0].fill).toBe(true);
        const last = rows[rows.length - 1];
        expect(last.items).toHaveLength(1);
        expect(last.fill).toBe(false);
        expect(last.items[0].widthPx).toBeLessThan(300);
    });

    it('gives landscape first photo a wide hero slot on mobile when >= 3 items exist', () => {
        const hero = computeMobileMosaicSlot(0, 5, 1.6, false);
        expect(hero.wide).toBe(true);
        const small = computeMobileMosaicSlot(0, 2, 1.6, false);
        expect(small.wide).toBe(false);
        const portrait = computeMobileMosaicSlot(1, 5, 0.67, false);
        const landscape = computeMobileMosaicSlot(2, 5, 1.78, false);
        expect(portrait.span).toBeGreaterThan(landscape.span);
    });

    it('packs editorial desktop blocks with alternating feature clusters and varied justified rows', () => {
        const items = Array.from({ length: 14 }, (_, i) => ({
            item: `img-${i}`,
            ratio: [1.5, 1.0, 1.33, 0.8, 1.5, 1.2, 1.0, 0.75, 1.6, 1.33, 1.0, 1.4, 0.85, 1.5][i],
        }));
        const blocks = packEditorialDesktopBlocks(items, 1200, { gap: 8 });
        const features = blocks.filter((b) => b.kind === 'feature');
        const rows = blocks.filter((b) => b.kind === 'row');
        expect(features.length).toBeGreaterThanOrEqual(1);
        expect(rows.length).toBeGreaterThanOrEqual(1);
        // Every input item must appear exactly once across all blocks.
        const flatIds: string[] = [];
        for (const b of blocks) {
            if (b.kind === 'feature') {
                flatIds.push(b.hero.item, ...b.topRow.map((x) => x.item), ...b.bottomRow.map((x) => x.item));
            } else {
                flatIds.push(...b.row.items.map((x) => x.item));
            }
        }
        expect(flatIds).toEqual(items.map((x) => x.item));
    });
});

describe('searchShareFiles & formatExpiryLabel', () => {
    it('matches files and folders across all nested subfolders with multi-token queries', () => {
        const res = searchShareFiles(sampleFiles, 'day 1 beach');
        expect(res.media.map((m) => m.name)).toEqual(['beach.png']);
        expect(res.others).toEqual([]);

        const docsRes = searchShareFiles(sampleFiles, 'docs');
        expect(docsRes.folders.map((f) => f.name)).toEqual(['Docs']);
        expect(docsRes.allFiles.map((f) => f.name)).toEqual(['archive.zip', 'budget.xlsx', 'voice.m4a']);

        const extRes = searchShareFiles(sampleFiles, 'xlsx');
        expect(extRes.allFiles.map((f) => f.name)).toEqual(['budget.xlsx']);
    });

    it('formats expiry labels cleanly', () => {
        const now = Date.UTC(2026, 11, 5, 12, 0, 0);
        expect(formatExpiryLabel(null, now)).toBeNull();
        expect(formatExpiryLabel(new Date(now + 3 * 60 * 60 * 1000).toISOString(), now)).toBe('Expires in 3h');
        expect(formatExpiryLabel(new Date(now + 6 * 24 * 60 * 60 * 1000).toISOString(), now)).toBe('Expires in 6 days');
    });
});
