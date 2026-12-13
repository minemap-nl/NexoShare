/**
 * Documented DOM fallback for DOCX — **not wired** into production WordPreview.
 * Kept for spike / emergency switch. Always set `renderAltChunks: false` (srcdoc
 * iframes without sandbox can execute scripts in older/default docx-preview).
 */
import type { PreviewEngine, PreviewEngineControls } from '../types';

export const DOCX_PREVIEW_FALLBACK_ENABLED = false;

export async function mountDocxPreviewFallback(
    container: HTMLElement,
    bytes: ArrayBuffer,
    signal?: AbortSignal
): Promise<PreviewEngineControls> {
    if (!DOCX_PREVIEW_FALLBACK_ENABLED) {
        throw new Error('docx-preview fallback is disabled (DOCX_PREVIEW_FALLBACK_ENABLED=false)');
    }
    const { renderAsync } = await import('docx-preview');
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    container.replaceChildren();
    const host = document.createElement('div');
    host.style.height = '100%';
    host.style.overflow = 'auto';
    host.style.background = '#fff';
    container.appendChild(host);
    await renderAsync(bytes, host, undefined, {
        inWrapper: true,
        breakPages: true,
        renderHeaders: true,
        renderFooters: true,
        renderAltChunks: false,
    });
    return { destroy: () => container.replaceChildren() };
}

export const wordDocxPreviewEngine: PreviewEngine = {
    id: 'word-docx-preview-fallback',
    kind: 'word',
    async mount({ container, bytes, signal }) {
        return mountDocxPreviewFallback(container, bytes, signal);
    },
};
