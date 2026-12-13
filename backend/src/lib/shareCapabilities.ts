export type ShareCapabilityFlags = {
    is_live?: boolean | null;
    allow_recipient_uploads?: boolean | null;
};

export class CapabilityMutexError extends Error {
    status = 400;
    constructor() {
        super('A share cannot be live and accept recipient uploads at the same time');
        this.name = 'CapabilityMutexError';
    }
}

export function isReverseShare(flags: ShareCapabilityFlags | null | undefined): boolean {
    return flags?.allow_recipient_uploads === true;
}

export function assertCapabilityMutex(flags: ShareCapabilityFlags | null | undefined): void {
    if (flags?.is_live === true && flags?.allow_recipient_uploads === true) {
        throw new CapabilityMutexError();
    }
}

/** Reverse/embed: public may upload only; all public file GETs are 403. */
export function isBlindDropShare(flags: ShareCapabilityFlags | null | undefined): boolean {
    return isReverseShare(flags);
}
