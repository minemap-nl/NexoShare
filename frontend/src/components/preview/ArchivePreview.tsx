import React, { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
    Loader2, Folder, File as FileIcon, ArrowLeft, ShieldAlert, Archive, AlertTriangle,
} from 'lucide-react';
import { formatBytes } from '../../lib';
import { fileExtension, getPreviewKind } from '../../lib/previewFileType';
import { fetchPreviewBytes } from '../../lib/preview/fetchPreviewBytes';
import { readZipEntryBytesBounded, ZipInflateLimitError } from '../../lib/preview/safeZipRead';
import ImagePreview from './ImagePreview';
import VideoPreview from './VideoPreview';
import AudioPreview from './AudioPreview';
import TextPreview from './TextPreview';
import PDFPreview from './PDFPreview';
import ExcelPreview from './ExcelPreview';
import WordPreview from './WordPreview';
import PowerPointPreview from './PowerPointPreview';

import {
    ARCHIVE_MAX_ENTRIES,
    ARCHIVE_MAX_ENTRY_UNCOMPRESSED,
    ARCHIVE_MAX_TOTAL_UNCOMPRESSED,
    PREVIEW_MAX_BYTES,
} from '../../lib/preview/caps';

/** Hard caps to mitigate zip bombs / runaway memory (shared with future RAR/7z). */
const MAX_ARCHIVE_BYTES = PREVIEW_MAX_BYTES.archive;
const MAX_ENTRIES = ARCHIVE_MAX_ENTRIES;
const MAX_ENTRY_UNCOMPRESSED = ARCHIVE_MAX_ENTRY_UNCOMPRESSED;
const MAX_TOTAL_UNCOMPRESSED = ARCHIVE_MAX_TOTAL_UNCOMPRESSED;

type ZipEntry = {
    path: string;
    rawPath: string;
    name: string;
    size: number;
    isDirectory: boolean;
};

interface ArchivePreviewProps {
    file: File | Blob | string;
    archiveName: string;
}

function sanitizeZipPath(raw: string): string | null {
    const normalized = raw.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalized || normalized.includes('\0')) return null;
    const parts = normalized.split('/');
    if (parts.some((p) => p === '..' || p === '.' || /^[a-zA-Z]:$/.test(p))) return null;
    return parts.filter(Boolean).join('/');
}

function mimeForName(name: string): string | undefined {
    const ext = fileExtension(name);
    const map: Record<string, string> = {
        png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
        mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav',
        pdf: 'application/pdf', txt: 'text/plain', json: 'application/json', csv: 'text/csv',
    };
    return map[ext];
}

const ArchivePreview: React.FC<ArchivePreviewProps> = ({ file, archiveName }) => {
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [entries, setEntries] = useState<ZipEntry[]>([]);
    const [zip, setZip] = useState<JSZip | null>(null);
    const [cwd, setCwd] = useState('');
    const [active, setActive] = useState<{ name: string; blob: Blob } | null>(null);
    const [extracting, setExtracting] = useState(false);
    const errorTimerRef = useRef<number | null>(null);

    useEffect(() => {
        return () => {
            if (errorTimerRef.current !== null) window.clearTimeout(errorTimerRef.current);
        };
    }, []);

    useEffect(() => {
        const ac = new AbortController();
        const load = async () => {
            setLoading(true);
            setError(null);
            setActive(null);
            setCwd('');
            try {
                const data = await fetchPreviewBytes({
                    source: file,
                    maxBytes: MAX_ARCHIVE_BYTES,
                    signal: ac.signal,
                });
                if (ac.signal.aborted) return;

                const loaded = await JSZip.loadAsync(data);
                const listed: ZipEntry[] = [];
                let count = 0;
                let totalUncompressed = 0;
                for (const [rawPath, entry] of Object.entries(loaded.files)) {
                    count++;
                    if (count > MAX_ENTRIES) {
                        throw new Error(`Archive has too many entries (max ${MAX_ENTRIES})`);
                    }
                    const path = sanitizeZipPath(rawPath);
                    if (!path) continue;
                    const name = path.split('/').pop() || path;
                    const size = (entry as any)._data?.uncompressedSize ?? 0;
                    if (!entry.dir && typeof size === 'number' && size > 0) {
                        totalUncompressed += size;
                        if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED) {
                            throw new Error(
                                `Archive uncompressed size exceeds safe limit (${formatBytes(MAX_TOTAL_UNCOMPRESSED)})`
                            );
                        }
                    }
                    listed.push({
                        path,
                        rawPath,
                        name,
                        size,
                        isDirectory: entry.dir || path.endsWith('/'),
                    });
                }
                if (ac.signal.aborted) return;
                setZip(loaded);
                setEntries(listed.filter((e) => !e.isDirectory || e.path.endsWith('/')));
            } catch (e: any) {
                if (!ac.signal.aborted) setError(e?.message || 'Failed to open archive');
            } finally {
                if (!ac.signal.aborted) setLoading(false);
            }
        };
        void load();
        return () => { ac.abort(); };
    }, [file]);

    const visible = useMemo(() => {
        const prefix = cwd ? `${cwd}/` : '';
        const rows: ZipEntry[] = [];
        const folders = new Map<string, ZipEntry>();

        for (const e of entries) {
            if (e.isDirectory) continue;
            if (cwd) {
                if (!e.path.startsWith(prefix)) continue;
                const rest = e.path.slice(prefix.length);
                if (!rest || rest.includes('/')) {
                    const top = rest.split('/')[0];
                    if (top && !folders.has(top)) {
                        folders.set(top, {
                            path: `${cwd}/${top}`,
                            rawPath: `${cwd}/${top}/`,
                            name: top,
                            size: 0,
                            isDirectory: true,
                        });
                    }
                    continue;
                }
                rows.push(e);
            } else {
                if (e.path.includes('/')) {
                    const top = e.path.split('/')[0];
                    if (!folders.has(top)) {
                        folders.set(top, { path: top, rawPath: `${top}/`, name: top, size: 0, isDirectory: true });
                    }
                    continue;
                }
                rows.push(e);
            }
        }

        return [
            ...[...folders.values()].sort((a, b) => a.name.localeCompare(b.name)),
            ...rows.sort((a, b) => a.name.localeCompare(b.name)),
        ];
    }, [entries, cwd]);

    const openEntry = async (entry: ZipEntry) => {
        if (!zip || entry.isDirectory) {
            setCwd(entry.path.replace(/\/$/, ''));
            return;
        }
        const kind = getPreviewKind(entry.name);
        if (kind === 'restricted' || kind === 'archive' || kind === 'unknown' || kind === 'html') {
            setError(
                kind === 'restricted' || kind === 'html'
                    ? 'This file type cannot be previewed inside archives for security reasons.'
                    : kind === 'archive'
                        ? 'Nested archives are not opened in preview.'
                        : 'No preview available for this file type.'
            );
            if (errorTimerRef.current !== null) window.clearTimeout(errorTimerRef.current);
            errorTimerRef.current = window.setTimeout(() => setError(null), 3500);
            return;
        }
        setExtracting(true);
        try {
            const zEntry = zip.file(entry.rawPath) || zip.file(entry.path);
            if (!zEntry) throw new Error('Entry not found');
            const uSize = (zEntry as any)._data?.uncompressedSize;
            if (typeof uSize === 'number' && uSize > MAX_ENTRY_UNCOMPRESSED) {
                throw new Error(`File is too large to extract (max ${formatBytes(MAX_ENTRY_UNCOMPRESSED)})`);
            }
            const rawBytes = await readZipEntryBytesBounded(zEntry, MAX_ENTRY_UNCOMPRESSED);
            const typed = new Blob([new Uint8Array(rawBytes)], {
                type: mimeForName(entry.name) || 'application/octet-stream',
            });
            setActive({ name: entry.name, blob: typed });
            setError(null);
        } catch (e: any) {
            if (e instanceof ZipInflateLimitError) {
                setError(`File is too large to extract (max ${formatBytes(MAX_ENTRY_UNCOMPRESSED)})`);
            } else {
                setError(e?.message || 'Could not extract file');
            }
        } finally {
            setExtracting(false);
        }
    };

    const renderNested = () => {
        if (!active) return null;
        const kind = getPreviewKind(active.name, active.blob.type);
        switch (kind) {
            case 'image': return <ImagePreview file={active.blob} />;
            case 'video': return <VideoPreview file={active.blob} />;
            case 'audio': return <AudioPreview file={active.blob} />;
            case 'pdf': return <PDFPreview file={active.blob} />;
            case 'excel': return <ExcelPreview file={active.blob} fileName={active.name} />;
            case 'word': return <WordPreview file={active.blob} fileName={active.name} />;
            case 'powerpoint': return <PowerPointPreview file={active.blob} fileName={active.name} />;
            case 'text': return <TextPreview file={active.blob} fileName={active.name} />;
            case 'restricted':
                return (
                    <div className="flex h-full flex-col items-center justify-center text-neutral-400">
                        <ShieldAlert className="mb-3 h-12 w-12 text-orange-500 opacity-80" />
                        <p>Preview restricted for this file type.</p>
                    </div>
                );
            default:
                return (
                    <div className="flex h-full flex-col items-center justify-center text-neutral-400">
                        <FileIcon className="mb-3 h-12 w-12 opacity-50" />
                        <p>No preview available.</p>
                    </div>
                );
        }
    };

    if (loading) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-neutral-400">
                <Loader2 className="h-8 w-8 animate-spin text-primary-400" />
                <p className="text-sm">Opening archive…</p>
            </div>
        );
    }

    if (error && !zip) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-neutral-400">
                <AlertTriangle className="h-12 w-12 text-amber-500" />
                <p className="text-center text-white">{error}</p>
                <p className="text-center text-xs text-neutral-500">Download the archive to open it locally.</p>
            </div>
        );
    }

    if (active) {
        return (
            <div className="flex h-full w-full flex-col gap-2">
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={() => setActive(null)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-neutral-200 transition hover:border-neutral-500 hover:text-white"
                    >
                        <ArrowLeft className="h-4 w-4" /> Back to archive
                    </button>
                    <span className="truncate text-sm text-neutral-400">{active.name}</span>
                </div>
                <div className="min-h-0 flex-1">{renderNested()}</div>
            </div>
        );
    }

    const crumbs = cwd ? cwd.split('/') : [];

    return (
        <div className="flex h-full w-full flex-col overflow-hidden rounded-xl border border-neutral-800 bg-neutral-950/80">
            <div className="flex items-center gap-2 border-b border-neutral-800 px-3 py-2.5 md:px-4">
                <Archive className="h-4 w-4 shrink-0 text-primary-400" />
                <div className="min-w-0 flex-1 truncate text-sm text-neutral-300">
                    <button type="button" className="hover:text-white" onClick={() => setCwd('')}>
                        {archiveName}
                    </button>
                    {crumbs.map((seg, i) => {
                        const path = crumbs.slice(0, i + 1).join('/');
                        return (
                            <span key={path}>
                                <span className="text-neutral-600"> / </span>
                                <button type="button" className="hover:text-white" onClick={() => setCwd(path)}>
                                    {seg}
                                </button>
                            </span>
                        );
                    })}
                </div>
                {extracting && <Loader2 className="h-4 w-4 animate-spin text-primary-400" />}
            </div>
            {error && (
                <div className="border-b border-amber-900/50 bg-amber-950/40 px-3 py-2 text-xs text-amber-200">
                    {error}
                </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto" role="list">
                {cwd && (
                    <button
                        type="button"
                        role="listitem"
                        onClick={() => setCwd(cwd.includes('/') ? cwd.slice(0, cwd.lastIndexOf('/')) : '')}
                        className="flex w-full items-center gap-3 border-b border-neutral-800 px-3 py-2.5 text-left text-sm text-neutral-400 hover:bg-neutral-900 md:px-4"
                    >
                        <ArrowLeft className="h-4 w-4" /> Parent folder
                    </button>
                )}
                {visible.length === 0 && (
                    <p className="px-4 py-10 text-center text-sm text-neutral-500">This folder is empty.</p>
                )}
                {visible.map((entry) => {
                    const kind = entry.isDirectory ? 'folder' : getPreviewKind(entry.name);
                    const previewable = !entry.isDirectory && !['restricted', 'archive', 'unknown', 'html'].includes(kind);
                    return (
                        <button
                            key={entry.path}
                            type="button"
                            role="listitem"
                            onClick={() => void openEntry(entry)}
                            className="flex w-full items-center gap-3 border-b border-neutral-800 px-3 py-2.5 text-left last:border-0 hover:bg-neutral-900 md:px-4"
                        >
                            {entry.isDirectory ? (
                                <Folder className="h-4 w-4 shrink-0 text-primary-300" />
                            ) : (
                                <FileIcon className="h-4 w-4 shrink-0 text-neutral-500" />
                            )}
                            <span className="min-w-0 flex-1">
                                <span className={`block truncate text-sm ${entry.isDirectory ? 'font-medium text-primary-200' : 'text-white'}`}>
                                    {entry.name}
                                </span>
                                {!entry.isDirectory && (
                                    <span className="block text-xs text-neutral-500">
                                        {entry.size > 0 ? formatBytes(entry.size) : '—'}
                                        {!previewable && ' · list only'}
                                    </span>
                                )}
                            </span>
                        </button>
                    );
                })}
            </div>
            <p className="border-t border-neutral-800 px-3 py-2 text-[10px] text-neutral-600 md:px-4">
                Safe preview: zip only, size/entry limits, no nested archives, no HTML/SVG.
            </p>
        </div>
    );
};

export default ArchivePreview;
