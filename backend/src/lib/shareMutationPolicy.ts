import { assertCapabilityMutex, type ShareCapabilityFlags } from './shareCapabilities';

export class LiveRequiredError extends Error {
    status = 409;
    constructor() {
        super('This share must be live to change its files after publishing');
        this.name = 'LiveRequiredError';
    }
}

/**
 * Live-mutation gate for owner file changes (DELETE file/folder, PUT share, TUS owner upload).
 *
 * - `allowDraft: true`  → owners may still edit non-live shares (current My Shares behaviour, kept for
 *   backward compatibility; also covers the first upload session of a brand-new share).
 * - `allowDraft: false` → strict mode: only `is_live` shares accept post-publish mutations.
 *
 * Ownership itself is checked separately (evaluateShareOwnership); public callers never reach this.
 */
export function assertLiveOrDraft(
    share: ShareCapabilityFlags | null | undefined,
    opts: { allowDraft: boolean }
): void {
    if (share?.is_live === true) return;
    if (opts.allowDraft) return;
    throw new LiveRequiredError();
}

/** Apply a capabilities patch (currently only is_live) and enforce the live/blind-drop mutex. */
export function resolveCapabilityPatch(
    current: ShareCapabilityFlags,
    patch: { is_live?: unknown }
): { is_live: boolean; allow_recipient_uploads: boolean } {
    const next = {
        is_live: patch.is_live === undefined ? current.is_live === true : patch.is_live === true,
        allow_recipient_uploads: current.allow_recipient_uploads === true,
    };
    if (patch.is_live !== undefined && typeof patch.is_live !== 'boolean') {
        throw Object.assign(new Error('is_live must be a boolean'), { status: 400 });
    }
    assertCapabilityMutex(next);
    return next;
}
