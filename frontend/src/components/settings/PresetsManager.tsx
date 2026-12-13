import React, { useState } from 'react';
import { Plus, Pencil, Trash2, RotateCcw, Check, X, Upload, Share2 } from 'lucide-react';
import {
    DEFAULT_ADMIN_PRESETS,
    DEFAULT_SHARE_DEFAULTS,
    makePresetId,
    summarizePreset,
    type SharePolicyField,
    type SharePresetConfig,
} from '../../lib/sharePresets';
import { SharePolicyEditor } from './SharePolicyEditor';

export type PresetsManagerProps = {
    scope: 'admin' | 'user';
    presets: SharePresetConfig[];
    globalLockedFields?: SharePolicyField[];
    allowNeverExpire?: boolean;
    featureReverseEnabled?: boolean;
    onChange: (next: SharePresetConfig[]) => void;
    disabled?: boolean;
};

export type PresetEditingIndex = number | 'new' | null;

/**
 * Keep the edit form attached to the same preset after a list deletion.
 * Deleting a lower index shifts later items; deleting the edited row cancels edit.
 */
export function adjustEditingIndexAfterRemove(
    editingIndex: PresetEditingIndex,
    removedIdx: number
): PresetEditingIndex {
    if (editingIndex === null || editingIndex === 'new') return editingIndex;
    if (editingIndex === removedIdx) return null;
    if (editingIndex > removedIdx) return editingIndex - 1;
    return editingIndex;
}

export function PresetsManager({
    scope,
    presets,
    globalLockedFields = [],
    allowNeverExpire = true,
    featureReverseEnabled = true,
    onChange,
    disabled = false,
}: PresetsManagerProps) {
    const [editingIndex, setEditingIndex] = useState<PresetEditingIndex>(null);
    const [draft, setDraft] = useState<SharePresetConfig | null>(null);

    const startCreate = (kind: 'share' | 'reverse') => {
        const existing = new Set(presets.map((p) => p.id));
        const label = kind === 'reverse' ? 'New file request' : 'New share preset';
        setDraft({
            id: makePresetId(label, existing),
            label,
            hint: '',
            kind,
            enabled: true,
            scope,
            values: {
                expirationVal: DEFAULT_SHARE_DEFAULTS.values.expirationVal,
                expirationUnit: DEFAULT_SHARE_DEFAULTS.values.expirationUnit,
                view_mode: 'auto',
                strip_exif: false,
                notify_expiry: true,
                notify_recipient_upload: kind === 'reverse',
                reverseMaxSizeVal: 1,
                reverseMaxSizeUnit: 'GB',
            },
            lockedFields: [],
        });
        setEditingIndex('new');
    };

    const startEdit = (idx: number) => {
        const target = presets[idx];
        setDraft({
            ...target,
            values: { ...(target.values || {}) },
            lockedFields: [...(target.lockedFields || [])],
        });
        setEditingIndex(idx);
    };

    const cancelEdit = () => {
        setEditingIndex(null);
        setDraft(null);
    };

    const saveDraft = () => {
        if (!draft) return;
        const trimmedLabel = draft.label.trim();
        if (!trimmedLabel) return;
        const existingIds = new Set(
            presets.filter((_, idx) => idx !== editingIndex).map((p) => p.id)
        );
        const finalId =
            editingIndex === 'new'
                ? makePresetId(trimmedLabel, existingIds)
                : draft.id;
        const clean: SharePresetConfig = {
            ...draft,
            id: finalId,
            label: trimmedLabel,
            hint: draft.hint?.trim() || undefined,
            scope,
            lockedFields: scope === 'admin' ? (draft.lockedFields || []) : [],
        };
        if (editingIndex === 'new') {
            onChange([...presets, clean]);
        } else if (typeof editingIndex === 'number') {
            onChange(presets.map((p, idx) => (idx === editingIndex ? clean : p)));
        }
        cancelEdit();
    };

    const removePreset = (idx: number) => {
        onChange(presets.filter((_, i) => i !== idx));
        const nextIndex = adjustEditingIndexAfterRemove(editingIndex, idx);
        if (nextIndex === null) {
            cancelEdit();
        } else if (nextIndex !== editingIndex) {
            setEditingIndex(nextIndex);
        }
    };

    const toggleEnabled = (idx: number) => {
        onChange(
            presets.map((p, i) => (i === idx ? { ...p, enabled: p.enabled === false ? true : false } : p))
        );
    };

    const resetDefaults = () => {
        onChange(
            DEFAULT_ADMIN_PRESETS.map((p) => ({
                ...p,
                values: { ...p.values },
                lockedFields: [...(p.lockedFields || [])],
            }))
        );
        cancelEdit();
    };

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                    <button
                        type="button"
                        disabled={disabled || presets.length >= 20}
                        onClick={() => startCreate('share')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-primary-500/40 bg-primary/15 px-3 py-1.5 text-xs font-semibold text-primary-200 transition hover:bg-primary/25 disabled:opacity-40"
                    >
                        <Plus className="h-3.5 w-3.5" aria-hidden />
                        Normal share preset
                    </button>
                    {featureReverseEnabled && (
                        <button
                            type="button"
                            disabled={disabled || presets.length >= 20}
                            onClick={() => startCreate('reverse')}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-40"
                        >
                            <Plus className="h-3.5 w-3.5" aria-hidden />
                            Reverse share preset
                        </button>
                    )}
                </div>
                {scope === 'admin' && (
                    <button
                        type="button"
                        disabled={disabled}
                        onClick={resetDefaults}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-700 px-3 py-1.5 text-xs font-medium text-neutral-400 transition hover:bg-neutral-800 hover:text-white disabled:opacity-40"
                    >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                        Reset defaults
                    </button>
                )}
            </div>

            {presets.length === 0 && editingIndex === null && (
                <div className="rounded-xl border border-dashed border-neutral-800 bg-black/20 p-6 text-center text-sm text-neutral-500">
                    No presets configured yet. Add a normal share or reverse share preset above.
                </div>
            )}

            {/* Existing presets list */}
            <div className="space-y-2">
                {presets.map((preset, idx) => {
                    const isEditingThis = editingIndex === idx;
                    const isReverse = preset.kind === 'reverse';
                    const isEnabled = preset.enabled !== false;

                    return (
                        <div
                            key={preset.id}
                            className={`rounded-xl border transition ${
                                isEditingThis
                                    ? 'border-primary-400/50 bg-neutral-900'
                                    : 'border-neutral-800 bg-black/35'
                            } ${!isEnabled && !isEditingThis ? 'opacity-60' : ''}`}
                        >
                            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                                <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="font-semibold text-white">{preset.label}</span>
                                        <span
                                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                                                isReverse
                                                    ? 'border-sky-700/60 bg-sky-950/60 text-sky-300'
                                                    : 'border-primary-800/60 bg-primary-950/50 text-primary-300'
                                            }`}
                                        >
                                            {isReverse ? (
                                                <Upload className="h-2.5 w-2.5" aria-hidden />
                                            ) : (
                                                <Share2 className="h-2.5 w-2.5" aria-hidden />
                                            )}
                                            {isReverse ? 'Reverse' : 'Share'}
                                        </span>
                                        {!isEnabled && (
                                            <span className="rounded-full bg-neutral-800 px-2 py-0.5 text-[10px] font-semibold uppercase text-neutral-400">
                                                Hidden
                                            </span>
                                        )}
                                    </div>
                                    <p className="mt-0.5 truncate text-xs text-neutral-400">
                                        {preset.hint ? `${preset.hint} · ` : ''}
                                        {summarizePreset(preset)}
                                    </p>
                                </div>

                                <div className="flex shrink-0 items-center gap-1.5">
                                    {scope === 'admin' && (
                                        <button
                                            type="button"
                                            disabled={disabled}
                                            onClick={() => toggleEnabled(idx)}
                                            className="rounded-lg border border-neutral-700 px-2.5 py-1 text-xs font-medium text-neutral-300 transition hover:bg-neutral-800 hover:text-white"
                                        >
                                            {isEnabled ? 'Disable' : 'Enable'}
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        disabled={disabled}
                                        onClick={() => (isEditingThis ? cancelEdit() : startEdit(idx))}
                                        aria-label={`Edit ${preset.label}`}
                                        className="rounded-lg border border-neutral-700 p-1.5 text-neutral-300 transition hover:bg-neutral-800 hover:text-white"
                                    >
                                        <Pencil className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                        type="button"
                                        disabled={disabled}
                                        onClick={() => removePreset(idx)}
                                        aria-label={`Delete ${preset.label}`}
                                        className="rounded-lg border border-red-900/50 p-1.5 text-red-400 transition hover:bg-red-950/50 hover:text-red-300"
                                    >
                                        <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                </div>
                            </div>

                            {isEditingThis && draft && (
                                <div className="border-t border-neutral-800 p-4 space-y-4">
                                    <PresetDraftFields
                                        draft={draft}
                                        scope={scope}
                                        globalLockedFields={globalLockedFields}
                                        allowNeverExpire={allowNeverExpire}
                                        featureReverseEnabled={featureReverseEnabled}
                                        onChange={setDraft}
                                        onCancel={cancelEdit}
                                        onSave={saveDraft}
                                    />
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>

            {/* New preset inline creator */}
            {editingIndex === 'new' && draft && (
                <div className="rounded-xl border border-primary-400/50 bg-neutral-900 p-4 space-y-4">
                    <h4 className="text-sm font-bold text-white">
                        New {draft.kind === 'reverse' ? 'reverse share' : 'normal share'} preset
                    </h4>
                    <PresetDraftFields
                        draft={draft}
                        scope={scope}
                        globalLockedFields={globalLockedFields}
                        allowNeverExpire={allowNeverExpire}
                        featureReverseEnabled={featureReverseEnabled}
                        onChange={setDraft}
                        onCancel={cancelEdit}
                        onSave={saveDraft}
                    />
                </div>
            )}
        </div>
    );
}

function PresetDraftFields({
    draft,
    scope,
    globalLockedFields,
    allowNeverExpire,
    featureReverseEnabled,
    onChange,
    onCancel,
    onSave,
}: {
    draft: SharePresetConfig;
    scope: 'admin' | 'user';
    globalLockedFields: SharePolicyField[];
    allowNeverExpire: boolean;
    featureReverseEnabled: boolean;
    onChange: (next: SharePresetConfig) => void;
    onCancel: () => void;
    onSave: () => void;
}) {
    return (
        <>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                    <label className="label-form-compact">Preset name</label>
                    <input
                        className="input-field py-2 text-sm"
                        maxLength={60}
                        placeholder="e.g. Client delivery"
                        value={draft.label}
                        onChange={(e) => onChange({ ...draft, label: e.target.value })}
                    />
                </div>
                <div>
                    <label className="label-form-compact">Short description (optional)</label>
                    <input
                        className="input-field py-2 text-sm"
                        maxLength={160}
                        placeholder="e.g. 7 days, EXIF stripped"
                        value={draft.hint || ''}
                        onChange={(e) => onChange({ ...draft, hint: e.target.value })}
                    />
                </div>
                <div>
                    <label className="label-form-compact">Preset type</label>
                    <select
                        className="input-field py-2 text-sm"
                        value={draft.kind}
                        onChange={(e) =>
                            onChange({ ...draft, kind: e.target.value as 'share' | 'reverse' })
                        }
                    >
                        <option value="share">Normal share (send files)</option>
                        {featureReverseEnabled && (
                            <option value="reverse">Reverse share (request files)</option>
                        )}
                    </select>
                </div>
            </div>

            <SharePolicyEditor
                mode={draft.kind}
                values={draft.values}
                lockedFields={draft.lockedFields || []}
                globalLockedFields={globalLockedFields}
                allowLocking={scope === 'admin'}
                allowNeverExpire={allowNeverExpire}
                onChange={(values, lockedFields) =>
                    onChange({ ...draft, values, lockedFields })
                }
            />

            <div className="flex justify-end gap-2 pt-2 border-t border-neutral-800">
                <button
                    type="button"
                    onClick={onCancel}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-700 px-3.5 py-2 text-xs font-semibold text-neutral-300 transition hover:bg-neutral-800 hover:text-white"
                >
                    <X className="h-3.5 w-3.5" aria-hidden />
                    Cancel
                </button>
                <button
                    type="button"
                    disabled={!draft.label.trim()}
                    onClick={onSave}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-primary-400 px-4 py-2 text-xs font-bold text-[#04201c] transition hover:brightness-105 disabled:opacity-40"
                >
                    <Check className="h-3.5 w-3.5" aria-hidden />
                    Apply preset
                </button>
            </div>
        </>
    );
}
