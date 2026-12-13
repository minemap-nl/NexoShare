import { z } from 'zod';

export const SHARE_POLICY_FIELDS = [
    'expiration',
    'maxDownloads',
    'view_mode',
    'strip_exif',
    'requirePassword',
    'notify_first_view',
    'notify_first_download',
    'notify_recipient_upload',
    'notify_expiry',
    'reverseMaxSize',
    'thankYouMessage',
    'message',
] as const;

export type SharePolicyField = (typeof SHARE_POLICY_FIELDS)[number];

export const VALID_EXPIRATION_UNITS = ['Minutes', 'Hours', 'Days', 'Weeks', 'Months', 'Years'] as const;
export const VALID_SIZE_UNITS = ['MB', 'GB', 'TB'] as const;

export const SharePolicyValuesSchema = z.object({
    expirationVal: z.number().int().min(0).max(9999).optional(),
    expirationUnit: z.enum(VALID_EXPIRATION_UNITS).optional(),
    maxDownloads: z.number().int().min(0).max(1000000).nullable().optional(),
    view_mode: z.enum(['auto', 'list', 'gallery']).optional(),
    strip_exif: z.boolean().optional(),
    requirePassword: z.boolean().optional(),
    notify_first_view: z.boolean().optional(),
    notify_first_download: z.boolean().optional(),
    notify_recipient_upload: z.boolean().optional(),
    notify_expiry: z.boolean().optional(),
    reverseMaxSizeVal: z.number().int().min(1).max(100000).optional(),
    reverseMaxSizeUnit: z.enum(VALID_SIZE_UNITS).optional(),
    thankYouMessage: z.string().max(1000).optional(),
    message: z.string().max(5000).optional(),
});

export type SharePolicyValues = z.infer<typeof SharePolicyValuesSchema>;

export const ShareDefaultsPolicySchema = z.object({
    values: SharePolicyValuesSchema.default({}),
    lockedFields: z.array(z.enum(SHARE_POLICY_FIELDS)).default([]),
});

export type ShareDefaultsPolicy = z.infer<typeof ShareDefaultsPolicySchema>;

export const SharePresetConfigSchema = z.object({
    id: z.string().trim().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/, 'Invalid preset ID'),
    label: z.string().trim().min(1).max(60),
    hint: z.string().trim().max(160).optional(),
    kind: z.enum(['share', 'reverse']),
    enabled: z.boolean().optional().default(true),
    values: SharePolicyValuesSchema.default({}),
    lockedFields: z.array(z.enum(SHARE_POLICY_FIELDS)).optional().default([]),
});

export type SharePresetConfig = z.infer<typeof SharePresetConfigSchema>;

export const SharePresetsListSchema = z.array(SharePresetConfigSchema).max(20);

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

/** Normalizes persisted shareDefaults while keeping legacy top-level expiry/reverse defaults in sync. */
export function normalizeShareDefaults(
    raw: unknown,
    legacyConfig?: {
        defaultExpirationVal?: unknown;
        defaultExpirationUnit?: unknown;
        reverseDefaultMaxSizeVal?: unknown;
        reverseDefaultMaxSizeUnit?: unknown;
    }
): ShareDefaultsPolicy {
    const parsed = ShareDefaultsPolicySchema.safeParse(raw);
    const baseValues: SharePolicyValues = {
        ...DEFAULT_SHARE_DEFAULTS.values,
        ...(parsed.success ? parsed.data.values : {}),
    };

    if (!parsed.success && legacyConfig) {
        const expVal = Number(legacyConfig.defaultExpirationVal);
        if (Number.isFinite(expVal) && expVal >= 0) baseValues.expirationVal = Math.floor(expVal);
        if (
            typeof legacyConfig.defaultExpirationUnit === 'string' &&
            (VALID_EXPIRATION_UNITS as readonly string[]).includes(legacyConfig.defaultExpirationUnit)
        ) {
            baseValues.expirationUnit = legacyConfig.defaultExpirationUnit as SharePolicyValues['expirationUnit'];
        }
        const revVal = Number(legacyConfig.reverseDefaultMaxSizeVal);
        if (Number.isFinite(revVal) && revVal > 0) baseValues.reverseMaxSizeVal = Math.floor(revVal);
        if (
            typeof legacyConfig.reverseDefaultMaxSizeUnit === 'string' &&
            (VALID_SIZE_UNITS as readonly string[]).includes(legacyConfig.reverseDefaultMaxSizeUnit)
        ) {
            baseValues.reverseMaxSizeUnit = legacyConfig.reverseDefaultMaxSizeUnit as SharePolicyValues['reverseMaxSizeUnit'];
        }
    }

    const lockedFields = parsed.success ? [...new Set(parsed.data.lockedFields)] : [];
    return { values: baseValues, lockedFields };
}

/** Normalizes persisted admin presets; falls back to DEFAULT_ADMIN_PRESETS only when never configured (undefined/null). */
export function normalizeAdminPresets(raw: unknown): SharePresetConfig[] {
    if (raw === undefined || raw === null) {
        return DEFAULT_ADMIN_PRESETS.map((p) => ({
            ...p,
            values: { ...p.values },
            lockedFields: [...(p.lockedFields || [])],
        }));
    }
    const parsed = SharePresetsListSchema.safeParse(raw);
    if (!parsed.success) {
        return DEFAULT_ADMIN_PRESETS.map((p) => ({
            ...p,
            values: { ...p.values },
            lockedFields: [...(p.lockedFields || [])],
        }));
    }
    return parsed.data;
}

export function normalizeUserPresets(raw: unknown): SharePresetConfig[] {
    const parsed = SharePresetsListSchema.safeParse(raw);
    if (!parsed.success) return [];
    // User personal presets never lock fields (only admin policies enforce locks).
    return parsed.data.map((p) => ({ ...p, lockedFields: [] }));
}

export type EffectiveSharePolicy = {
    values: SharePolicyValues;
    locked: Set<SharePolicyField>;
};

/**
 * Resolves the effective share policy by layering an optional admin preset on top of global admin defaults.
 * Global admin locks ALWAYS win over any preset value.
 */
export function resolveEffectiveSharePolicy(
    globalPolicy: ShareDefaultsPolicy,
    adminPreset?: SharePresetConfig | null
): EffectiveSharePolicy {
    const globalLocked = new Set<SharePolicyField>(globalPolicy.lockedFields || []);
    const values: SharePolicyValues = { ...DEFAULT_SHARE_DEFAULTS.values, ...globalPolicy.values };
    const locked = new Set<SharePolicyField>(globalLocked);

    if (adminPreset && adminPreset.enabled !== false) {
        const pv = adminPreset.values || {};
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

        for (const f of adminPreset.lockedFields || []) {
            locked.add(f);
        }
    }

    return { values, locked };
}
