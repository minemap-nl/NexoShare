import { getUnitLabel } from './format';

export type SharePolicyField =
    | 'expiration'
    | 'maxDownloads'
    | 'view_mode'
    | 'strip_exif'
    | 'requirePassword'
    | 'notify_first_view'
    | 'notify_first_download'
    | 'notify_recipient_upload'
    | 'notify_expiry'
    | 'reverseMaxSize'
    | 'thankYouMessage'
    | 'message';

export type SharePolicyValues = {
    expirationVal?: number;
    expirationUnit?: string;
    maxDownloads?: number | null;
    view_mode?: 'auto' | 'list' | 'gallery';
    strip_exif?: boolean;
    requirePassword?: boolean;
    notify_first_view?: boolean;
    notify_first_download?: boolean;
    notify_recipient_upload?: boolean;
    notify_expiry?: boolean;
    reverseMaxSizeVal?: number;
    reverseMaxSizeUnit?: 'MB' | 'GB' | 'TB';
    thankYouMessage?: string;
    message?: string;
};

export type ShareDefaultsPolicy = {
    values: SharePolicyValues;
    lockedFields: SharePolicyField[];
};

export type SharePresetConfig = {
    id: string;
    label: string;
    hint?: string;
    kind: 'share' | 'reverse';
    enabled?: boolean;
    values: SharePolicyValues;
    lockedFields?: SharePolicyField[];
    scope?: 'admin' | 'user';
};

export const DEFAULT_SHARE_DEFAULTS: ShareDefaultsPolicy = {
    values: {
        expirationVal: 1,
        expirationUnit: 'Weeks',
        maxDownloads: null,
        view_mode: 'auto',
        strip_exif: false,
        requirePassword: false,
        notify_first_view: false,
        notify_first_download: false,
        notify_recipient_upload: true,
        notify_expiry: true,
        reverseMaxSizeVal: 1,
        reverseMaxSizeUnit: 'GB',
        thankYouMessage: '',
        message: '',
    },
    lockedFields: [],
};

export const DEFAULT_ADMIN_PRESETS: SharePresetConfig[] = [
    {
        id: 'quick',
        label: 'Quick share',
        hint: 'Short link, no extra options',
        kind: 'share',
        enabled: true,
        scope: 'admin',
        values: {
            expirationVal: 1,
            expirationUnit: 'Weeks',
            view_mode: 'auto',
            strip_exif: false,
            notify_first_view: false,
            notify_first_download: false,
            notify_expiry: true,
        },
        lockedFields: [],
    },
    {
        id: 'business',
        label: 'Business',
        hint: 'One week, client-ready',
        kind: 'share',
        enabled: true,
        scope: 'admin',
        values: {
            expirationVal: 7,
            expirationUnit: 'Days',
            view_mode: 'auto',
            strip_exif: true,
            notify_first_view: true,
            notify_first_download: true,
            notify_expiry: true,
        },
        lockedFields: [],
    },
    {
        id: 'request',
        label: 'File request',
        hint: 'Let others upload files to you',
        kind: 'reverse',
        enabled: true,
        scope: 'admin',
        values: {
            expirationVal: 7,
            expirationUnit: 'Days',
            notify_recipient_upload: true,
            notify_expiry: true,
            reverseMaxSizeVal: 1,
            reverseMaxSizeUnit: 'GB',
        },
        lockedFields: [],
    },
];

export function getShareDefaultsFromConfig(cfg: any): ShareDefaultsPolicy {
    const raw = cfg?.shareDefaults;
    const base: SharePolicyValues = {
        ...DEFAULT_SHARE_DEFAULTS.values,
        expirationVal: cfg?.defaultExpirationVal ?? DEFAULT_SHARE_DEFAULTS.values.expirationVal,
        expirationUnit: cfg?.defaultExpirationUnit || DEFAULT_SHARE_DEFAULTS.values.expirationUnit,
        reverseMaxSizeVal: cfg?.reverseDefaultMaxSizeVal ?? DEFAULT_SHARE_DEFAULTS.values.reverseMaxSizeVal,
        reverseMaxSizeUnit: cfg?.reverseDefaultMaxSizeUnit || DEFAULT_SHARE_DEFAULTS.values.reverseMaxSizeUnit,
        ...(raw?.values || {}),
    };
    const lockedFields: SharePolicyField[] = Array.isArray(raw?.lockedFields) ? raw.lockedFields : [];
    return { values: base, lockedFields };
}

export function getAdminPresetsFromConfig(cfg: any): SharePresetConfig[] {
    const rawList: SharePresetConfig[] =
        !cfg || cfg.sharePresets === undefined || cfg.sharePresets === null
            ? DEFAULT_ADMIN_PRESETS.map((p) => ({
                  ...p,
                  scope: 'admin',
                  values: { ...p.values },
                  lockedFields: [...(p.lockedFields || [])],
              }))
            : Array.isArray(cfg.sharePresets)
              ? cfg.sharePresets.map((p: SharePresetConfig) => ({
                    ...p,
                    scope: 'admin',
                    enabled: p.enabled !== false,
                    values: { ...(p.values || {}) },
                    lockedFields: Array.isArray(p.lockedFields) ? [...p.lockedFields] : [],
                }))
              : [];

    if (cfg?.demoMode) {
        const demoMinutes =
            typeof cfg.demoDataRetentionMinutes === 'number' && cfg.demoDataRetentionMinutes > 0
                ? cfg.demoDataRetentionMinutes
                : 2;
        const demoMaxMb =
            typeof cfg.demoMaxFileMb === 'number' && cfg.demoMaxFileMb > 0
                ? cfg.demoMaxFileMb
                : 25;
        return rawList.map((p) => ({
            ...p,
            values: {
                ...p.values,
                expirationVal: demoMinutes,
                expirationUnit: 'Minutes',
                reverseMaxSizeVal: demoMaxMb,
                reverseMaxSizeUnit: 'MB',
            },
        }));
    }

    return rawList;
}

export type EffectiveSharePolicy = {
    values: SharePolicyValues;
    locked: Set<SharePolicyField>;
    globalLocked: Set<SharePolicyField>;
};

export function resolveEffectiveSharePolicy(
    globalPolicy: ShareDefaultsPolicy,
    activePreset?: SharePresetConfig | null
): EffectiveSharePolicy {
    const globalLocked = new Set<SharePolicyField>(globalPolicy.lockedFields || []);
    const values: SharePolicyValues = { ...DEFAULT_SHARE_DEFAULTS.values, ...globalPolicy.values };
    const locked = new Set<SharePolicyField>(globalLocked);

    if (activePreset && activePreset.enabled !== false) {
        const pv = activePreset.values || {};
        if (!globalLocked.has('expiration')) {
            if (pv.expirationVal !== undefined) values.expirationVal = pv.expirationVal;
            if (pv.expirationUnit !== undefined) values.expirationUnit = pv.expirationUnit;
        }
        if (!globalLocked.has('maxDownloads') && pv.maxDownloads !== undefined) values.maxDownloads = pv.maxDownloads;
        if (!globalLocked.has('view_mode') && pv.view_mode !== undefined) values.view_mode = pv.view_mode;
        if (!globalLocked.has('strip_exif') && pv.strip_exif !== undefined) values.strip_exif = pv.strip_exif;
        if (!globalLocked.has('requirePassword') && pv.requirePassword !== undefined) values.requirePassword = pv.requirePassword;
        if (!globalLocked.has('notify_first_view') && pv.notify_first_view !== undefined) values.notify_first_view = pv.notify_first_view;
        if (!globalLocked.has('notify_first_download') && pv.notify_first_download !== undefined) values.notify_first_download = pv.notify_first_download;
        if (!globalLocked.has('notify_recipient_upload') && pv.notify_recipient_upload !== undefined) values.notify_recipient_upload = pv.notify_recipient_upload;
        if (!globalLocked.has('notify_expiry') && pv.notify_expiry !== undefined) values.notify_expiry = pv.notify_expiry;
        if (!globalLocked.has('reverseMaxSize')) {
            if (pv.reverseMaxSizeVal !== undefined) values.reverseMaxSizeVal = pv.reverseMaxSizeVal;
            if (pv.reverseMaxSizeUnit !== undefined) values.reverseMaxSizeUnit = pv.reverseMaxSizeUnit;
        }
        if (!globalLocked.has('thankYouMessage') && pv.thankYouMessage !== undefined) values.thankYouMessage = pv.thankYouMessage;
        if (!globalLocked.has('message') && pv.message !== undefined) values.message = pv.message;

        if (activePreset.scope !== 'user') {
            for (const f of activePreset.lockedFields || []) {
                locked.add(f);
            }
        }
    }

    return { values, locked, globalLocked };
}

export function summarizePreset(preset: SharePresetConfig): string {
    const v = preset.values || {};
    const parts: string[] = [];
    if (v.expirationVal !== undefined) {
        parts.push(
            v.expirationVal > 0
                ? `${v.expirationVal} ${getUnitLabel(v.expirationVal, v.expirationUnit || 'Days').toLowerCase()}`
                : 'Never expires'
        );
    }
    if (preset.kind === 'share') {
        if (v.view_mode && v.view_mode !== 'auto') {
            parts.push(v.view_mode === 'gallery' ? 'Photo gallery' : 'List view');
        }
        if (v.strip_exif) parts.push('Strip EXIF');
        if (v.maxDownloads && v.maxDownloads > 0) parts.push(`Max ${v.maxDownloads} dl`);
    } else {
        if (v.reverseMaxSizeVal) parts.push(`Max ${v.reverseMaxSizeVal} ${v.reverseMaxSizeUnit || 'GB'}`);
        if (v.thankYouMessage?.trim()) parts.push('Thank-you note');
    }
    if (v.requirePassword) parts.push('Password required');
    const lockCount = preset.scope === 'user' ? 0 : (preset.lockedFields?.length || 0);
    if (lockCount > 0) parts.push(`${lockCount} locked`);
    return parts.join(' · ') || 'Uses default settings';
}

export function makePresetId(label: string, existingIds: Set<string>): string {
    const base = label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32) || 'preset';
    let candidate = base;
    let i = 2;
    while (existingIds.has(candidate)) {
        candidate = `${base}-${i++}`;
    }
    return candidate;
}
