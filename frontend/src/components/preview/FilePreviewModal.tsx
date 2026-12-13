import React, { useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { X, Download, FileText, ShieldAlert, ChevronLeft, ChevronRight } from 'lucide-react';

import { getPreviewKind } from '../../lib/previewFileType';
import { tryConsumePreviewEscape } from '../../lib/preview/previewEscape';
import {
    LazyImagePreview,
    LazyVideoPreview,
    LazyAudioPreview,
    LazyTextPreview,
    LazyPDFPreview,
    LazyExcelPreview,
    LazyWordPreview,
    LazyPowerPointPreview,
    LazyArchivePreview,
    LazyHtmlPreview,
} from './lazyViewers';

export interface FilePreviewProps {
    file: File | Blob | string;
    name: string;
    type?: string;
    /** Known byte size from listing — used to refuse oversized downloads before fetch. */
    sizeBytes?: number;
    subtitle?: string;
    itemsCount?: number;
    currentIndex?: number;
    onNavigateIndex?: (index: number) => void;
    onClose: () => void;
}

function stripInlineParam(rawUrl: string): string {
    try {
        const parsed = new URL(rawUrl, window.location.origin);
        parsed.searchParams.delete('inline');
        parsed.searchParams.delete('preview');
        return rawUrl.startsWith('http://') || rawUrl.startsWith('https://')
            ? parsed.toString()
            : `${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch {
        return rawUrl;
    }
}

const FilePreviewModal: React.FC<FilePreviewProps> = ({
    file,
    name,
    type,
    sizeBytes,
    subtitle,
    itemsCount,
    currentIndex,
    onNavigateIndex,
    onClose,
}) => {
    const modalRef = useRef<HTMLDivElement>(null);
    const touchStartX = useRef<number | null>(null);
    const hasNav = typeof currentIndex === 'number' && typeof itemsCount === 'number' && itemsCount > 1 && !!onNavigateIndex;

    useEffect(() => {
        document.body.style.overflow = 'hidden';
        if (modalRef.current) modalRef.current.focus();

        const targetOwnsKeys = (t: EventTarget | null) => {
            const el = t as HTMLElement | null;
            if (!el?.closest) return false;
            if (el.closest('input, textarea, select, [contenteditable="true"]')) return true;
            if (el.closest('[data-preview-owns-keys]')) return true;
            return false;
        };

        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                // Excel recalc (and similar) may consume Esc in stages before close.
                if (tryConsumePreviewEscape()) return;
                onClose();
                return;
            }
            // Don't steal arrows from spreadsheet / formula bar / form fields.
            if (targetOwnsKeys(e.target)) return;
            if (hasNav && e.key === 'ArrowLeft') {
                e.preventDefault();
                onNavigateIndex!(currentIndex! - 1);
            } else if (hasNav && e.key === 'ArrowRight') {
                e.preventDefault();
                onNavigateIndex!(currentIndex! + 1);
            }
        };

        window.addEventListener('keydown', handleKeyDown, { capture: true });
        return () => {
            document.body.style.overflow = 'unset';
            window.removeEventListener('keydown', handleKeyDown, { capture: true });
        };
    }, [onClose, hasNav, currentIndex, onNavigateIndex]);

    const fileType = getPreviewKind(name, type);
    const activeKey = typeof file === 'string' ? file : `${name}-${currentIndex ?? 0}`;

    const handleDownload = () => {
        const link = document.createElement('a');
        let objectUrl: string | null = null;
        if (typeof file === 'string') {
            link.href = stripInlineParam(file);
        } else {
            objectUrl = URL.createObjectURL(file);
            link.href = objectUrl;
        }
        link.download = name;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        if (objectUrl) {
            window.setTimeout(() => URL.revokeObjectURL(objectUrl!), 1000);
        }
    };

    const renderPreview = () => {
        switch (fileType) {
            case 'restricted':
                return (
                    <div className="flex h-full flex-col items-center justify-center text-neutral-400">
                        <ShieldAlert className="mb-4 h-16 w-16 text-orange-500 opacity-80" />
                        <h3 className="mb-2 text-lg font-medium text-white">Preview Restricted</h3>
                        <p className="max-w-md px-4 text-center">This file type is not supported for previews due to security reasons.</p>
                        <p className="mt-4 text-sm opacity-50">Please download the file to view it.</p>
                        <button
                            type="button"
                            onClick={handleDownload}
                            className="mt-6 inline-flex items-center gap-2 rounded-lg border border-neutral-700 px-4 py-2 text-sm font-semibold text-white hover:bg-neutral-800"
                        >
                            <Download className="h-4 w-4" aria-hidden />
                            Download file
                        </button>
                    </div>
                );
            case 'html':
                return <LazyHtmlPreview key={activeKey} file={file} />;
            case 'image':
                return <LazyImagePreview key={activeKey} file={file} />;
            case 'video':
                return <LazyVideoPreview key={activeKey} file={file} />;
            case 'audio':
                return <LazyAudioPreview key={activeKey} file={file} />;
            case 'pdf':
                return <LazyPDFPreview key={activeKey} file={file} />;
            case 'excel':
                return (
                    <LazyExcelPreview
                        key={activeKey}
                        file={file}
                        fileName={name}
                        knownSizeBytes={sizeBytes}
                        onDownload={handleDownload}
                    />
                );
            case 'word':
                return (
                    <LazyWordPreview
                        key={activeKey}
                        file={file}
                        fileName={name}
                        knownSizeBytes={sizeBytes}
                        onDownload={handleDownload}
                    />
                );
            case 'powerpoint':
                return (
                    <LazyPowerPointPreview
                        key={activeKey}
                        file={file}
                        fileName={name}
                        knownSizeBytes={sizeBytes}
                        onDownload={handleDownload}
                    />
                );
            case 'text':
                return <LazyTextPreview key={activeKey} file={file} fileName={name} />;
            case 'archive':
                return <LazyArchivePreview key={activeKey} file={file} archiveName={name} />;
            default:
                return (
                    <div className="flex h-full flex-col items-center justify-center text-neutral-400">
                        <FileText className="mb-4 h-16 w-16 opacity-50" />
                        <p>No preview available for this file type.</p>
                        <p className="mt-2 text-sm">.{name.split('.').pop()}</p>
                        <button
                            type="button"
                            onClick={handleDownload}
                            className="mt-6 inline-flex items-center gap-2 rounded-lg border border-neutral-700 px-4 py-2 text-sm font-semibold text-white hover:bg-neutral-800"
                        >
                            <Download className="h-4 w-4" aria-hidden />
                            Download file
                        </button>
                    </div>
                );
        }
    };

    return (
        <motion.div
            initial={{ opacity: 0, scale: 0.98, backdropFilter: 'blur(0px)' }}
            animate={{ opacity: 1, scale: 1, backdropFilter: 'blur(12px)' }}
            exit={{ opacity: 0, scale: 0.98, backdropFilter: 'blur(0px)' }}
            transition={{ duration: 0.2, ease: 'easeInOut' }}
            ref={modalRef}
            tabIndex={-1}
            className="fixed inset-0 z-[10000] flex flex-col bg-black/85 outline-none"
            onClick={onClose}
        >
            <motion.div
                initial={{ y: -20, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: -20, opacity: 0 }}
                transition={{ delay: 0.05 }}
                onClick={(e) => e.stopPropagation()}
                className="flex items-center justify-between gap-3 border-b border-neutral-800 bg-[#0b0c0d]/90 px-4 py-3 backdrop-blur-md"
            >
                <div className="flex min-w-0 items-center gap-3">
                    <div className="shrink-0 rounded-lg bg-primary/20 p-2">
                        <FileText className="h-5 w-5 text-primary-300" />
                    </div>
                    <div className="min-w-0">
                        <h2 className="max-w-[55vw] truncate font-medium text-white md:max-w-xl">{name}</h2>
                        {subtitle && (
                            <p className="truncate text-xs text-neutral-400">{subtitle}</p>
                        )}
                    </div>
                    {hasNav && (
                        <span className="hidden shrink-0 rounded-full border border-neutral-800 bg-[#151719] px-2.5 py-0.5 text-xs font-medium text-neutral-300 sm:inline-flex">
                            {currentIndex! + 1} / {itemsCount}
                        </span>
                    )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                    <button
                        type="button"
                        onClick={handleDownload}
                        className="group rounded-lg p-2 text-neutral-400 transition hover:bg-white/10 hover:text-white"
                        title="Download"
                        aria-label="Download"
                    >
                        <Download className="h-5 w-5 transition-transform group-hover:scale-110" />
                    </button>
                    <button
                        type="button"
                        onClick={onClose}
                        className="rounded-lg p-2 text-neutral-400 transition hover:bg-red-500/20 hover:text-red-400"
                        title="Close"
                        aria-label="Close"
                    >
                        <X className="h-6 w-6" />
                    </button>
                </div>
            </motion.div>

            <div
                className="relative flex flex-1 items-center justify-center overflow-hidden p-3 md:p-8"
                onTouchStart={(e) => {
                    if (!hasNav || e.touches.length !== 1) return;
                    const t = e.target as HTMLElement | null;
                    if (t?.closest?.('[data-preview-owns-keys], input, textarea, select')) {
                        touchStartX.current = null;
                        return;
                    }
                    touchStartX.current = e.touches[0].clientX;
                }}
                onTouchEnd={(e) => {
                    if (!hasNav || touchStartX.current === null || e.changedTouches.length !== 1) return;
                    const t = e.target as HTMLElement | null;
                    if (t?.closest?.('[data-preview-owns-keys], input, textarea, select')) {
                        touchStartX.current = null;
                        return;
                    }
                    const dx = e.changedTouches[0].clientX - touchStartX.current;
                    touchStartX.current = null;
                    if (Math.abs(dx) > 64) {
                        onNavigateIndex!(dx > 0 ? currentIndex! - 1 : currentIndex! + 1);
                    }
                }}
            >
                {hasNav && (
                    <>
                        <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); onNavigateIndex!(currentIndex! - 1); }}
                            aria-label="Previous item"
                            title="Previous (←)"
                            className="absolute left-3 top-1/2 z-30 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-[#151719]/85 text-white shadow-xl backdrop-blur-md transition hover:border-primary-400/50 hover:bg-[#1d2023] md:left-6 md:h-12 md:w-12"
                        >
                            <ChevronLeft className="h-6 w-6" />
                        </button>
                        <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); onNavigateIndex!(currentIndex! + 1); }}
                            aria-label="Next item"
                            title="Next (→)"
                            className="absolute right-3 top-1/2 z-30 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-[#151719]/85 text-white shadow-xl backdrop-blur-md transition hover:border-primary-400/50 hover:bg-[#1d2023] md:right-6 md:h-12 md:w-12"
                        >
                            <ChevronRight className="h-6 w-6" />
                        </button>
                    </>
                )}

                <motion.div
                    initial={{ scale: 0.95, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.95, opacity: 0 }}
                    transition={{ delay: 0.08 }}
                    onClick={(e) => e.stopPropagation()}
                    className="relative z-10 mx-auto h-full w-full max-w-6xl shadow-2xl"
                >
                    {renderPreview()}
                </motion.div>
            </div>
        </motion.div>
    );
};

export default FilePreviewModal;
