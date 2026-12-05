export type SharePreset = {
    id: string;
    label: string;
    hint: string;
};

export const SHARE_PRESETS: SharePreset[] = [
    { id: 'quick', label: 'Snel delen', hint: 'Korte link, geen extra opties' },
    { id: 'business', label: 'Zakelijk', hint: 'Eén week, klaar voor klanten' },
    { id: 'living', label: 'Levende map', hint: 'Blijvende link die je later bijwerkt' },
    { id: 'request', label: 'Bestanden opvragen', hint: 'Laat anderen bestanden uploaden' },
];

export type PresetBarProps = {
    activeId: string | null;
    onSelect: (id: string) => void;
    /** Subtle line under the pills, e.g. "Verloopt over 7 dagen · Geen wachtwoord". */
    summary?: string;
    disabled?: boolean;
    className?: string;
};

export function PresetBar({ activeId, onSelect, summary, disabled = false, className = '' }: PresetBarProps) {
    return (
        <div className={className}>
            <div
                role="radiogroup"
                aria-label="Share preset"
                className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
                {SHARE_PRESETS.map(p => {
                    const active = p.id === activeId;
                    return (
                        <button
                            key={p.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            title={p.hint}
                            disabled={disabled}
                            onClick={() => onSelect(p.id)}
                            className={`shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary-400 disabled:opacity-50 motion-reduce:transition-none ${
                                active
                                    ? 'border-primary-400 bg-primary-950/40 text-primary-200'
                                    : 'border-neutral-700 text-neutral-400 hover:border-neutral-500 hover:text-white'
                            }`}
                        >
                            {p.label}
                        </button>
                    );
                })}
            </div>
            {summary && <p className="mt-1.5 px-0.5 text-xs text-neutral-500" aria-live="polite">{summary}</p>}
        </div>
    );
}
