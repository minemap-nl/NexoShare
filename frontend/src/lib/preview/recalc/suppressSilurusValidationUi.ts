/**
 * Silurus draws its own data-validation arrow + panel (data-xlsx-validation-*).
 * That UI cannot commit our recalc session and misleads users — hide it and
 * redirect arrow clicks to the formula-bar dropdown.
 */
export function suppressSilurusValidationUi(
    root: HTMLElement,
    onOpenOurDropdown: () => void
): () => void {
    const silurusHost =
        root.querySelector<HTMLElement>('[data-preview-engine="silurus-xlsx"]') || root;
    silurusHost.setAttribute('data-recalc-edit', '1');

    const hideNodes = () => {
        silurusHost
            .querySelectorAll<HTMLElement>(
                '[data-xlsx-validation-dropdown], [data-xlsx-validation-panel], [data-xlsx-validation-item]'
            )
            .forEach((el) => {
                el.style.setProperty('display', 'none', 'important');
                el.style.setProperty('visibility', 'hidden', 'important');
                el.style.setProperty('pointer-events', 'none', 'important');
                el.setAttribute('aria-hidden', 'true');
            });
    };

    hideNodes();
    const mo = new MutationObserver((records) => {
        let openedPanel = false;
        for (const rec of records) {
            if (rec.type === 'childList') {
                rec.addedNodes.forEach((n) => {
                    if (!(n instanceof HTMLElement)) return;
                    if (
                        n.matches?.('[data-xlsx-validation-panel]') ||
                        n.querySelector?.('[data-xlsx-validation-panel]')
                    ) {
                        openedPanel = true;
                    }
                });
            }
        }
        hideNodes();
        if (openedPanel) onOpenOurDropdown();
    });
    mo.observe(silurusHost, { childList: true, subtree: true });

    // Capture: click on Silurus validation chrome → our formula-bar list instead.
    const onPointerDown = (ev: PointerEvent) => {
        const t = ev.target as HTMLElement | null;
        if (!t) return;
        if (
            t.closest('[data-xlsx-validation-dropdown]') ||
            t.closest('[data-xlsx-validation-panel]') ||
            t.closest('[data-xlsx-validation-item]')
        ) {
            ev.preventDefault();
            ev.stopPropagation();
            hideNodes();
            onOpenOurDropdown();
        }
    };
    // Also catch canvas-region hits: Silurus uses geometry for the arrow (hitsArrow),
    // so the target may be the canvas, not the dropdown node. After Silurus toggles,
    // a panel node appears and MutationObserver redirects; this is a backup for the node.
    silurusHost.addEventListener('pointerdown', onPointerDown, true);

    return () => {
        mo.disconnect();
        silurusHost.removeEventListener('pointerdown', onPointerDown, true);
        silurusHost.removeAttribute('data-recalc-edit');
    };
}
