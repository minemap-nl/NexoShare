import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';

export type MarqueeRect = {
    left: number;
    top: number;
    width: number;
    height: number;
};

export type RectBox = {
    left: number;
    top: number;
    right: number;
    bottom: number;
};

export function rectsIntersect(a: RectBox, b: RectBox): boolean {
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/**
 * Applies a single checkbox toggle or Shift+Click contiguous range selection.
 * Supports building multiple separate ranges: click A → Shift+click D selects A..D;
 * click G (new anchor) → Shift+click K adds G..K without losing A..D.
 */
export function applySelectionAction(
    prev: Set<string>,
    orderedIds: string[],
    anchorId: string | null,
    targetId: string,
    shiftKey: boolean
): { next: Set<string>; anchor: string } {
    const next = new Set(prev);
    if (shiftKey && anchorId) {
        const aIdx = orderedIds.indexOf(anchorId);
        const tIdx = orderedIds.indexOf(targetId);
        if (aIdx >= 0 && tIdx >= 0) {
            const start = Math.min(aIdx, tIdx);
            const end = Math.max(aIdx, tIdx);
            const shouldSelect = prev.has(anchorId) || !prev.has(targetId);
            for (let i = start; i <= end; i++) {
                if (shouldSelect) next.add(orderedIds[i]);
                else next.delete(orderedIds[i]);
            }
            return { next, anchor: anchorId };
        }
    }

    if (next.has(targetId)) next.delete(targetId);
    else next.add(targetId);
    return { next, anchor: targetId };
}

export type UseMultiSelectOptions = {
    orderedIds: string[];
    selectedIds: Set<string>;
    onSelectedIdsChange: React.Dispatch<React.SetStateAction<Set<string>>>;
    containerRef: React.RefObject<HTMLElement | null>;
    disabled?: boolean;
};

const DRAG_THRESHOLD_PX = 8;

/**
 * Shared multiselect controller for both Gallery and List views:
 * - Shift+Click contiguous range selection (additive across multiple ranges)
 * - Desktop rubber-band marquee drag-select (plain drag = fresh box, Shift/Ctrl+drag = add range)
 * - Ctrl/Cmd+A selects all visible items; Escape clears selection
 */
export function useMultiSelect({
    orderedIds,
    selectedIds,
    onSelectedIdsChange,
    containerRef,
    disabled = false,
}: UseMultiSelectOptions) {
    const anchorRef = useRef<string | null>(null);
    const didDragRef = useRef(false);
    const [marqueeRect, setMarqueeRect] = useState<MarqueeRect | null>(null);

    const orderedRef = useRef(orderedIds);
    orderedRef.current = orderedIds;
    const selectedRef = useRef(selectedIds);
    selectedRef.current = selectedIds;

    const toggleItem = useCallback(
        (id: string, shiftKey = false) => {
            onSelectedIdsChange((prev) => {
                const res = applySelectionAction(prev, orderedRef.current, anchorRef.current, id, shiftKey);
                anchorRef.current = res.anchor;
                return res.next;
            });
        },
        [onSelectedIdsChange]
    );

    const selectAll = useCallback(() => {
        onSelectedIdsChange((prev) => {
            const next = new Set(prev);
            for (const id of orderedRef.current) next.add(id);
            return next;
        });
    }, [onSelectedIdsChange]);

    const clearSelection = useCallback(() => {
        anchorRef.current = null;
        onSelectedIdsChange(new Set());
    }, [onSelectedIdsChange]);

    /** Returns true once if a marquee drag just completed (prevents mouseup from triggering a tile click). */
    const consumeRecentDrag = useCallback(() => {
        if (!didDragRef.current) return false;
        didDragRef.current = false;
        return true;
    }, []);

    // Keyboard shortcuts: Ctrl/Cmd+A to select all visible, Escape to clear selection.
    useEffect(() => {
        if (disabled) return;
        const onKeyDown = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement | null;
            const isEditable =
                !!target &&
                (target.tagName === 'INPUT' ||
                    target.tagName === 'TEXTAREA' ||
                    target.tagName === 'SELECT' ||
                    target.isContentEditable);
            if (isEditable) return;

            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
                if (orderedRef.current.length === 0) return;
                e.preventDefault();
                selectAll();
            } else if (e.key === 'Escape' && selectedRef.current.size > 0) {
                clearSelection();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [disabled, selectAll, clearSelection]);

    // Desktop rubber-band marquee drag-select.
    useEffect(() => {
        if (disabled) return;
        const container = containerRef.current;
        if (!container) return;

        let active = false;
        let dragging = false;
        let startX = 0;
        let startY = 0;
        let additive = false;
        let baseSelection = new Set<string>();
        let scrollRaf: number | null = null;
        let lastClientX = 0;
        let lastClientY = 0;

        const computeAndApply = (clientX: number, clientY: number) => {
            const left = Math.min(startX, clientX);
            const top = Math.min(startY, clientY);
            const right = Math.max(startX, clientX);
            const bottom = Math.max(startY, clientY);
            const width = right - left;
            const height = bottom - top;

            setMarqueeRect({ left, top, width, height });

            const box: RectBox = { left, top, right, bottom };
            const nodes = container.querySelectorAll<HTMLElement>('[data-select-id]');
            const next = new Set<string>(additive ? baseSelection : []);
            let lastHit: string | null = null;

            nodes.forEach((node) => {
                const id = node.dataset.selectId;
                if (!id) return;
                const r = node.getBoundingClientRect();
                if (r.width === 0 || r.height === 0) return;
                if (rectsIntersect(box, r)) {
                    next.add(id);
                    lastHit = id;
                }
            });

            if (lastHit) anchorRef.current = lastHit;
            onSelectedIdsChange(next);
        };

        const stopAutoScroll = () => {
            if (scrollRaf !== null) {
                cancelAnimationFrame(scrollRaf);
                scrollRaf = null;
            }
        };

        const tickAutoScroll = () => {
            if (!dragging) {
                stopAutoScroll();
                return;
            }
            const edge = 64;
            let dy = 0;
            if (lastClientY < edge) dy = -12;
            else if (lastClientY > window.innerHeight - edge) dy = 12;
            if (dy !== 0) {
                const before = window.scrollY;
                window.scrollBy(0, dy);
                const actualDy = window.scrollY - before;
                if (actualDy !== 0) {
                    startY -= actualDy;
                    computeAndApply(lastClientX, lastClientY);
                    scrollRaf = requestAnimationFrame(tickAutoScroll);
                } else {
                    scrollRaf = null;
                }
            } else {
                scrollRaf = null;
            }
        };

        const onPointerDown = (e: PointerEvent) => {
            if (e.button !== 0 || e.pointerType !== 'mouse') return;
            const target = e.target as HTMLElement | null;
            if (!target) return;
            if (
                target.closest(
                    'input, textarea, select, [data-no-marquee], a[href]'
                )
            ) {
                return;
            }
            active = true;
            dragging = false;
            startX = e.clientX;
            startY = e.clientY;
            lastClientX = e.clientX;
            lastClientY = e.clientY;
            additive = e.shiftKey || e.ctrlKey || e.metaKey;
            baseSelection = new Set(selectedRef.current);
        };

        const onPointerMove = (e: PointerEvent) => {
            if (!active) return;
            lastClientX = e.clientX;
            lastClientY = e.clientY;
            const dx = e.clientX - startX;
            const dy = e.clientY - startY;

            if (!dragging) {
                if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
                dragging = true;
                didDragRef.current = true;
                document.body.style.userSelect = 'none';
            }

            computeAndApply(e.clientX, e.clientY);
            if (scrollRaf === null && (e.clientY < 64 || e.clientY > window.innerHeight - 64)) {
                scrollRaf = requestAnimationFrame(tickAutoScroll);
            }
        };

        const endDrag = () => {
            if (!active) return;
            active = false;
            stopAutoScroll();
            if (dragging) {
                dragging = false;
                document.body.style.userSelect = '';
                setMarqueeRect(null);
                // Clear flag after the trailing click event fires.
                window.setTimeout(() => {
                    didDragRef.current = false;
                }, 0);
            }
        };

        container.addEventListener('pointerdown', onPointerDown);
        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', endDrag);
        window.addEventListener('pointercancel', endDrag);

        return () => {
            stopAutoScroll();
            document.body.style.userSelect = '';
            container.removeEventListener('pointerdown', onPointerDown);
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerup', endDrag);
            window.removeEventListener('pointercancel', endDrag);
        };
    }, [containerRef, disabled, onSelectedIdsChange]);

    return {
        marqueeRect,
        toggleItem,
        selectAll,
        clearSelection,
        consumeRecentDrag,
    };
}
