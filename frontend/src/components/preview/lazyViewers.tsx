import React, { Suspense, lazy, type ComponentType } from 'react';
import { PreviewLoading } from './PreviewStatus';

/** Each viewer is its own async chunk — Office/WASM must not inflate the initial bundle. */
const ImagePreview = lazy(() => import('./ImagePreview'));
const VideoPreview = lazy(() => import('./VideoPreview'));
const AudioPreview = lazy(() => import('./AudioPreview'));
const TextPreview = lazy(() => import('./TextPreview'));
const PDFPreview = lazy(() => import('./PDFPreview'));
const ExcelPreview = lazy(() => import('./ExcelPreview'));
const WordPreview = lazy(() => import('./WordPreview'));
const PowerPointPreview = lazy(() => import('./PowerPointPreview'));
const ArchivePreview = lazy(() => import('./ArchivePreview'));
const HtmlPreview = lazy(() => import('./HtmlPreview'));

function wrap<P extends object>(Comp: ComponentType<P>) {
    return function LazyPreview(props: P) {
        return (
            <Suspense fallback={<PreviewLoading />}>
                <Comp {...props} />
            </Suspense>
        );
    };
}

export const LazyImagePreview = wrap(ImagePreview);
export const LazyVideoPreview = wrap(VideoPreview);
export const LazyAudioPreview = wrap(AudioPreview);
export const LazyTextPreview = wrap(TextPreview);
export const LazyPDFPreview = wrap(PDFPreview);
export const LazyExcelPreview = wrap(ExcelPreview);
export const LazyWordPreview = wrap(WordPreview);
export const LazyPowerPointPreview = wrap(PowerPointPreview);
export const LazyArchivePreview = wrap(ArchivePreview);
export const LazyHtmlPreview = wrap(HtmlPreview);
