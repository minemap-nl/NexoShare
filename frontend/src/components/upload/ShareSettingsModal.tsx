import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
    ChevronDown,
    HelpCircle,
    Info,
    Lock as LockIcon,
    RotateCw,
    Settings,
} from 'lucide-react';
import { ModalPortal } from '../ui/ModalPortal';
import { Checkbox } from '../ui/Checkbox';
import { Tooltip } from '../ui/Tooltip';
import { SlugHint } from './SlugHint';
import { PresetBar } from './PresetBar';
import { UNITS, getUnitLabel, getFutureDate } from '../../lib';
import { normalizeSlugInput, normalizeSlugWhileTyping } from '../../lib/slug';
import type { SlugAvailability } from '../../hooks/useSlugAvailability';
import type { SharePolicyField, SharePresetConfig } from '../../lib/sharePresets';

export type ShareSettingsOptions = {
    name: string;
    password: string;
    recipients: string;
    message: string;
    thankYouMessage: string;
    customSlug: string;
    expirationVal: number | '';
    expirationUnit: string;
    maxDownloads?: number;
    reverseMaxSizeVal: number | '';
    reverseMaxSizeUnit: 'MB' | 'GB' | 'TB';
};

export type ShareSettingsAdvanced = {
    allow_recipient_uploads: boolean;
    view_mode: 'auto' | 'list' | 'gallery';
    strip_exif: boolean;
    webhook_url: string;
    notify_first_view: boolean;
    notify_first_download: boolean;
    notify_recipient_upload: boolean;
    notify_expiry: boolean;
};

export type ShareSettingsModalProps = {
    open: boolean;
    context: 'upload' | 'reverse';
    isReverse: boolean;
    options: ShareSettingsOptions;
    onOptionsChange: React.Dispatch<React.SetStateAction<ShareSettingsOptions>>;
    advanced: ShareSettingsAdvanced;
    onAdvancedChange: React.Dispatch<React.SetStateAction<ShareSettingsAdvanced>>;
    onToggleReverse?: (enabled: boolean) => void;
    lockedFields: Set<SharePolicyField>;
    requirePassword?: boolean;
    allowNeverExpire?: boolean;
    featureWebhooks?: boolean;
    featureReverseEmbed?: boolean;
    locale?: string;
    idLength: number;
    onIdLengthChange: (len: number) => void;
    onGenerateId: (len: number) => void;
    slugAvailability: SlugAvailability;
    contacts?: { id: any; email: string }[];
    openCollab: boolean;
    onToggleCollab: () => void;
    openPrivacy: boolean;
    onTogglePrivacy: () => void;
    presets?: SharePresetConfig[];
    activePresetId?: string | null;
    onSelectPreset?: (id: string) => void;
    onClearPreset?: () => void;
    submitting?: boolean;
    submitLabel?: string;
    onClose: () => void;
    onSubmit: () => void;
};

function LockedBadge({ label = 'Locked' }: { label?: string }) {
    return (
        <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300">
            <LockIcon className="h-2.5 w-2.5" aria-hidden />
            {label}
        </span>
    );
}

/** Counts toggles shown in the Privacy & notifications accordion (for the "X active" badge). */
export function countPrivacyActiveSettings(
    advanced: Pick<
        ShareSettingsAdvanced,
        | 'strip_exif'
        | 'notify_first_view'
        | 'notify_first_download'
        | 'notify_recipient_upload'
        | 'notify_expiry'
        | 'webhook_url'
    >,
    isReverse: boolean,
    opts: { featureWebhooks?: boolean } = {}
): number {
    const featureWebhooks = opts.featureWebhooks !== false;
    // notify_expiry is rendered for all modes; reverse hides EXIF/view/download/webhook rows.
    const flags = isReverse
        ? [advanced.notify_recipient_upload, advanced.notify_expiry]
        : [
              advanced.strip_exif,
              advanced.notify_first_view,
              advanced.notify_first_download,
              advanced.notify_recipient_upload,
              advanced.notify_expiry,
              featureWebhooks && !!advanced.webhook_url.trim(),
          ];
    return flags.filter(Boolean).length;
}

export function ShareSettingsModal({
    open,
    context,
    isReverse,
    options,
    onOptionsChange,
    advanced,
    onAdvancedChange,
    onToggleReverse,
    lockedFields,
    requirePassword = false,
    allowNeverExpire = true,
    featureWebhooks = true,
    featureReverseEmbed = true,
    locale = 'en-GB',
    idLength,
    onIdLengthChange,
    onGenerateId,
    slugAvailability,
    contacts = [],
    openCollab,
    onToggleCollab,
    openPrivacy,
    onTogglePrivacy,
    presets,
    activePresetId = null,
    onSelectPreset,
    onClearPreset,
    submitting = false,
    submitLabel,
    onClose,
    onSubmit,
}: ShareSettingsModalProps) {
    const isLocked = (field: SharePolicyField) => lockedFields.has(field);

    const collabActiveCount = [
        advanced.allow_recipient_uploads,
        !isReverse && advanced.view_mode !== 'auto',
    ].filter(Boolean).length;

    const privacyActiveCount = countPrivacyActiveSettings(advanced, isReverse, { featureWebhooks });

    const passwordMissing = requirePassword && !options.password.trim();

    return (
        <AnimatePresence>
            {open && (
                <ModalPortal>
                    <motion.div
                        key="settings-modal"
                        initial={{ opacity: 0, backdropFilter: 'blur(0px)' }}
                        animate={{ opacity: 1, backdropFilter: 'blur(4px)' }}
                        exit={{ opacity: 0, backdropFilter: 'blur(0px)' }}
                        className="fixed inset-0 bg-black/80 z-[9999] flex items-center justify-center p-4"
                        onClick={onClose}
                    >
                        <motion.div
                            initial={{ scale: 0.95, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            exit={{ scale: 0.95, opacity: 0 }}
                            className="bg-neutral-900 w-full max-w-2xl rounded-2xl border border-neutral-700 shadow-2xl p-4 md:p-8 space-y-3 max-h-[90vh] overflow-y-auto"
                            onClick={(e: React.MouseEvent) => e.stopPropagation()}
                        >
                            <div className="flex items-center justify-between gap-2">
                                <h3 className="heading-section flex gap-2 items-center">
                                    <Settings className="text-primary-400" />
                                    {context === 'reverse'
                                        ? 'New File Request Link'
                                        : isReverse
                                            ? 'File Request Settings'
                                            : 'Share Settings'}
                                </h3>
                            </div>

                            {presets && presets.length > 0 && onSelectPreset && (
                                <PresetBar
                                    presets={presets}
                                    activeId={activePresetId}
                                    onSelect={onSelectPreset}
                                    onClear={onClearPreset}
                                    className="pt-1"
                                />
                            )}

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                <div>
                                    <label className="label-form-compact">Name</label>
                                    <input
                                        className="input-field"
                                        value={options.name}
                                        onChange={(e) => onOptionsChange((prev) => ({ ...prev, name: e.target.value }))}
                                        placeholder={isReverse ? 'e.g. Project X uploads' : 'Optional'}
                                    />
                                </div>

                                {/* Link ID Generator */}
                                <div>
                                    <label className="text-xs font-bold text-neutral-500 uppercase mb-1 flex justify-between">
                                        <span>Unique Link ID</span>
                                        <span className="text-primary-300">{options.customSlug.length} characters</span>
                                    </label>
                                    <div className="flex gap-2 mb-2">
                                        <input
                                            className={`input-field font-mono text-center tracking-wider ${
                                                slugAvailability.state === 'unavailable'
                                                    ? 'border-red-500/60'
                                                    : slugAvailability.state === 'available'
                                                        ? 'border-emerald-500/50'
                                                        : ''
                                            }`}
                                            value={options.customSlug}
                                            maxLength={64}
                                            spellCheck={false}
                                            autoCapitalize="off"
                                            onChange={(e) =>
                                                onOptionsChange((prev) => ({
                                                    ...prev,
                                                    customSlug: normalizeSlugWhileTyping(e.target.value),
                                                }))
                                            }
                                            onBlur={(e) =>
                                                onOptionsChange((prev) => ({
                                                    ...prev,
                                                    customSlug: normalizeSlugInput(e.target.value),
                                                }))
                                            }
                                        />
                                        <button
                                            type="button"
                                            onClick={() => onGenerateId(idLength)}
                                            className="bg-neutral-800 hover:bg-neutral-700 p-3 rounded-lg text-white transition shrink-0"
                                            title="Generate new random link ID"
                                            aria-label="Generate new random link ID"
                                        >
                                            <RotateCw className="w-5 h-5" />
                                        </button>
                                    </div>
                                    <SlugHint availability={slugAvailability} />
                                    <input
                                        type="range"
                                        min="8"
                                        max="32"
                                        value={idLength}
                                        onChange={(e) => {
                                            const len = parseInt(e.target.value, 10);
                                            onIdLengthChange(len);
                                            onGenerateId(len);
                                        }}
                                        className="w-full accent-primary h-2 bg-neutral-800 rounded-lg appearance-none cursor-pointer"
                                        aria-label="Random ID length"
                                    />
                                </div>
                            </div>

                            {/* Message / Instructions */}
                            <div>
                                <div className="flex items-center justify-between gap-2 mb-1">
                                    <label className="label-form-compact !mb-0">
                                        {isReverse ? 'Message / Instructions' : 'Message'}
                                    </label>
                                    {isLocked('message') && <LockedBadge />}
                                </div>
                                <textarea
                                    className="input-field disabled:opacity-60 disabled:cursor-not-allowed"
                                    rows={2}
                                    disabled={isLocked('message')}
                                    placeholder={
                                        isReverse
                                            ? 'Shown on the upload page before recipients upload files (optional)'
                                            : 'Shown to recipients on the download page and in emails (optional)'
                                    }
                                    value={options.message}
                                    onChange={(e) => onOptionsChange((prev) => ({ ...prev, message: e.target.value }))}
                                />
                            </div>

                            {/* Thank you message (reverse shares only) */}
                            {isReverse && (
                                <div>
                                    <div className="flex items-center justify-between gap-2 mb-1">
                                        <label className="label-form-compact !mb-0">Thank you message</label>
                                        {isLocked('thankYouMessage') && <LockedBadge />}
                                    </div>
                                    <input
                                        className="input-field disabled:opacity-60 disabled:cursor-not-allowed"
                                        disabled={isLocked('thankYouMessage')}
                                        placeholder="Shown after upload completes (e.g. Thanks for the files!)"
                                        value={options.thankYouMessage}
                                        onChange={(e) =>
                                            onOptionsChange((prev) => ({ ...prev, thankYouMessage: e.target.value }))
                                        }
                                    />
                                </div>
                            )}

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                {/* Password */}
                                <div>
                                    <div className="flex items-center justify-between gap-2 mb-1">
                                        <label className="label-form-compact !mb-0">Password</label>
                                        {requirePassword && (
                                            <LockedBadge label={isLocked('requirePassword') ? 'Required' : 'Recommended'} />
                                        )}
                                    </div>
                                    <input
                                        className={`input-field ${passwordMissing ? 'border-amber-500/60' : ''}`}
                                        type="password"
                                        placeholder={requirePassword ? 'Password required' : 'Optional'}
                                        value={options.password}
                                        onChange={(e) =>
                                            onOptionsChange((prev) => ({ ...prev, password: e.target.value }))
                                        }
                                    />
                                    {passwordMissing && (
                                        <p className="text-[11px] text-amber-400 mt-1">
                                            A password is required for this share.
                                        </p>
                                    )}
                                </div>

                                {/* Expiration */}
                                <div>
                                    <div className="flex items-center justify-between gap-2 mb-1">
                                        <label className="label-form-compact !mb-0">Expires after</label>
                                        {isLocked('expiration') && <LockedBadge />}
                                    </div>
                                    <div className="flex gap-2">
                                        <input
                                            type="number"
                                            min={allowNeverExpire ? 0 : 1}
                                            disabled={isLocked('expiration')}
                                            className="input-field w-20 text-center disabled:opacity-60 disabled:cursor-not-allowed"
                                            value={options.expirationVal === '' ? '' : options.expirationVal}
                                            onChange={(e) => {
                                                const val = e.target.value;
                                                const minVal = allowNeverExpire ? 0 : 1;
                                                const parsed = parseInt(val, 10);
                                                onOptionsChange((prev) => ({
                                                    ...prev,
                                                    expirationVal:
                                                        val === ''
                                                            ? ''
                                                            : Number.isNaN(parsed)
                                                              ? minVal
                                                              : Math.max(minVal, parsed),
                                                }));
                                            }}
                                            onBlur={() => {
                                                const minVal = allowNeverExpire ? 0 : 1;
                                                const cur = Number(options.expirationVal);
                                                if (options.expirationVal === '' || !Number.isFinite(cur) || cur < minVal) {
                                                    onOptionsChange((prev) => ({
                                                        ...prev,
                                                        expirationVal: minVal,
                                                    }));
                                                }
                                            }}
                                        />
                                        <div className="relative flex-1">
                                            <select
                                                disabled={isLocked('expiration')}
                                                className="input-field appearance-none pr-10 disabled:opacity-60 disabled:cursor-not-allowed"
                                                value={options.expirationUnit}
                                                onChange={(e) =>
                                                    onOptionsChange((prev) => ({
                                                        ...prev,
                                                        expirationUnit: e.target.value,
                                                    }))
                                                }
                                            >
                                                {UNITS.map((u) => (
                                                    <option key={u} value={u}>
                                                        {getUnitLabel(Number(options.expirationVal), u)}
                                                    </option>
                                                ))}
                                            </select>
                                            <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-500 pointer-events-none" />
                                        </div>
                                    </div>
                                    <div className="text-[10px] text-neutral-500 mt-1.5 flex items-center gap-1.5">
                                        <Info className="w-3 h-3" />
                                        {Number(options.expirationVal) > 0 ? (
                                            <span>
                                                Expires on:{' '}
                                                <span className="text-primary-300">
                                                    {getFutureDate(
                                                        Number(options.expirationVal),
                                                        options.expirationUnit,
                                                        locale
                                                    )}
                                                </span>
                                            </span>
                                        ) : (
                                            <span>
                                                Link <span className="text-green-500">always remains valid</span>
                                            </span>
                                        )}
                                    </div>
                                </div>

                                {/* Mode-specific limit: Max Downloads vs Max Upload Size */}
                                {isReverse ? (
                                    <div>
                                        <div className="flex items-center justify-between gap-2 mb-1">
                                            <label className="label-form-compact !mb-0">Max Upload Size</label>
                                            {isLocked('reverseMaxSize') && <LockedBadge />}
                                        </div>
                                        <div className="flex gap-2">
                                            <input
                                                type="number"
                                                min="1"
                                                disabled={isLocked('reverseMaxSize')}
                                                className="input-field flex-1 disabled:opacity-60 disabled:cursor-not-allowed"
                                                value={options.reverseMaxSizeVal === '' ? '' : options.reverseMaxSizeVal}
                                                onChange={(e) => {
                                                    const val = e.target.value;
                                                    const parsed = parseInt(val, 10);
                                                    onOptionsChange((prev) => ({
                                                        ...prev,
                                                        reverseMaxSizeVal:
                                                            val === ''
                                                                ? ''
                                                                : Number.isNaN(parsed)
                                                                  ? 1
                                                                  : Math.max(1, parsed),
                                                    }));
                                                }}
                                                onBlur={() => {
                                                    const cur = Number(options.reverseMaxSizeVal);
                                                    if (!Number.isFinite(cur) || cur < 1) {
                                                        onOptionsChange((prev) => ({ ...prev, reverseMaxSizeVal: 1 }));
                                                    }
                                                }}
                                            />
                                            <div className="relative w-24">
                                                <select
                                                    disabled={isLocked('reverseMaxSize')}
                                                    className="input-field appearance-none pr-8 disabled:opacity-60 disabled:cursor-not-allowed"
                                                    value={options.reverseMaxSizeUnit}
                                                    onChange={(e) =>
                                                        onOptionsChange((prev) => ({
                                                            ...prev,
                                                            reverseMaxSizeUnit: e.target.value as 'MB' | 'GB' | 'TB',
                                                        }))
                                                    }
                                                >
                                                    <option value="MB">MB</option>
                                                    <option value="GB">GB</option>
                                                    <option value="TB">TB</option>
                                                </select>
                                                <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-500 pointer-events-none" />
                                            </div>
                                        </div>
                                        <p className="text-[10px] text-neutral-500 mt-1">
                                            Capped by the server global upload limit.
                                        </p>
                                    </div>
                                ) : (
                                    <div>
                                        <div className="flex items-center justify-between gap-2 mb-1">
                                            <label className="label-form-compact !mb-0">Max Downloads (Optional)</label>
                                            {isLocked('maxDownloads') && <LockedBadge />}
                                        </div>
                                        <input
                                            type="number"
                                            min="0"
                                            placeholder="Unlimited"
                                            disabled={isLocked('maxDownloads')}
                                            className="input-field disabled:opacity-60 disabled:cursor-not-allowed"
                                            value={options.maxDownloads || ''}
                                            onChange={(e) =>
                                                onOptionsChange((prev) => ({
                                                    ...prev,
                                                    maxDownloads: e.target.value ? parseInt(e.target.value, 10) : undefined,
                                                }))
                                            }
                                        />
                                        <p className="text-[10px] text-neutral-500 mt-1">Leave empty for unlimited</p>
                                    </div>
                                )}

                                {/* Recipients */}
                                <div>
                                    <label className="label-form-compact flex items-center gap-2">
                                        {isReverse ? 'Invite by Email (Optional)' : 'Recipients'}
                                        <Tooltip content="Use commas to separate multiple email addresses.">
                                            <HelpCircle className="w-3.5 h-3.5 text-neutral-500 cursor-help" />
                                        </Tooltip>
                                    </label>
                                    <input
                                        className="input-field"
                                        placeholder="dan@example.com..."
                                        value={options.recipients}
                                        onChange={(e) =>
                                            onOptionsChange((prev) => ({ ...prev, recipients: e.target.value }))
                                        }
                                        list="share-modal-contacts"
                                    />
                                    <datalist id="share-modal-contacts">
                                        {contacts.map((c) => (
                                            <option key={c.id} value={c.email} />
                                        ))}
                                    </datalist>
                                </div>
                            </div>

                            {/* Progressive disclosure sections */}
                            <div className="space-y-2 pt-2 border-t border-neutral-800">
                                {context === 'upload' && (
                                    <>
                                        <button
                                            type="button"
                                            onClick={onToggleCollab}
                                            className="w-full flex items-center justify-between text-left py-2 text-sm font-medium text-neutral-300 hover:text-white transition"
                                        >
                                            <span className="flex items-center gap-2">
                                                Collaboration &amp; display
                                                {collabActiveCount > 0 && (
                                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-primary-950/50 text-primary-300 border border-primary-900">
                                                        {collabActiveCount} active
                                                    </span>
                                                )}
                                            </span>
                                            <ChevronDown
                                                className={`w-4 h-4 transition-transform ${openCollab ? 'rotate-180' : ''}`}
                                            />
                                        </button>
                                        {openCollab && (
                                            <div className="space-y-3 pb-2 pl-0.5">
                                                {featureReverseEmbed && (
                                                    <Checkbox
                                                        checked={advanced.allow_recipient_uploads}
                                                        onChange={(e) => {
                                                            const on = e.target.checked;
                                                            if (onToggleReverse) {
                                                                onToggleReverse(on);
                                                            } else {
                                                                onAdvancedChange((a) => ({
                                                                    ...a,
                                                                    allow_recipient_uploads: on,
                                                                    notify_recipient_upload: on
                                                                        ? true
                                                                        : a.notify_recipient_upload,
                                                                }));
                                                            }
                                                        }}
                                                        label="Recipients can upload (file request)"
                                                    />
                                                )}
                                                {!isReverse && (
                                                    <div>
                                                        <div className="flex items-center justify-between gap-2 mb-1">
                                                            <label className="label-form-compact !mb-0">Display mode</label>
                                                            {isLocked('view_mode') && <LockedBadge />}
                                                        </div>
                                                        <select
                                                            disabled={isLocked('view_mode')}
                                                            className="input-field disabled:opacity-60 disabled:cursor-not-allowed"
                                                            value={advanced.view_mode}
                                                            onChange={(e) =>
                                                                onAdvancedChange((a) => ({
                                                                    ...a,
                                                                    view_mode: e.target.value as 'auto' | 'list' | 'gallery',
                                                                }))
                                                            }
                                                        >
                                                            <option value="auto">Automatic</option>
                                                            <option value="list">List</option>
                                                            <option value="gallery">Photo gallery</option>
                                                        </select>
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </>
                                )}

                                <button
                                    type="button"
                                    onClick={onTogglePrivacy}
                                    className="w-full flex items-center justify-between text-left py-2 text-sm font-medium text-neutral-300 hover:text-white transition"
                                >
                                    <span className="flex items-center gap-2">
                                        Privacy &amp; notifications
                                        {privacyActiveCount > 0 && (
                                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-primary-950/50 text-primary-300 border border-primary-900">
                                                {privacyActiveCount} active
                                            </span>
                                        )}
                                    </span>
                                    <ChevronDown
                                        className={`w-4 h-4 transition-transform ${openPrivacy ? 'rotate-180' : ''}`}
                                    />
                                </button>
                                {openPrivacy && (
                                    <div className="space-y-3 pb-2 pl-0.5">
                                        {!isReverse && (
                                            <>
                                                <div className="flex items-center justify-between gap-2">
                                                    <div className={isLocked('strip_exif') ? 'opacity-65 pointer-events-none' : ''}>
                                                        <Checkbox
                                                            checked={advanced.strip_exif}
                                                            disabled={isLocked('strip_exif')}
                                                            onChange={(e) =>
                                                                onAdvancedChange((a) => ({
                                                                    ...a,
                                                                    strip_exif: e.target.checked,
                                                                }))
                                                            }
                                                            label="Strip EXIF & location metadata"
                                                        />
                                                    </div>
                                                    {isLocked('strip_exif') && <LockedBadge />}
                                                </div>
                                                <div className="flex items-center justify-between gap-2">
                                                    <div className={isLocked('notify_first_view') ? 'opacity-65 pointer-events-none' : ''}>
                                                        <Checkbox
                                                            checked={advanced.notify_first_view}
                                                            disabled={isLocked('notify_first_view')}
                                                            onChange={(e) =>
                                                                onAdvancedChange((a) => ({
                                                                    ...a,
                                                                    notify_first_view: e.target.checked,
                                                                }))
                                                            }
                                                            label="Notify on first view"
                                                        />
                                                    </div>
                                                    {isLocked('notify_first_view') && <LockedBadge />}
                                                </div>
                                                <div className="flex items-center justify-between gap-2">
                                                    <div className={isLocked('notify_first_download') ? 'opacity-65 pointer-events-none' : ''}>
                                                        <Checkbox
                                                            checked={advanced.notify_first_download}
                                                            disabled={isLocked('notify_first_download')}
                                                            onChange={(e) =>
                                                                onAdvancedChange((a) => ({
                                                                    ...a,
                                                                    notify_first_download: e.target.checked,
                                                                }))
                                                            }
                                                            label="Notify on first download"
                                                        />
                                                    </div>
                                                    {isLocked('notify_first_download') && <LockedBadge />}
                                                </div>
                                            </>
                                        )}

                                        <div className="flex items-center justify-between gap-2">
                                            <div className={isLocked('notify_recipient_upload') ? 'opacity-65 pointer-events-none' : ''}>
                                                <Checkbox
                                                    checked={advanced.notify_recipient_upload}
                                                    disabled={isLocked('notify_recipient_upload')}
                                                    onChange={(e) =>
                                                        onAdvancedChange((a) => ({
                                                            ...a,
                                                            notify_recipient_upload: e.target.checked,
                                                        }))
                                                    }
                                                    label="Notify on recipient upload"
                                                />
                                            </div>
                                            {isLocked('notify_recipient_upload') && <LockedBadge />}
                                        </div>

                                        <div className="flex items-center justify-between gap-2">
                                            <div className={isLocked('notify_expiry') ? 'opacity-65 pointer-events-none' : ''}>
                                                <Checkbox
                                                    checked={advanced.notify_expiry}
                                                    disabled={isLocked('notify_expiry')}
                                                    onChange={(e) =>
                                                        onAdvancedChange((a) => ({
                                                            ...a,
                                                            notify_expiry: e.target.checked,
                                                        }))
                                                    }
                                                    label="Reminder 24 hours before expiry"
                                                />
                                            </div>
                                            {isLocked('notify_expiry') && <LockedBadge />}
                                        </div>

                                        {!isReverse && featureWebhooks && (
                                            <div>
                                                <label className="label-form-compact">Webhook URL (optional)</label>
                                                <input
                                                    className="input-field font-mono text-sm"
                                                    type="url"
                                                    placeholder="https://hooks.example.com/…"
                                                    value={advanced.webhook_url}
                                                    onChange={(e) =>
                                                        onAdvancedChange((a) => ({
                                                            ...a,
                                                            webhook_url: e.target.value,
                                                        }))
                                                    }
                                                />
                                                <p className="text-[10px] text-neutral-500 mt-1">
                                                    Public https hosts only; private IPs require WEBHOOK_ALLOWLIST.
                                                </p>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>

                            <div className="flex justify-end gap-3 pt-4 border-t border-neutral-800">
                                <button
                                    type="button"
                                    onClick={onClose}
                                    className="text-neutral-400 hover:text-white px-4 py-2 transition"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    onClick={onSubmit}
                                    disabled={submitting || passwordMissing}
                                    className="bg-gradient-brand hover:brightness-90 disabled:opacity-45 disabled:pointer-events-none px-8 py-3 rounded-lg text-white font-bold transition btn-press shadow-lg shadow-primary-950/25"
                                >
                                    {submitLabel || (isReverse ? 'Create link' : 'Send')}
                                </button>
                            </div>
                        </motion.div>
                    </motion.div>
                </ModalPortal>
            )}
        </AnimatePresence>
    );
}
