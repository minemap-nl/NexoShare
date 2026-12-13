import React from 'react';
import { ChevronDown, Lock, Unlock } from 'lucide-react';
import { Checkbox } from '../ui/Checkbox';
import { UNITS, getUnitLabel } from '../../lib';
import type { SharePolicyField, SharePolicyValues } from '../../lib/sharePresets';

export type SharePolicyEditorProps = {
    mode: 'all' | 'share' | 'reverse';
    values: SharePolicyValues;
    lockedFields: SharePolicyField[];
    /** Fields already locked globally by admin (shown read-only inside presets). */
    globalLockedFields?: SharePolicyField[];
    allowLocking?: boolean;
    allowNeverExpire?: boolean;
    onChange: (nextValues: SharePolicyValues, nextLocked: SharePolicyField[]) => void;
};

function LockToggle({
    field,
    locked,
    globallyLocked,
    allowLocking,
    onToggle,
}: {
    field: SharePolicyField;
    locked: boolean;
    globallyLocked: boolean;
    allowLocking: boolean;
    onToggle: (field: SharePolicyField) => void;
}) {
    if (globallyLocked) {
        return (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-300">
                <Lock className="h-3 w-3" aria-hidden />
                Locked globally
            </span>
        );
    }
    if (!allowLocking) return null;
    return (
        <button
            type="button"
            onClick={() => onToggle(field)}
            aria-pressed={locked}
            title={locked ? 'Locked — users cannot change this value' : 'Default — pre-filled, users can still edit'}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                locked
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                    : 'border-neutral-700 bg-neutral-800/80 text-neutral-400 hover:border-neutral-600 hover:text-white'
            }`}
        >
            {locked ? <Lock className="h-3 w-3" aria-hidden /> : <Unlock className="h-3 w-3" aria-hidden />}
            <span>{locked ? 'Locked' : 'Default'}</span>
        </button>
    );
}

function PolicyRow({
    label,
    hint,
    field,
    locked,
    globallyLocked,
    allowLocking,
    onToggleLock,
    children,
}: {
    label: string;
    hint?: string;
    field: SharePolicyField;
    locked: boolean;
    globallyLocked: boolean;
    allowLocking: boolean;
    onToggleLock: (f: SharePolicyField) => void;
    children: React.ReactNode;
}) {
    return (
        <div
            className={`rounded-xl border px-4 py-3 transition ${
                globallyLocked
                    ? 'border-neutral-800 bg-black/25 opacity-65'
                    : locked
                        ? 'border-amber-500/25 bg-amber-500/[0.03]'
                        : 'border-neutral-800 bg-black/30'
            }`}
        >
            <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
                <div className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-white">{label}</span>
                    {hint && <span className="block text-xs text-neutral-500 mt-0.5">{hint}</span>}
                </div>
                <LockToggle
                    field={field}
                    locked={locked}
                    globallyLocked={globallyLocked}
                    allowLocking={allowLocking}
                    onToggle={onToggleLock}
                />
            </div>
            <div className={globallyLocked ? 'pointer-events-none' : ''}>{children}</div>
        </div>
    );
}

export function SharePolicyEditor({
    mode,
    values,
    lockedFields,
    globalLockedFields = [],
    allowLocking = false,
    allowNeverExpire = true,
    onChange,
}: SharePolicyEditorProps) {
    const lockedSet = new Set(lockedFields);
    const globalLockedSet = new Set(globalLockedFields);

    const setVal = (patch: Partial<SharePolicyValues>) => {
        onChange({ ...values, ...patch }, lockedFields);
    };

    const toggleLock = (field: SharePolicyField) => {
        if (globalLockedSet.has(field)) return;
        const next = lockedSet.has(field)
            ? lockedFields.filter((f) => f !== field)
            : [...lockedFields, field];
        onChange(values, next);
    };

    const showShare = mode === 'all' || mode === 'share';
    const showReverse = mode === 'all' || mode === 'reverse';

    return (
        <div className="space-y-4">
            {/* Shared / general policy rows */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <PolicyRow
                    label="Expiration"
                    hint={allowNeverExpire ? 'Set 0 for never expires' : 'Never-expire is disabled globally'}
                    field="expiration"
                    locked={lockedSet.has('expiration')}
                    globallyLocked={globalLockedSet.has('expiration')}
                    allowLocking={allowLocking}
                    onToggleLock={toggleLock}
                >
                    <div className="flex gap-2">
                        <input
                            type="number"
                            min={allowNeverExpire ? 0 : 1}
                            className="input-field w-20 py-2 text-center text-sm"
                            value={values.expirationVal ?? 1}
                            onChange={(e) => {
                                const minVal = allowNeverExpire ? 0 : 1;
                                const parsed = parseInt(e.target.value, 10);
                                setVal({
                                    expirationVal:
                                        e.target.value === '' || Number.isNaN(parsed)
                                            ? minVal
                                            : Math.max(minVal, parsed),
                                });
                            }}
                        />
                        <div className="relative flex-1">
                            <select
                                className="input-field appearance-none py-2 pr-9 text-sm"
                                value={values.expirationUnit || 'Weeks'}
                                onChange={(e) => setVal({ expirationUnit: e.target.value })}
                            >
                                {UNITS.map((u) => (
                                    <option key={u} value={u}>
                                        {getUnitLabel(values.expirationVal ?? 1, u)}
                                    </option>
                                ))}
                            </select>
                            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" />
                        </div>
                    </div>
                </PolicyRow>

                <PolicyRow
                    label="Require password"
                    hint="When enabled and locked, every share must have a password"
                    field="requirePassword"
                    locked={lockedSet.has('requirePassword')}
                    globallyLocked={globalLockedSet.has('requirePassword')}
                    allowLocking={allowLocking}
                    onToggleLock={toggleLock}
                >
                    <Checkbox
                        checked={!!values.requirePassword}
                        onChange={(e) => setVal({ requirePassword: e.target.checked })}
                        label="Require a password before creating link"
                    />
                </PolicyRow>
            </div>

            {/* Normal share fields */}
            {showShare && (
                <div className="space-y-3">
                    {mode === 'all' && (
                        <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-400 pt-2">
                            Normal shares
                        </h4>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <PolicyRow
                            label="View mode"
                            hint="How recipients browse shared files"
                            field="view_mode"
                            locked={lockedSet.has('view_mode')}
                            globallyLocked={globalLockedSet.has('view_mode')}
                            allowLocking={allowLocking}
                            onToggleLock={toggleLock}
                        >
                            <div className="relative">
                                <select
                                    className="input-field appearance-none py-2 pr-9 text-sm"
                                    value={values.view_mode || 'auto'}
                                    onChange={(e) => setVal({ view_mode: e.target.value as 'auto' | 'list' | 'gallery' })}
                                >
                                    <option value="auto">Automatic (gallery for media)</option>
                                    <option value="list">List view</option>
                                    <option value="gallery">Photo gallery</option>
                                </select>
                                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" />
                            </div>
                        </PolicyRow>

                        <PolicyRow
                            label="Max downloads"
                            hint="Leave empty or 0 for unlimited"
                            field="maxDownloads"
                            locked={lockedSet.has('maxDownloads')}
                            globallyLocked={globalLockedSet.has('maxDownloads')}
                            allowLocking={allowLocking}
                            onToggleLock={toggleLock}
                        >
                            <input
                                type="number"
                                min={0}
                                placeholder="Unlimited"
                                className="input-field py-2 text-sm"
                                value={values.maxDownloads ?? ''}
                                onChange={(e) =>
                                    setVal({
                                        maxDownloads: e.target.value ? Math.max(0, parseInt(e.target.value, 10) || 0) : null,
                                    })
                                }
                            />
                        </PolicyRow>

                        <PolicyRow
                            label="Strip EXIF & location"
                            hint="Removes GPS/camera metadata from uploaded photos"
                            field="strip_exif"
                            locked={lockedSet.has('strip_exif')}
                            globallyLocked={globalLockedSet.has('strip_exif')}
                            allowLocking={allowLocking}
                            onToggleLock={toggleLock}
                        >
                            <Checkbox
                                checked={!!values.strip_exif}
                                onChange={(e) => setVal({ strip_exif: e.target.checked })}
                                label="Strip EXIF metadata automatically"
                            />
                        </PolicyRow>

                        <PolicyRow
                            label="First view notification"
                            hint="Notify owner when link is first opened"
                            field="notify_first_view"
                            locked={lockedSet.has('notify_first_view')}
                            globallyLocked={globalLockedSet.has('notify_first_view')}
                            allowLocking={allowLocking}
                            onToggleLock={toggleLock}
                        >
                            <Checkbox
                                checked={!!values.notify_first_view}
                                onChange={(e) => setVal({ notify_first_view: e.target.checked })}
                                label="Notify on first view"
                            />
                        </PolicyRow>

                        <PolicyRow
                            label="First download notification"
                            hint="Notify owner on first download"
                            field="notify_first_download"
                            locked={lockedSet.has('notify_first_download')}
                            globallyLocked={globalLockedSet.has('notify_first_download')}
                            allowLocking={allowLocking}
                            onToggleLock={toggleLock}
                        >
                            <Checkbox
                                checked={!!values.notify_first_download}
                                onChange={(e) => setVal({ notify_first_download: e.target.checked })}
                                label="Notify on first download"
                            />
                        </PolicyRow>

                        <PolicyRow
                            label="Expiry reminder"
                            hint="Remind owner 24h before link expires"
                            field="notify_expiry"
                            locked={lockedSet.has('notify_expiry')}
                            globallyLocked={globalLockedSet.has('notify_expiry')}
                            allowLocking={allowLocking}
                            onToggleLock={toggleLock}
                        >
                            <Checkbox
                                checked={values.notify_expiry !== false}
                                onChange={(e) => setVal({ notify_expiry: e.target.checked })}
                                label="Send 24h expiry reminder"
                            />
                        </PolicyRow>
                    </div>
                </div>
            )}

            {/* Reverse share fields */}
            {showReverse && (
                <div className="space-y-3">
                    {mode === 'all' && (
                        <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-400 pt-2">
                            Reverse shares (File requests)
                        </h4>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <PolicyRow
                            label="Max upload size"
                            hint="Capped by the global server max size"
                            field="reverseMaxSize"
                            locked={lockedSet.has('reverseMaxSize')}
                            globallyLocked={globalLockedSet.has('reverseMaxSize')}
                            allowLocking={allowLocking}
                            onToggleLock={toggleLock}
                        >
                            <div className="flex gap-2">
                                <input
                                    type="number"
                                    min={1}
                                    className="input-field w-24 py-2 text-center text-sm"
                                    value={values.reverseMaxSizeVal ?? 1}
                                    onChange={(e) =>
                                        setVal({
                                            reverseMaxSizeVal: Math.max(1, parseInt(e.target.value, 10) || 1),
                                        })
                                    }
                                />
                                <div className="relative flex-1">
                                    <select
                                        className="input-field appearance-none py-2 pr-9 text-sm"
                                        value={values.reverseMaxSizeUnit || 'GB'}
                                        onChange={(e) =>
                                            setVal({ reverseMaxSizeUnit: e.target.value as 'MB' | 'GB' | 'TB' })
                                        }
                                    >
                                        <option value="MB">MB</option>
                                        <option value="GB">GB</option>
                                        <option value="TB">TB</option>
                                    </select>
                                    <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" />
                                </div>
                            </div>
                        </PolicyRow>

                        <PolicyRow
                            label="Recipient upload notification"
                            hint="Notify owner when files are uploaded"
                            field="notify_recipient_upload"
                            locked={lockedSet.has('notify_recipient_upload')}
                            globallyLocked={globalLockedSet.has('notify_recipient_upload')}
                            allowLocking={allowLocking}
                            onToggleLock={toggleLock}
                        >
                            <Checkbox
                                checked={values.notify_recipient_upload !== false}
                                onChange={(e) => setVal({ notify_recipient_upload: e.target.checked })}
                                label="Notify when recipient uploads"
                            />
                        </PolicyRow>

                        {mode === 'reverse' && (
                            <PolicyRow
                                label="Expiry reminder"
                                hint="Remind owner 24h before link expires"
                                field="notify_expiry"
                                locked={lockedSet.has('notify_expiry')}
                                globallyLocked={globalLockedSet.has('notify_expiry')}
                                allowLocking={allowLocking}
                                onToggleLock={toggleLock}
                            >
                                <Checkbox
                                    checked={values.notify_expiry !== false}
                                    onChange={(e) => setVal({ notify_expiry: e.target.checked })}
                                    label="Send 24h expiry reminder"
                                />
                            </PolicyRow>
                        )}
                    </div>

                    <PolicyRow
                        label="Default thank-you message"
                        hint="Shown to the uploader after files have been sent"
                        field="thankYouMessage"
                        locked={lockedSet.has('thankYouMessage')}
                        globallyLocked={globalLockedSet.has('thankYouMessage')}
                        allowLocking={allowLocking}
                        onToggleLock={toggleLock}
                    >
                        <input
                            className="input-field py-2 text-sm"
                            placeholder="e.g. Thanks for sending your files!"
                            value={values.thankYouMessage || ''}
                            onChange={(e) => setVal({ thankYouMessage: e.target.value })}
                        />
                    </PolicyRow>
                </div>
            )}

            {/* Default intro / share message */}
            <PolicyRow
                label={mode === 'reverse' ? 'Default instructions / message' : 'Default share message'}
                hint={
                    mode === 'reverse'
                        ? 'Shown on the upload page before recipients upload files'
                        : 'Pre-filled message shown to recipients on the share page'
                }
                field="message"
                locked={lockedSet.has('message')}
                globallyLocked={globalLockedSet.has('message')}
                allowLocking={allowLocking}
                onToggleLock={toggleLock}
            >
                <textarea
                    rows={2}
                    className="input-field py-2 text-sm"
                    placeholder="Optional default message..."
                    value={values.message || ''}
                    onChange={(e) => setVal({ message: e.target.value })}
                />
            </PolicyRow>
        </div>
    );
}
