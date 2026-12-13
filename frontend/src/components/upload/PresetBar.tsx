import { User, X } from 'lucide-react';
import { DEFAULT_ADMIN_PRESETS, type SharePresetConfig } from '../../lib/sharePresets';

export type SharePreset = Pick<SharePresetConfig, 'id' | 'label' | 'hint'> & {
    kind?: SharePresetConfig['kind'];
    scope?: SharePresetConfig['scope'];
};

/** Namespaced key so admin and personal presets with identical IDs never collide in selection or React keys. */
export function presetSelectionKey(p: Pick<SharePreset, 'id' | 'scope'>): string {
    return `${p.scope === 'user' ? 'user' : 'admin'}:${p.id}`;
}

export const SHARE_PRESETS: SharePreset[] = DEFAULT_ADMIN_PRESETS.map((p) => ({
    id: p.id,
    label: p.label,
    hint: p.hint,
    kind: p.kind,
    scope: p.scope,
}));

export type PresetBarProps = {
    presets?: SharePreset[];
    activeId: string | null;
    onSelect: (id: string) => void;
    onClear?: () => void;
    /** Subtle line under the pills, e.g. "Expires in 7 days · No password". */
    summary?: string;
    disabled?: boolean;
    className?: string;
};

export function PresetBar({
    presets = SHARE_PRESETS,
    activeId,
    onSelect,
    onClear,
    summary,
    disabled = false,
    className = '',
}: PresetBarProps) {
    if (!presets || presets.length === 0) {
        return summary ? (
            <div className={className}>
                <p className="px-0.5 text-xs text-neutral-500" aria-live="polite">{summary}</p>
            </div>
        ) : null;
    }

    return (
        <div className={className}>
            <div className="flex items-center gap-2">
                <div
                    role="radiogroup"
                    aria-label="Share preset"
                    className="-mx-1 flex flex-1 gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                >
                    {presets.map((p) => {
                        const key = presetSelectionKey(p);
                        const active = key === activeId || p.id === activeId;
                        return (
                            <button
                                key={key}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                title={p.hint || p.label}
                                disabled={disabled}
                                onClick={() => onSelect(key)}
                                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary-400 disabled:opacity-50 motion-reduce:transition-none ${
                                    active
                                        ? 'border-primary-400 bg-primary-950/40 text-primary-200'
                                        : 'border-neutral-700 text-neutral-400 hover:border-neutral-500 hover:text-white'
                                }`}
                            >
                                {p.scope === 'user' && (
                                    <User className="h-3 w-3 shrink-0 opacity-75" aria-hidden />
                                )}
                                <span>{p.label}</span>
                            </button>
                        );
                    })}
                </div>
                {activeId && onClear && (
                    <button
                        type="button"
                        onClick={onClear}
                        disabled={disabled}
                        title="Reset to default settings"
                        aria-label="Reset preset"
                        className="mb-1 inline-flex shrink-0 items-center gap-1 rounded-full border border-neutral-800 px-2.5 py-1 text-[11px] text-neutral-400 hover:border-neutral-600 hover:text-white transition"
                    >
                        <X className="h-3 w-3" aria-hidden />
                        Reset
                    </button>
                )}
            </div>
            {summary && (
                <p className="mt-1.5 px-0.5 text-xs text-neutral-500" aria-live="polite">
                    {summary}
                </p>
            )}
        </div>
    );
}
