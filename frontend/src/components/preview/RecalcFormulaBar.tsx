import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { matchListOption } from '../../lib/preview/recalc/matchListOption';
import type { MoveDir, RecalcEditMode } from '../../lib/preview/recalc/navigateEditable';

export type RecalcSelectionInfo = {
    sheet: string;
    ref: string;
    editable: boolean;
    formula?: string;
    displayValue: string;
    list: string[] | null;
};

type Props = {
    selection: RecalcSelectionInfo | null;
    draft: string;
    editing: boolean;
    editMode: RecalcEditMode;
    busy: boolean;
    inputError: string | null;
    /** Subtle notice (no separate banner). */
    notice?: string | null;
    /** Bump to force-open the list (e.g. after Silurus arrow click). */
    openListSignal?: number;
    /** Bump after cell select so we focus + select the input. */
    focusEditSignal?: number;
    onDraftChange: (v: string) => void;
    onStartEdit: (mode?: RecalcEditMode) => void;
    onCommit: (value?: string) => void | Promise<void>;
    onCommitAndMove: (
        dir: MoveDir,
        value?: string,
        opts?: { editableOnly?: boolean }
    ) => void | Promise<void>;
    onCancel: () => void;
    /** After Enter/Tab/Esc commit — return keyboard focus to the sheet. */
    onReturnFocusToSheet?: () => void;
};

function useIsCoarsePointer(): boolean {
    const [coarse, setCoarse] = useState(false);
    useEffect(() => {
        const mq = window.matchMedia('(pointer: coarse)');
        const apply = () => setCoarse(mq.matches);
        apply();
        mq.addEventListener('change', apply);
        return () => mq.removeEventListener('change', apply);
    }, []);
    return coarse;
}

/**
 * Formula-bar editing: always a text field; list cells are a combobox with typeahead.
 */
export function RecalcFormulaBar({
    selection,
    draft,
    editing,
    editMode,
    busy,
    inputError,
    notice,
    openListSignal = 0,
    focusEditSignal = 0,
    onDraftChange,
    onStartEdit,
    onCommit,
    onCommitAndMove,
    onCancel,
    onReturnFocusToSheet,
}: Props) {
    const inputRef = useRef<HTMLInputElement | null>(null);
    const wrapRef = useRef<HTMLDivElement | null>(null);
    const listRef = useRef<HTMLUListElement | null>(null);
    const skipBlurCommitRef = useRef(false);
    const [listOpen, setListOpen] = useState(false);
    const [listPos, setListPos] = useState({ top: 0, left: 0, width: 200 });
    const [highlight, setHighlight] = useState(0);
    const listId = useId();
    const coarse = useIsCoarsePointer();
    const hasList = Boolean(selection?.editable && selection.list && selection.list.length > 0);
    const shownValue = editing ? draft : selection?.displayValue || '';

    // Full list until the user changes the text (typeahead). Opening with "Nee" must show Ja+Nee.
    const filtered = useMemo(() => {
        if (!hasList || !selection?.list) return [];
        if (!listOpen) return selection.list;
        const baseline = (selection.displayValue || '').trim().toLowerCase();
        const q = (editing ? draft : selection.displayValue).trim().toLowerCase();
        if (!q || !editing || q === baseline) return selection.list;
        const hits = selection.list.filter((o) => o.toLowerCase().includes(q));
        return hits.length > 0 ? hits : selection.list;
    }, [hasList, selection?.list, selection?.displayValue, draft, editing, listOpen]);

    const placeList = () => {
        const rect = wrapRef.current?.getBoundingClientRect();
        if (rect) {
            setListPos({
                top: rect.bottom + 4,
                left: rect.left,
                width: Math.max(rect.width, 180),
            });
        }
    };

    const openList = () => {
        if (!selection?.editable || !hasList || busy) return;
        onStartEdit('edit');
        placeList();
        requestAnimationFrame(placeList);
        const opts = selection.list!;
        const cur = (draft || selection.displayValue).trim();
        const matched = matchListOption(cur, opts);
        const idx = matched ? opts.indexOf(matched) : 0;
        setHighlight(Math.max(0, idx));
        setListOpen(true);
        queueMicrotask(() => {
            inputRef.current?.focus();
        });
    };

    useEffect(() => {
        setListOpen(false);
        setHighlight(0);
    }, [selection?.ref]);

    useEffect(() => {
        if (!editing) setListOpen(false);
    }, [editing]);

    useEffect(() => {
        if (openListSignal > 0) openList();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [openListSignal]);

    useEffect(() => {
        if (focusEditSignal <= 0) return;
        if (!selection?.editable || busy) return;
        queueMicrotask(() => {
            const el = inputRef.current;
            if (!el) return;
            el.focus();
            // Enter mode / typed char: caret at end. Edit (F2): caret at end (Excel).
            // Only select-all when opening via bar click with full existing value.
            const len = el.value.length;
            el.setSelectionRange(len, len);
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [focusEditSignal]);

    useEffect(() => {
        if (editing && inputRef.current && document.activeElement !== inputRef.current) {
            // Keep focus when parent set editing without focus signal (e.g. key type-in)
            if (document.activeElement?.closest?.('[data-testid="excel-recalc-formula-bar"]')) {
                /* already in bar */
            }
        }
    }, [editing]);

    useEffect(() => {
        if (!listOpen) return;
        const onDoc = (ev: PointerEvent) => {
            const t = ev.target as Node;
            if (wrapRef.current?.contains(t) || listRef.current?.contains(t)) return;
            setListOpen(false);
        };
        document.addEventListener('pointerdown', onDoc, false);
        return () => document.removeEventListener('pointerdown', onDoc, false);
    }, [listOpen]);

    const returnToSheet = () => {
        // Blur would otherwise re-trigger commitFromInput via onBlur.
        skipBlurCommitRef.current = true;
        inputRef.current?.blur();
        onReturnFocusToSheet?.();
        window.setTimeout(() => {
            skipBlurCommitRef.current = false;
        }, 0);
    };

    const pick = (opt: string, ev?: React.SyntheticEvent, returnFocus = true) => {
        ev?.preventDefault();
        ev?.stopPropagation();
        onDraftChange(opt);
        setListOpen(false);
        void Promise.resolve(onCommit(opt)).then(() => {
            if (returnFocus) returnToSheet();
        });
    };

    const resolvedListValue = (): string | undefined => {
        if (hasList && selection?.list) {
            return matchListOption(draft, selection.list) ?? undefined;
        }
        return undefined;
    };

    const commitFromInput = (returnFocus = false) => {
        const finish = (p: void | Promise<void>) => {
            void Promise.resolve(p).then(() => {
                if (returnFocus) returnToSheet();
            });
        };
        const matched = resolvedListValue();
        if (hasList && selection?.list) {
            if (!matched) {
                // keep editing; parent commit will set error if forced
                finish(onCommit());
                return;
            }
            setListOpen(false);
            finish(onCommit(matched));
            return;
        }
        setListOpen(false);
        finish(onCommit());
    };

    const commitMove = (dir: MoveDir, editableOnly = false) => {
        const matched = resolvedListValue();
        setListOpen(false);
        void Promise.resolve(
            onCommitAndMove(dir, matched, editableOnly ? { editableOnly: true } : undefined)
        ).then(() => returnToSheet());
    };

    const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setListOpen(false);
            onCancel();
            returnToSheet();
            return;
        }

        // List open → arrows navigate options (Excel Alt+↓ first to open).
        if (listOpen && hasList && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            const max = filtered.length - 1;
            setHighlight((h) =>
                e.key === 'ArrowDown' ? Math.min(max, h + 1) : Math.max(0, h - 1)
            );
            return;
        }

        // Alt+ArrowDown opens list (Excel).
        if (hasList && e.altKey && e.key === 'ArrowDown') {
            e.preventDefault();
            openList();
            return;
        }

        // Enter mode: arrows confirm and move (Excel Enter mode).
        if (editMode === 'enter' && !listOpen) {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                commitMove('down');
                return;
            }
            if (e.key === 'ArrowUp') {
                e.preventDefault();
                commitMove('up');
                return;
            }
            if (e.key === 'ArrowLeft') {
                e.preventDefault();
                commitMove('left');
                return;
            }
            if (e.key === 'ArrowRight') {
                e.preventDefault();
                commitMove('right');
                return;
            }
        }

        // Edit mode + list closed: don't open list on plain ArrowDown.
        if (e.key === 'Enter') {
            e.preventDefault();
            if (hasList && listOpen && filtered[highlight]) {
                pick(filtered[highlight], undefined, true);
            } else {
                // Enter → one cell up/down (not next editable).
                commitMove(e.shiftKey ? 'up' : 'down', false);
            }
            return;
        }
        if (e.key === 'Tab') {
            e.preventDefault();
            // Tab → one cell left/right (same as sheet; do not skip to next input).
            commitMove(e.shiftKey ? 'left' : 'right', false);
            return;
        }
        if (!editing) onStartEdit('edit');
    };

    const lockedHint = selection?.formula
        ? `Formule, niet bewerkbaar: =${selection.formula}`
        : 'Niet bewerkbaar (geen invoer voor formules)';

    return (
        <div
            className="relative z-[60] flex h-[3.5rem] shrink-0 flex-col justify-center gap-0.5 border-b border-neutral-700/80 bg-neutral-900/95 px-2 py-1 text-sm text-neutral-100"
            data-testid="excel-recalc-formula-bar"
            data-preview-owns-keys=""
            role="group"
            aria-label="Rekenmodus invoerbalk"
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
        >
            <div className="flex h-8 min-w-0 items-center gap-2">
                <span
                    className="flex h-8 min-w-[4.5rem] shrink-0 items-center justify-center rounded border border-neutral-600 bg-black/40 px-2 font-mono text-xs text-teal-300"
                    data-testid="excel-recalc-name-box"
                >
                    {selection ? selection.ref : '—'}
                </span>

                {!selection && (
                    <span className="flex h-8 min-w-0 flex-1 items-center truncate text-xs text-neutral-500">
                        Selecteer een invoercel
                    </span>
                )}

                {selection && !selection.editable && (
                    <span
                        className="flex h-8 min-w-0 flex-1 items-center truncate rounded border border-neutral-700/60 bg-black/20 px-2 text-xs text-amber-200"
                        data-testid="excel-recalc-formula-hint"
                        title={lockedHint}
                    >
                        {lockedHint}
                    </span>
                )}

                {hasList && coarse && (
                    <select
                        className="select-field h-8 min-w-0 flex-1 py-0 text-sm"
                        value={
                            matchListOption(shownValue, selection!.list!) ??
                            selection!.list![0] ??
                            ''
                        }
                        disabled={busy}
                        onPointerDown={(e) => e.stopPropagation()}
                        onMouseDown={(e) => e.stopPropagation()}
                        onChange={(e) => {
                            const v = e.target.value;
                            onDraftChange(v);
                            void Promise.resolve(onCommit(v)).then(() => returnToSheet());
                        }}
                        data-testid="excel-recalc-dropdown"
                        aria-label={`Dropdown ${selection!.ref}`}
                    >
                        {selection!.list!.map((opt) => (
                            <option key={opt} value={opt}>
                                {opt}
                            </option>
                        ))}
                    </select>
                )}

                {selection?.editable && !(hasList && coarse) && (
                    <div ref={wrapRef} className="relative flex h-8 min-w-0 flex-1 items-stretch gap-1">
                        <input
                            ref={inputRef}
                            className={`input-field h-8 min-w-0 flex-1 py-0 text-sm leading-none ${
                                hasList ? 'text-left' : 'text-right font-mono'
                            }`}
                            value={shownValue}
                            readOnly={busy}
                            role={hasList ? 'combobox' : undefined}
                            aria-autocomplete={hasList ? 'list' : undefined}
                            aria-expanded={hasList ? listOpen : undefined}
                            aria-controls={hasList ? listId : undefined}
                            aria-haspopup={hasList ? 'listbox' : undefined}
                            data-testid={hasList ? 'excel-recalc-dropdown' : 'excel-recalc-input'}
                            aria-label={
                                hasList
                                    ? `Dropdown ${selection.ref}`
                                    : `Waarde ${selection.ref}`
                            }
                            aria-invalid={Boolean(inputError)}
                            aria-busy={busy || undefined}
                            inputMode={hasList ? 'text' : 'decimal'}
                            onFocus={() => onStartEdit('edit')}
                            onPointerDown={(e) => {
                                e.stopPropagation();
                                onStartEdit('edit');
                            }}
                            onChange={(e) => {
                                if (busy) return;
                                onStartEdit(editMode === 'enter' ? 'enter' : 'edit');
                                onDraftChange(e.target.value);
                                if (hasList && editMode === 'edit') {
                                    setListOpen(true);
                                    placeList();
                                    setHighlight(0);
                                }
                            }}
                            onBlur={() => {
                                if (skipBlurCommitRef.current) return;
                                if (listOpen) {
                                    // List option mousedown uses preventDefault; brief defer
                                    // so a real outside-click still commits.
                                    window.setTimeout(() => {
                                        if (skipBlurCommitRef.current) return;
                                        if (listRef.current?.contains(document.activeElement)) return;
                                        setListOpen(false);
                                        commitFromInput();
                                    }, 0);
                                    return;
                                }
                                commitFromInput();
                            }}
                            onKeyDown={onInputKeyDown}
                        />
                        {hasList && (
                            <button
                                type="button"
                                className="h-8 shrink-0 rounded border border-neutral-600 bg-neutral-800 px-2 text-neutral-300 hover:bg-neutral-700"
                                aria-label="Open lijst"
                                disabled={busy}
                                data-testid="excel-recalc-dropdown-toggle"
                                onMouseDown={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    if (listOpen) setListOpen(false);
                                    else openList();
                                }}
                            >
                                ▾
                            </button>
                        )}
                        {hasList &&
                            listOpen &&
                            createPortal(
                                <ul
                                    ref={listRef}
                                    id={listId}
                                    role="listbox"
                                    data-testid="excel-recalc-dropdown-list"
                                    className="fixed z-[99999] max-h-56 overflow-auto rounded-md border border-neutral-600 bg-neutral-900 py-1 shadow-2xl"
                                    style={{
                                        top: listPos.top,
                                        left: listPos.left,
                                        width: listPos.width,
                                        pointerEvents: 'auto',
                                    }}
                                    onPointerDown={(e) => e.stopPropagation()}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onClick={(e) => e.stopPropagation()}
                                >
                                    {filtered.map((opt, i) => (
                                        <li
                                            key={opt}
                                            role="option"
                                            aria-selected={opt === shownValue}
                                            data-testid={`excel-recalc-option-${opt}`}
                                            className={`cursor-pointer px-3 py-2 text-sm text-neutral-100 hover:bg-teal-900/60 ${
                                                i === highlight ? 'bg-teal-900/40' : ''
                                            }`}
                                            onMouseDown={(e) => {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                pick(opt, e);
                                            }}
                                        >
                                            {opt}
                                        </li>
                                    ))}
                                </ul>,
                                document.body
                            )}
                    </div>
                )}
            </div>

            <div className="flex h-3.5 min-w-0 items-center gap-2 overflow-hidden">
                <span
                    className="min-w-0 flex-1 truncate text-[10px] leading-none text-neutral-500"
                    data-testid="excel-recalc-edit-banner"
                    role="status"
                >
                    {notice ? `${notice}${busy ? ' · bezig…' : ''}` : '\u00a0'}
                </span>
                {inputError ? (
                    <span
                        className="max-w-[50%] shrink-0 truncate text-[10px] leading-none text-amber-300"
                        data-testid="excel-recalc-input-error"
                        role="alert"
                        title={inputError}
                    >
                        {inputError}
                    </span>
                ) : null}
            </div>
        </div>
    );
}
