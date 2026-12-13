/**
 * Allows an open preview (e.g. Excel recalc) to consume Escape in stages
 * before FilePreviewModal closes.
 */
type EscapeConsumer = () => boolean;

let consumer: EscapeConsumer | null = null;

export function setPreviewEscapeConsumer(fn: EscapeConsumer | null): void {
    consumer = fn;
}

/** @returns true if Escape was handled and the modal must not close. */
export function tryConsumePreviewEscape(): boolean {
    try {
        return consumer?.() === true;
    } catch {
        return false;
    }
}
