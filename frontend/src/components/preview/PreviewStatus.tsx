import React from 'react';
import { Download, Loader2, AlertTriangle } from 'lucide-react';

type LoadingProps = {
    label?: string;
    /** 0–1 when known */
    progress?: number | null;
    /** Elapsed seconds since load started (show from 0). */
    elapsedSec?: number;
    onDownload?: () => void;
    downloadLabel?: string;
};

export function PreviewLoading({
    label = 'Loading preview…',
    progress,
    elapsedSec,
    onDownload,
    downloadLabel = 'Download file',
}: LoadingProps) {
    const pct =
        typeof progress === 'number' && Number.isFinite(progress)
            ? Math.max(0, Math.min(100, Math.round(progress * 100)))
            : null;
    return (
        <div className="flex h-full flex-col items-center justify-center gap-3 text-neutral-300">
            <Loader2 className="h-8 w-8 animate-spin text-primary-400" aria-hidden />
            <p className="text-sm">
                {label}
                {typeof elapsedSec === 'number' ? ` · ${elapsedSec}s` : ''}
            </p>
            {pct !== null && (
                <div className="w-48 max-w-[70vw]">
                    <div className="h-1.5 overflow-hidden rounded-full bg-neutral-800">
                        <div
                            className="h-full rounded-full bg-primary-400 transition-[width] duration-200"
                            style={{ width: `${pct}%` }}
                        />
                    </div>
                    <p className="mt-1 text-center text-xs text-neutral-500">{pct}%</p>
                </div>
            )}
            {onDownload && (
                <button
                    type="button"
                    onClick={onDownload}
                    className="mt-2 inline-flex items-center gap-2 rounded-lg border border-neutral-700 bg-neutral-900 px-4 py-2 text-sm font-semibold text-white transition hover:border-primary-400/40 hover:bg-neutral-800"
                >
                    <Download className="h-4 w-4" aria-hidden />
                    {downloadLabel}
                </button>
            )}
        </div>
    );
}

type ErrorProps = {
    message: string;
    onDownload?: () => void;
    downloadLabel?: string;
};

export function PreviewError({
    message,
    onDownload,
    downloadLabel = 'Download file',
}: ErrorProps) {
    return (
        <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center text-neutral-300">
            <AlertTriangle className="h-12 w-12 text-amber-500/90" aria-hidden />
            <p className="max-w-md text-sm text-neutral-200">{message}</p>
            {onDownload && (
                <button
                    type="button"
                    onClick={onDownload}
                    className="inline-flex items-center gap-2 rounded-lg border border-neutral-700 bg-neutral-900 px-4 py-2 text-sm font-semibold text-white transition hover:border-primary-400/40 hover:bg-neutral-800"
                >
                    <Download className="h-4 w-4" aria-hidden />
                    {downloadLabel}
                </button>
            )}
        </div>
    );
}
