import type { PreviewItem, PreviewOptions } from '../../types/ui';

/**
 * Resolve known byte size for preview caps before fetch.
 * Prefer current gallery/list item → options.sizeBytes → Blob.size.
 */
export function resolvePreviewKnownSize(
    file: File | Blob | string,
    options?: PreviewOptions
): number | undefined {
    const items = options?.items;
    if (items && items.length > 0) {
        const idx = Math.max(0, Math.min(options?.index ?? 0, items.length - 1));
        const fromItem = items[idx]?.sizeBytes;
        if (typeof fromItem === 'number' && Number.isFinite(fromItem)) return fromItem;
    }
    if (typeof options?.sizeBytes === 'number' && Number.isFinite(options.sizeBytes)) {
        return options.sizeBytes;
    }
    if (typeof file !== 'string' && typeof file.size === 'number' && Number.isFinite(file.size)) {
        return file.size;
    }
    return undefined;
}

/** When navigating preview items, re-resolve size for the target. */
export function resolvePreviewItemSize(item: PreviewItem): number | undefined {
    if (typeof item.sizeBytes === 'number' && Number.isFinite(item.sizeBytes)) return item.sizeBytes;
    if (typeof item.file !== 'string' && typeof item.file.size === 'number') return item.file.size;
    return undefined;
}
