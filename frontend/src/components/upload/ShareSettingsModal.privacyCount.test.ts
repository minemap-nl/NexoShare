import { describe, expect, it } from 'vitest';
import { countPrivacyActiveSettings, type ShareSettingsAdvanced } from './ShareSettingsModal';

const base: ShareSettingsAdvanced = {
    allow_recipient_uploads: false,
    view_mode: 'auto',
    strip_exif: false,
    webhook_url: '',
    notify_first_view: false,
    notify_first_download: false,
    notify_recipient_upload: false,
    notify_expiry: false,
};

describe('countPrivacyActiveSettings', () => {
    it('counts notify_expiry for normal (non-reverse) shares', () => {
        expect(countPrivacyActiveSettings({ ...base, notify_expiry: true }, false)).toBe(1);
        expect(
            countPrivacyActiveSettings(
                {
                    ...base,
                    strip_exif: true,
                    notify_expiry: true,
                    webhook_url: 'https://hooks.example/x',
                },
                false
            )
        ).toBe(3);
    });

    it('ignores webhook_url when featureWebhooks is disabled', () => {
        expect(
            countPrivacyActiveSettings(
                { ...base, webhook_url: 'https://hooks.example/x', notify_expiry: true },
                false,
                { featureWebhooks: false }
            )
        ).toBe(1);
    });

    it('counts notify_expiry for reverse shares', () => {
        expect(countPrivacyActiveSettings({ ...base, notify_expiry: true }, true)).toBe(1);
        expect(
            countPrivacyActiveSettings(
                { ...base, notify_recipient_upload: true, notify_expiry: true },
                true
            )
        ).toBe(2);
    });

    it('ignores reverse-hidden rows when counting reverse mode', () => {
        expect(
            countPrivacyActiveSettings(
                {
                    ...base,
                    strip_exif: true,
                    notify_first_view: true,
                    notify_first_download: true,
                    webhook_url: 'https://hooks.example/x',
                    notify_expiry: true,
                },
                true
            )
        ).toBe(1);
    });
});
