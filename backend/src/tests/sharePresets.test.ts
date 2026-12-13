import { describe, expect, test } from 'bun:test';
import {
    DEFAULT_ADMIN_PRESETS,
    DEFAULT_SHARE_DEFAULTS,
    normalizeAdminPresets,
    normalizeShareDefaults,
    normalizeUserPresets,
    resolveEffectiveSharePolicy,
    type SharePresetConfig,
} from '../lib/sharePresets';

describe('sharePresets policy resolution & normalization', () => {
    test('normalizes missing admin presets to defaults, and preserves explicit empty array', () => {
        expect(normalizeAdminPresets(undefined).map((p) => p.id)).toEqual(['quick', 'business', 'request']);
        expect(normalizeAdminPresets([])).toEqual([]);
    });

    test('strips lockedFields from user personal presets', () => {
        const userPresets = normalizeUserPresets([
            {
                id: 'my-work',
                label: 'My work',
                kind: 'share',
                values: { expirationVal: 3, expirationUnit: 'Days', strip_exif: true },
                lockedFields: ['expiration', 'strip_exif'],
            },
        ]);
        expect(userPresets).toHaveLength(1);
        expect(userPresets[0].lockedFields).toEqual([]);
    });

    test('global admin locks always win over preset values', () => {
        const global = normalizeShareDefaults({
            values: {
                expirationVal: 3,
                expirationUnit: 'Days',
                strip_exif: true,
                view_mode: 'gallery',
            },
            lockedFields: ['expiration', 'strip_exif'],
        });

        const preset: SharePresetConfig = {
            id: 'custom',
            label: 'Custom',
            kind: 'share',
            enabled: true,
            values: {
                expirationVal: 30,
                expirationUnit: 'Days',
                strip_exif: false,
                view_mode: 'list',
                notify_first_download: true,
            },
            lockedFields: ['view_mode'],
        };

        const eff = resolveEffectiveSharePolicy(global, preset);
        // Globally locked fields are NOT overridden by preset
        expect(eff.values.expirationVal).toBe(3);
        expect(eff.values.expirationUnit).toBe('Days');
        expect(eff.values.strip_exif).toBe(true);
        // Non-globally-locked fields ARE taken from preset, and preset locks apply too
        expect(eff.values.view_mode).toBe('list');
        expect(eff.values.notify_first_download).toBe(true);
        expect(eff.locked.has('expiration')).toBe(true);
        expect(eff.locked.has('strip_exif')).toBe(true);
        expect(eff.locked.has('view_mode')).toBe(true);
        expect(eff.locked.has('notify_first_download')).toBe(false);
    });

    test('default policy starts with no locks and sensible defaults', () => {
        expect(DEFAULT_SHARE_DEFAULTS.lockedFields).toEqual([]);
        expect(DEFAULT_ADMIN_PRESETS.some((p) => p.kind === 'reverse')).toBe(true);
    });
});
