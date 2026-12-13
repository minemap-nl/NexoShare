import { describe, expect, it } from 'vitest';
import {
    DEFAULT_ADMIN_PRESETS,
    DEFAULT_SHARE_DEFAULTS,
    getAdminPresetsFromConfig,
    getShareDefaultsFromConfig,
    makePresetId,
    resolveEffectiveSharePolicy,
    summarizePreset,
    type SharePresetConfig,
} from './sharePresets';

describe('sharePresets frontend helpers', () => {
    it('falls back to default share defaults and syncs legacy config fields', () => {
        const res = getShareDefaultsFromConfig({
            defaultExpirationVal: 14,
            defaultExpirationUnit: 'Days',
            reverseDefaultMaxSizeVal: 5,
            reverseDefaultMaxSizeUnit: 'GB',
        });
        expect(res.values.expirationVal).toBe(14);
        expect(res.values.expirationUnit).toBe('Days');
        expect(res.values.reverseMaxSizeVal).toBe(5);
        expect(res.values.reverseMaxSizeUnit).toBe('GB');
        expect(res.lockedFields).toEqual([]);
    });

    it('returns default admin presets when config has no custom list', () => {
        const list = getAdminPresetsFromConfig({});
        expect(list.map((p) => p.id)).toEqual(DEFAULT_ADMIN_PRESETS.map((p) => p.id));
    });

    it('enforces global admin locks over preset overrides', () => {
        const global = {
            values: {
                ...DEFAULT_SHARE_DEFAULTS.values,
                expirationVal: 3,
                expirationUnit: 'Days' as const,
                requirePassword: true,
                strip_exif: true,
            },
            lockedFields: ['expiration', 'requirePassword'] as const,
        };
        const preset: SharePresetConfig = {
            id: 'custom',
            label: 'Custom',
            kind: 'share',
            enabled: true,
            scope: 'admin',
            values: {
                expirationVal: 30,
                expirationUnit: 'Days',
                requirePassword: false,
                strip_exif: false,
                view_mode: 'gallery',
            },
            lockedFields: ['view_mode'],
        };

        const effective = resolveEffectiveSharePolicy(
            { values: global.values, lockedFields: [...global.lockedFields] },
            preset
        );
        expect(effective.values.expirationVal).toBe(3);
        expect(effective.values.requirePassword).toBe(true);
        expect(effective.values.strip_exif).toBe(false);
        expect(effective.values.view_mode).toBe('gallery');
        expect(effective.locked.has('expiration')).toBe(true);
        expect(effective.locked.has('requirePassword')).toBe(true);
        expect(effective.locked.has('view_mode')).toBe(true);
    });

    it('ignores lockedFields on user-scoped presets', () => {
        const userPreset: SharePresetConfig = {
            id: 'u-1',
            label: 'Personal',
            kind: 'reverse',
            enabled: true,
            scope: 'user',
            values: {
                expirationVal: 5,
                expirationUnit: 'Days',
                reverseMaxSizeVal: 2,
                reverseMaxSizeUnit: 'GB',
            },
            lockedFields: ['expiration', 'reverseMaxSize'],
        };
        const effective = resolveEffectiveSharePolicy(DEFAULT_SHARE_DEFAULTS, userPreset);
        expect(effective.values.expirationVal).toBe(5);
        expect(effective.values.reverseMaxSizeVal).toBe(2);
        expect(effective.locked.size).toBe(0);
    });

    it('generates unique slug ids and readable summaries', () => {
        const existing = new Set(['client-drop']);
        expect(makePresetId('Client Drop', existing)).toBe('client-drop-2');

        const summary = summarizePreset({
            id: 'rev',
            label: 'Client Drop',
            kind: 'reverse',
            enabled: true,
            scope: 'admin',
            values: {
                expirationVal: 7,
                expirationUnit: 'Days',
                requirePassword: true,
                reverseMaxSizeVal: 2,
                reverseMaxSizeUnit: 'GB',
            },
            lockedFields: ['requirePassword'],
        });
        expect(summary).toContain('7 days');
        expect(summary).toContain('Password required');
        expect(summary).toContain('Max 2 GB');
        expect(summary).toContain('1 locked');
    });
});
