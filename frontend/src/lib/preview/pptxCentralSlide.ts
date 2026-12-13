/**
 * Track which PPTX slide is most central in the Silurus scroll viewport.
 * Silurus only exposes onVisibleSlideChange(topIndex); we derive center from scroll geometry.
 */
export function attachCentralSlideTracker(
    root: HTMLElement,
    slideCount: number,
    onCenter: (index: number) => void
): () => void {
    if (slideCount <= 0) return () => {};

    let scrollEl: HTMLElement | null = null;
    let attached = false;
    let last = -1;
    let raf = 0;

    const findScrollable = (): HTMLElement | null => {
        const stack: Element[] = [root];
        while (stack.length) {
            const el = stack.shift()!;
            if (el instanceof HTMLElement) {
                const st = getComputedStyle(el);
                const oy = st.overflowY;
                if (
                    (oy === 'auto' || oy === 'scroll' || oy === 'overlay') &&
                    el.scrollHeight > el.clientHeight + 8
                ) {
                    return el;
                }
            }
            for (const child of el.children) stack.push(child);
        }
        return null;
    };

    const publish = (index: number) => {
        const clamped = Math.max(0, Math.min(slideCount - 1, index));
        if (clamped === last) return;
        last = clamped;
        onCenter(clamped);
    };

    const compute = () => {
        if (!scrollEl || !scrollEl.isConnected) {
            scrollEl = findScrollable();
        }
        if (!scrollEl) return;

        const { scrollTop, clientHeight, scrollHeight } = scrollEl;
        if (scrollHeight <= 0 || slideCount <= 0) return;

        // Midpoint of the viewport in scroll coordinates.
        const centerY = scrollTop + clientHeight / 2;
        // Approximate uniform page pitch (Silurus lays out slides in a tall spacer).
        const pitch = scrollHeight / slideCount;
        if (!(pitch > 0)) return;
        publish(Math.floor(centerY / pitch));
    };

    const onScroll = () => {
        if (raf) cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
            raf = 0;
            compute();
        });
    };

    // Silurus mounts the scroller asynchronously — retry briefly.
    const tryAttach = () => {
        if (attached) return true;
        scrollEl = findScrollable();
        if (scrollEl) {
            scrollEl.addEventListener('scroll', onScroll, { passive: true });
            attached = true;
            compute();
            return true;
        }
        return false;
    };

    tryAttach();
    const retryId = window.setInterval(() => {
        if (tryAttach()) window.clearInterval(retryId);
    }, 100);
    window.setTimeout(() => window.clearInterval(retryId), 3000);

    const ro =
        typeof ResizeObserver !== 'undefined'
            ? new ResizeObserver(() => compute())
            : null;
    ro?.observe(root);

    return () => {
        window.clearInterval(retryId);
        if (raf) cancelAnimationFrame(raf);
        scrollEl?.removeEventListener('scroll', onScroll);
        ro?.disconnect();
    };
}
