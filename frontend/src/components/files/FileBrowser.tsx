import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import {
    Folder, File as FileIcon, ChevronRight, Plus, Eye, Trash2, MoreVertical, Pencil, X, XCircle, Download,
} from 'lucide-react';
import { formatBytes } from '../../lib/format';
import { Checkbox } from '../ui/Checkbox';

export type FileBrowserItem = {
    id: string;
    name: string;
    isDirectory: boolean;
    size?: number;
    /** Full virtual path, '/'-separated, relative to the share root (no leading slash). */
    path: string;
    uploadProgress?: number;
    cancelled?: boolean;
    /** Optional precomputed values for folders (e.g. from the server). */
    childCount?: number;
    childSize?: number;
};

export type FileBrowserMode = 'staging' | 'readonly' | 'manage';

export type FileBrowserProps<T extends FileBrowserItem = FileBrowserItem> = {
    /** Flat list: files with full paths, optionally with explicit directory items. */
    items: T[];
    mode?: FileBrowserMode;
    /** '' = root */
    currentPath: string;
    onNavigate: (path: string) => void;
    onPreview?: (item: T) => void;
    onDownload?: (item: T) => void;
    onDelete?: (item: T) => void;
    onRename?: (item: T, newName: string) => void;
    onCreateFolder?: (name: string) => void;
    selectedIds?: Set<string>;
    onToggleSelect?: (id: string) => void;
    uploading?: boolean;
    className?: string;
};

type Row<T extends FileBrowserItem> = {
    key: string;
    /** Original item when one exists; null for folders that are only implied by file paths. */
    item: T | null;
    name: string;
    path: string;
    isDirectory: boolean;
    size?: number;
    uploadProgress?: number;
    cancelled?: boolean;
    fileCount: number;
    totalSize: number;
};

const normalize = (p: string) => p.replace(/^\/+|\/+$/g, '');

function pluralFiles(n: number) {
    return n === 1 ? '1 file' : `${n} files`;
}

function buildRows<T extends FileBrowserItem>(items: T[], currentPath: string): Row<T>[] {
    const base = normalize(currentPath);
    const prefix = base ? `${base}/` : '';
    const folders = new Map<string, Row<T>>();
    const files: Row<T>[] = [];

    for (const item of items) {
        const path = normalize(item.path);
        if (!path || (prefix && !path.startsWith(prefix))) continue;
        const rel = path.slice(prefix.length);
        if (!rel) continue; // the current folder itself
        const slash = rel.indexOf('/');

        if (slash === -1 && !item.isDirectory) {
            files.push({
                key: item.id,
                item,
                name: item.name,
                path,
                isDirectory: false,
                size: item.size,
                uploadProgress: item.uploadProgress,
                cancelled: item.cancelled,
                fileCount: 0,
                totalSize: 0,
            });
            continue;
        }

        const folderName = slash === -1 ? rel : rel.slice(0, slash);
        const folderPath = `${prefix}${folderName}`;
        let row = folders.get(folderName);
        if (!row) {
            row = {
                key: `dir:${folderPath}`,
                item: null,
                name: folderName,
                path: folderPath,
                isDirectory: true,
                fileCount: 0,
                totalSize: 0,
            };
            folders.set(folderName, row);
        }
        if (slash === -1 && item.isDirectory) {
            row.item = item;
            row.key = item.id;
            if (item.childCount !== undefined) row.fileCount = item.childCount;
            if (item.childSize !== undefined) row.totalSize = item.childSize;
        }
    }

    // Aggregate child counts / sizes for folders without explicit (server-provided) numbers.
    for (const item of items) {
        if (item.isDirectory) continue;
        const path = normalize(item.path);
        if (!path.startsWith(prefix)) continue;
        const rel = path.slice(prefix.length);
        const slash = rel.indexOf('/');
        if (slash === -1) continue;
        const row = folders.get(rel.slice(0, slash));
        if (!row) continue;
        if (row.item?.childCount === undefined) row.fileCount += 1;
        if (row.item?.childSize === undefined) row.totalSize += item.size ?? 0;
    }

    const byName = (a: Row<T>, b: Row<T>) =>
        a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    return [...[...folders.values()].sort(byName), ...files.sort(byName)];
}

function ProgressRing({ value }: { value: number }) {
    return (
        <svg className="h-5 w-5 -rotate-90" viewBox="0 0 36 36" aria-label={`${value}% uploaded`}>
            <circle cx="18" cy="18" r="15" fill="none" stroke="#262626" strokeWidth="4" />
            <circle
                cx="18" cy="18" r="15" fill="none" stroke="#14b8a6" strokeWidth="4" strokeLinecap="round"
                pathLength={100} strokeDasharray="100" strokeDashoffset={100 - value}
                className="transition-[stroke-dashoffset] duration-200 motion-reduce:transition-none"
            />
        </svg>
    );
}

export function FileBrowser<T extends FileBrowserItem = FileBrowserItem>({
    items,
    mode = 'readonly',
    currentPath,
    onNavigate,
    onPreview,
    onDownload,
    onDelete,
    onRename,
    onCreateFolder,
    selectedIds,
    onToggleSelect,
    uploading = false,
    className = '',
}: FileBrowserProps<T>) {
    const base = normalize(currentPath);
    const editable = mode !== 'readonly';
    const canCreate = editable && !!onCreateFolder;
    const canDelete = editable && !!onDelete;
    const canRename = editable && !!onRename;
    const selectable = !!onToggleSelect && !!selectedIds;

    const [menuKey, setMenuKey] = useState<string | null>(null);
    const [renamingKey, setRenamingKey] = useState<string | null>(null);
    const [draft, setDraft] = useState('');
    const [creating, setCreating] = useState(false);
    const [newName, setNewName] = useState('');
    const rootRef = useRef<HTMLDivElement>(null);

    const rows = useMemo(() => buildRows(items, base), [items, base]);

    // Progressive disclosure: only show the breadcrumb bar when there is hierarchy (or it can be created).
    const hasHierarchy = useMemo(
        () => !!base || items.some(i => i.isDirectory || normalize(i.path).includes('/')),
        [items, base],
    );
    const showBreadcrumb = hasHierarchy || canCreate;

    const segments = base ? base.split('/') : [];

    useEffect(() => {
        if (!menuKey) return;
        const close = (e: PointerEvent) => {
            if (!(e.target instanceof Element) || !e.target.closest('[data-fb-menu]')) setMenuKey(null);
        };
        document.addEventListener('pointerdown', close);
        return () => document.removeEventListener('pointerdown', close);
    }, [menuKey]);

    // Leaving a folder cancels any inline editing.
    useEffect(() => {
        setCreating(false);
        setNewName('');
        setRenamingKey(null);
        setMenuKey(null);
    }, [base]);

    const commitCreate = () => {
        const name = newName.trim();
        if (name && !/[\\/]/.test(name) && name !== '.' && name !== '..') onCreateFolder?.(name);
        setCreating(false);
        setNewName('');
    };

    const commitRename = (row: Row<T>) => {
        const name = draft.trim();
        if (row.item && name && name !== row.name && !/[\\/]/.test(name) && name !== '.' && name !== '..') {
            onRename?.(row.item, name);
        }
        setRenamingKey(null);
    };

    const inputKeys = (onEnter: () => void, onEscape: () => void) => (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') { e.preventDefault(); onEnter(); }
        else if (e.key === 'Escape') { e.stopPropagation(); onEscape(); }
    };

    const handleOpen = (row: Row<T>) => {
        if (row.isDirectory) onNavigate(row.path);
        else if (row.item && onPreview) onPreview(row.item);
    };

    const iconBtn =
        'p-2 rounded-lg text-neutral-500 transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary-400';

    return (
        <div ref={rootRef} className={`bg-neutral-900 text-white ${className}`}>
            {showBreadcrumb && (
                <div className="flex items-center justify-between gap-3 border-b border-neutral-800 px-3 py-2 md:px-4">
                    <nav aria-label="Folder path" className="flex min-w-0 items-center overflow-x-auto text-sm [scrollbar-width:none]">
                        <button
                            type="button"
                            onClick={() => onNavigate('')}
                            disabled={!base}
                            className={`shrink-0 rounded px-1 py-0.5 transition-colors duration-150 motion-reduce:transition-none ${base ? 'text-neutral-400 hover:text-white' : 'font-medium text-white'}`}
                        >
                            All files
                        </button>
                        {segments.map((seg, i) => {
                            const path = segments.slice(0, i + 1).join('/');
                            const last = i === segments.length - 1;
                            return (
                                <span key={path} className="flex shrink-0 items-center">
                                    <ChevronRight className="mx-0.5 h-3.5 w-3.5 text-neutral-600" aria-hidden />
                                    <button
                                        type="button"
                                        onClick={() => onNavigate(path)}
                                        disabled={last}
                                        aria-current={last ? 'page' : undefined}
                                        className={`max-w-[10rem] truncate rounded px-1 py-0.5 transition-colors duration-150 motion-reduce:transition-none ${last ? 'font-medium text-white' : 'text-neutral-400 hover:text-white'}`}
                                    >
                                        {seg}
                                    </button>
                                </span>
                            );
                        })}
                    </nav>
                    {canCreate && (
                        <button
                            type="button"
                            onClick={() => { setCreating(true); setNewName(''); }}
                            disabled={uploading}
                            className="flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs text-neutral-400 transition-colors duration-150 hover:bg-neutral-800 hover:text-primary-300 disabled:opacity-50 motion-reduce:transition-none"
                        >
                            <Plus className="h-3.5 w-3.5" aria-hidden /> New folder
                        </button>
                    )}
                </div>
            )}

            <div
                className="max-h-[min(42vh,280px)] overflow-y-auto sm:max-h-[min(48vh,380px)] lg:max-h-[min(55vh,520px)] xl:max-h-[min(60vh,640px)]"
                role="list"
            >
                {creating && (
                    <div className="flex items-center gap-3 border-b border-neutral-800 px-3 py-2 md:px-4">
                        <Folder className="h-4 w-4 shrink-0 text-primary-300" aria-hidden />
                        <input
                            autoFocus
                            value={newName}
                            onChange={e => setNewName(e.target.value)}
                            onKeyDown={inputKeys(commitCreate, () => { setCreating(false); setNewName(''); })}
                            onBlur={commitCreate}
                            placeholder="Folder name"
                            aria-label="New folder name"
                            maxLength={255}
                            className="min-w-0 flex-1 border-b border-primary-400 bg-transparent py-0.5 text-sm text-white outline-none placeholder:text-neutral-600"
                        />
                    </div>
                )}

                {rows.length === 0 && !creating && (
                    <p className="px-4 py-8 text-center text-sm text-neutral-500">
                        {base ? 'This folder is empty.' : 'No files yet.'}
                    </p>
                )}

                {rows.map(row => {
                    const item = row.item;
                    const isFile = !row.isDirectory;
                    const renaming = renamingKey === row.key;
                    const menuOpen = menuKey === row.key;
                    const selected = !!item && !!selectedIds?.has(item.id);
                    const inProgress = row.uploadProgress !== undefined && row.uploadProgress > 0;
                    const showPreview = isFile && !!item && !!onPreview;
                    const showDownload = isFile && !!item && !!onDownload;
                    const showRename = canRename && !!item && !uploading;
                    const showDelete = canDelete && !!item;
                    const hasActions = showPreview || showDownload || showRename || showDelete;
                    const ext = row.name.includes('.') ? row.name.split('.').pop()!.slice(0, 4) : '';

                    const subtitle = row.isDirectory
                        ? row.fileCount === 0 ? 'Empty' : `${pluralFiles(row.fileCount)} · ${formatBytes(row.totalSize)}`
                        : row.size !== undefined ? formatBytes(row.size) : '';

                    return (
                        <div
                            key={row.key}
                            role="listitem"
                            className={`group relative flex items-center gap-1 border-b border-neutral-800 px-3 transition-colors duration-150 last:border-0 hover:bg-neutral-800/50 focus-within:bg-neutral-800/50 motion-reduce:transition-none md:px-4 ${selected ? 'bg-primary-950/30' : ''} ${row.cancelled ? 'opacity-50' : ''}`}
                        >
                            {selectable && item && (
                                <Checkbox
                                    checked={selected}
                                    onChange={() => onToggleSelect!(item.id)}
                                    className="mr-2 shrink-0"
                                />
                            )}

                            {renaming ? (
                                <div className="flex min-w-0 flex-1 items-center gap-3 py-2.5">
                                    {row.isDirectory
                                        ? <Folder className="h-4 w-4 shrink-0 text-primary-300" aria-hidden />
                                        : <FileIcon className="h-4 w-4 shrink-0 text-neutral-500" aria-hidden />}
                                    <input
                                        autoFocus
                                        value={draft}
                                        onChange={e => setDraft(e.target.value)}
                                        onFocus={e => e.currentTarget.select()}
                                        onKeyDown={inputKeys(() => commitRename(row), () => setRenamingKey(null))}
                                        onBlur={() => commitRename(row)}
                                        aria-label={`Rename ${row.name}`}
                                        maxLength={255}
                                        className="min-w-0 flex-1 border-b border-primary-400 bg-transparent py-0.5 text-sm text-white outline-none"
                                    />
                                </div>
                            ) : (
                                <button
                                    type="button"
                                    onClick={() => handleOpen(row)}
                                    disabled={!row.isDirectory && !showPreview}
                                    className={`flex min-w-0 flex-1 items-center gap-3 py-2.5 text-left focus-visible:outline-none ${row.isDirectory || showPreview ? 'cursor-pointer' : 'cursor-default'}`}
                                >
                                    <span className="flex h-6 w-6 shrink-0 items-center justify-center">
                                        {inProgress ? (
                                            <ProgressRing value={row.uploadProgress!} />
                                        ) : row.isDirectory ? (
                                            <Folder className="h-4 w-4 text-primary-300" aria-hidden />
                                        ) : ext ? (
                                            <span className="text-[10px] font-bold uppercase text-primary-300">{ext}</span>
                                        ) : (
                                            <FileIcon className="h-4 w-4 text-neutral-500" aria-hidden />
                                        )}
                                    </span>
                                    <span className="min-w-0 flex-1">
                                        <span className={`block truncate text-sm ${row.isDirectory ? 'font-medium text-primary-200' : 'text-white'}`}>
                                            {row.name}
                                        </span>
                                        {subtitle && <span className="block truncate text-xs text-neutral-500">{subtitle}</span>}
                                    </span>
                                    {row.isDirectory && (
                                        <ChevronRight className="h-4 w-4 shrink-0 text-neutral-700 transition-colors duration-150 group-hover:text-neutral-400 motion-reduce:transition-none" aria-hidden />
                                    )}
                                </button>
                            )}

                            {hasActions && !renaming && (
                                <>
                                    {/* Desktop: hover / focus reveal */}
                                    <div className="hidden shrink-0 items-center md:flex md:opacity-0 md:transition-opacity md:duration-150 md:group-hover:opacity-100 md:group-focus-within:opacity-100 motion-reduce:transition-none">
                                        {showPreview && (
                                            <button type="button" title="Preview" aria-label={`Preview ${row.name}`}
                                                onClick={() => onPreview!(item!)} className={`${iconBtn} hover:text-white`}>
                                                <Eye className="h-4 w-4" />
                                            </button>
                                        )}
                                        {showDownload && (
                                            <button type="button" title="Download" aria-label={`Download ${row.name}`}
                                                onClick={() => onDownload!(item!)} className={`${iconBtn} hover:text-white`}>
                                                <Download className="h-4 w-4" />
                                            </button>
                                        )}
                                        {showRename && (
                                            <button type="button" title="Rename" aria-label={`Rename ${row.name}`}
                                                onClick={() => { setDraft(row.name); setRenamingKey(row.key); }} className={`${iconBtn} hover:text-white`}>
                                                <Pencil className="h-4 w-4" />
                                            </button>
                                        )}
                                        {showDelete && (
                                            <button type="button"
                                                title={uploading ? 'Cancel' : 'Remove'}
                                                aria-label={`${uploading ? 'Cancel' : 'Remove'} ${row.name}`}
                                                onClick={() => onDelete!(item!)} className={`${iconBtn} hover:text-red-400`}>
                                                {row.cancelled ? <XCircle className="h-4 w-4 text-red-500" /> : uploading ? <X className="h-4 w-4" /> : <Trash2 className="h-4 w-4" />}
                                            </button>
                                        )}
                                    </div>

                                    {/* Mobile: always-visible overflow menu */}
                                    <div data-fb-menu className="md:hidden">
                                        <button type="button" aria-label={`Actions for ${row.name}`} aria-expanded={menuOpen}
                                            onClick={() => setMenuKey(menuOpen ? null : row.key)}
                                            className={`${iconBtn} hover:text-white`}>
                                            <MoreVertical className="h-4 w-4" />
                                        </button>
                                        {menuOpen && (
                                            <div className="absolute right-10 top-1/2 z-10 flex -translate-y-1/2 items-center rounded-lg border border-neutral-700 bg-neutral-800 p-0.5 shadow-lg">
                                                {showPreview && (
                                                    <button type="button" onClick={() => { setMenuKey(null); onPreview!(item!); }}
                                                        className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-neutral-200 active:bg-neutral-700">
                                                        <Eye className="h-3.5 w-3.5" /> Preview
                                                    </button>
                                                )}
                                                {showDownload && (
                                                    <button type="button" onClick={() => { setMenuKey(null); onDownload!(item!); }}
                                                        className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-neutral-200 active:bg-neutral-700">
                                                        <Download className="h-3.5 w-3.5" /> Download
                                                    </button>
                                                )}
                                                {showRename && (
                                                    <button type="button" onClick={() => { setMenuKey(null); setDraft(row.name); setRenamingKey(row.key); }}
                                                        className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-neutral-200 active:bg-neutral-700">
                                                        <Pencil className="h-3.5 w-3.5" /> Rename
                                                    </button>
                                                )}
                                                {showDelete && (
                                                    <button type="button" onClick={() => { setMenuKey(null); onDelete!(item!); }}
                                                        className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-red-400 active:bg-neutral-700">
                                                        {uploading ? <X className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}
                                                        {uploading ? 'Cancel' : 'Remove'}
                                                    </button>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                </>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
