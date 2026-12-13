import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RecalcController } from '../../lib/preview/recalc/RecalcController';
import {
    parseSilurusSelection,
    silurusAddressToA1,
} from '../../lib/preview/recalc/selectionAddress';
import { parseLocaleInput } from '../../lib/preview/recalc/parseLocaleInput';
import { matchListOption } from '../../lib/preview/recalc/matchListOption';
import {
    nextEditableRef,
    stepRef,
    valuesEqual,
    type MoveDir,
    type RecalcEditMode,
} from '../../lib/preview/recalc/navigateEditable';
import { ensureCellFullyVisible } from '../../lib/preview/recalc/viewerState';
import type { RecalcSelectionInfo } from './RecalcFormulaBar';
import type { SilurusXlsxControls } from '../../lib/preview/engines/excelSilurus';

export type { RecalcEditMode };

function formatDisplay(value: unknown): string {
    if (value == null) return '';
    if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
    if (typeof value === 'number') {
        return String(value).replace('.', ',');
    }
    if (typeof value === 'object' && value && 'error' in value) {
        return String((value as { error: string }).error);
    }
    return String(value);
}

function arrowToDir(key: string): MoveDir | null {
    if (key === 'ArrowUp') return 'up';
    if (key === 'ArrowDown') return 'down';
    if (key === 'ArrowLeft') return 'left';
    if (key === 'ArrowRight') return 'right';
    return null;
}

export type ExcelRecalcUi = {
    selection: RecalcSelectionInfo | null;
    draft: string;
    editing: boolean;
    editMode: RecalcEditMode;
    busy: boolean;
    inputError: string | null;
    focusEditSignal: number;
    setBusy: (b: boolean) => void;
    applySelectionFromSilurus: (sel: unknown) => void;
    applySelectionRef: (sheet: string, ref: string) => void;
    startEdit: (mode?: RecalcEditMode) => void;
    setEditMode: (mode: RecalcEditMode) => void;
    setDraft: (v: string) => void;
    commit: (override?: string) => Promise<boolean>;
    commitAndMove: (
        dir: MoveDir,
        override?: string,
        opts?: { editableOnly?: boolean }
    ) => Promise<boolean>;
    cancel: () => void;
    handleEscape: () => boolean;
    preferredSelectionRef: () => string | null;
    bindHostPointer: (
        host: HTMLElement,
        getControls: () => SilurusXlsxControls | null,
        onValidationArrowHit?: () => void
    ) => () => void;
    installTestHook: () => () => void;
};

export function useExcelRecalcUi(
    getCtrl: () => RecalcController | null,
    getControls: () => SilurusXlsxControls | null
): ExcelRecalcUi {
    const [selection, setSelection] = useState<RecalcSelectionInfo | null>(null);
    const [draft, setDraft] = useState('');
    const [editing, setEditing] = useState(false);
    const [editMode, setEditMode] = useState<RecalcEditMode>('enter');
    const [busy, setBusy] = useState(false);
    const [inputError, setInputError] = useState<string | null>(null);
    const [focusEditSignal, setFocusEditSignal] = useState(0);
    const selectionRef = useRef<RecalcSelectionInfo | null>(null);
    const draftRef = useRef(draft);
    const editingRef = useRef(editing);
    const editModeRef = useRef(editMode);
    const busyRef = useRef(busy);
    selectionRef.current = selection;
    draftRef.current = draft;
    editingRef.current = editing;
    editModeRef.current = editMode;
    busyRef.current = busy;

    const buildInfo = useCallback(
        (sheet: string, ref: string): RecalcSelectionInfo | null => {
            const ctrl = getCtrl();
            if (!ctrl || ctrl.mode !== 'edit') return null;
            const editable = ctrl.isEditable(sheet, ref);
            const formula = ctrl.cellFormula(sheet, ref);
            const list = ctrl.validationList(sheet, ref);
            const value = ctrl.cellValue(sheet, ref);
            return {
                sheet,
                ref,
                editable,
                formula,
                displayValue: formatDisplay(value),
                list,
            };
        },
        [getCtrl]
    );

    const paintSelection = useCallback(
        (info: RecalcSelectionInfo | null) => {
            const viewer = getControls()?.viewer;
            if (!viewer || !info) return;
            try {
                if (info.editable) {
                    viewer.setSelectionColor('rgba(13, 148, 136, 0.45)');
                } else if (info.formula) {
                    viewer.setSelectionColor('rgba(245, 158, 11, 0.4)');
                } else {
                    viewer.setSelectionColor('rgba(113, 113, 122, 0.35)');
                }
            } catch {
                /* optional */
            }
        },
        [getControls]
    );

    const adoptSelection = useCallback(
        (info: RecalcSelectionInfo | null, opts?: { focus?: boolean; mode?: RecalcEditMode }) => {
            const prev = selectionRef.current;
            const sameCell =
                Boolean(prev && info && prev.sheet === info.sheet && prev.ref === info.ref);
            setSelection(info);
            paintSelection(info);
            if (!sameCell) {
                setEditing(false);
                editingRef.current = false;
                setInputError(null);
                setDraft(info?.displayValue ?? '');
                draftRef.current = info?.displayValue ?? '';
            }
            if (opts?.focus && info?.editable) {
                const mode = opts.mode ?? 'edit';
                setEditMode(mode);
                editModeRef.current = mode;
                setEditing(true);
                editingRef.current = true;
                setFocusEditSignal((n) => n + 1);
            }
        },
        [paintSelection]
    );

    const moveToRef = useCallback(
        (sheet: string, ref: string) => {
            const info = buildInfo(sheet, ref);
            adoptSelection(info, { focus: false });
            const viewer = getControls()?.viewer;
            try {
                viewer?.setSelection(ref);
            } catch {
                /* ignore */
            }
            // Keep the active cell fully in view (not clipped at the frame edge).
            if (viewer) {
                void ensureCellFullyVisible(viewer, ref).catch(() => {
                    /* ignore */
                });
            }
        },
        [adoptSelection, buildInfo, getControls]
    );

    const applySelectionRef = useCallback(
        (sheet: string, ref: string) => {
            moveToRef(sheet, ref);
        },
        [moveToRef]
    );

    const applySelectionFromSilurus = useCallback(
        (sel: unknown) => {
            const ctrl = getCtrl();
            const viewer = getControls()?.viewer;
            if (!ctrl || ctrl.mode !== 'edit' || !viewer) {
                setSelection(null);
                setEditing(false);
                return;
            }
            const addr = parseSilurusSelection(sel);
            if (!addr) {
                setSelection(null);
                setEditing(false);
                return;
            }
            let ref: string;
            try {
                ref = silurusAddressToA1(addr);
            } catch {
                setSelection(null);
                return;
            }
            const sheet = viewer.sheetNames[viewer.sheetIndex] || ctrl.sheetNames()[0] || 'Sheet1';
            adoptSelection(buildInfo(sheet, ref));
        },
        [adoptSelection, buildInfo, getCtrl, getControls]
    );

    const startEdit = useCallback((mode: RecalcEditMode = 'edit') => {
        const sel = selectionRef.current;
        if (!sel?.editable) return;
        setInputError(null);
        if (!editingRef.current) {
            setDraft(sel.displayValue);
            draftRef.current = sel.displayValue;
        }
        setEditMode(mode);
        editModeRef.current = mode;
        setEditing(true);
        editingRef.current = true;
    }, []);

    const cancel = useCallback(() => {
        const sel = selectionRef.current;
        setEditing(false);
        editingRef.current = false;
        setInputError(null);
        setDraft(sel?.displayValue ?? '');
        draftRef.current = sel?.displayValue ?? '';
    }, []);

    /** Esc only cancels an in-progress edit — never clears selection / closes modal here. */
    const handleEscape = useCallback(() => {
        if (editingRef.current) {
            cancel();
            return true;
        }
        return false;
    }, [cancel]);

    const parseCommitValue = useCallback(
        (sel: RecalcSelectionInfo, raw: string): { ok: true; value: unknown } | { ok: false } => {
            const ctrl = getCtrl();
            if (!ctrl) return { ok: false };
            if (sel.list && sel.list.length > 0) {
                const matched = matchListOption(raw, sel.list);
                if (!matched) {
                    setInputError('Kies een optie uit de lijst (of typ een herkenbare waarde)');
                    setEditing(true);
                    editingRef.current = true;
                    return { ok: false };
                }
                return { ok: true, value: matched };
            }
            const parsed = parseLocaleInput(raw);
            if (parsed.ok) return { ok: true, value: parsed.value };
            const current = ctrl.cellValue(sel.sheet, sel.ref);
            if (typeof current === 'string' || current == null || current === '') {
                return { ok: true, value: raw };
            }
            setInputError(parsed.hint);
            setEditing(true);
            editingRef.current = true;
            return { ok: false };
        },
        [getCtrl]
    );

    const commit = useCallback(
        async (override?: string) => {
            const ctrl = getCtrl();
            const sel = selectionRef.current;
            if (!ctrl || !sel?.editable) return false;
            const raw = override ?? draftRef.current;
            const parsed = parseCommitValue(sel, raw);
            if (!parsed.ok) return false;

            const current = ctrl.cellValue(sel.sheet, sel.ref);
            // Skip no-op commits (blur after click without change → no remount flash).
            if (valuesEqual(current, parsed.value)) {
                setInputError(null);
                setEditing(false);
                editingRef.current = false;
                setDraft(sel.displayValue);
                draftRef.current = sel.displayValue;
                return true;
            }

            setInputError(null);
            setEditing(false);
            editingRef.current = false;
            await ctrl.commitEdit(sel.sheet, sel.ref, parsed.value);
            const next = formatDisplay(parsed.value);
            // Don't clobber a newer UI selection (user clicked another cell during commit).
            if (
                selectionRef.current?.sheet === sel.sheet &&
                selectionRef.current?.ref === sel.ref
            ) {
                setSelection({ ...sel, displayValue: next });
                setDraft(next);
                draftRef.current = next;
            }
            return true;
        },
        [getCtrl, parseCommitValue]
    );

    const commitAndMove = useCallback(
        async (dir: MoveDir, override?: string, opts?: { editableOnly?: boolean }) => {
            const sel = selectionRef.current;
            if (!sel) return false;
            const ok = await commit(override);
            if (!ok) return false;
            const ctrl = getCtrl();
            if (!ctrl) return true;
            // Default: one adjacent cell. Tab may pass editableOnly (next input).
            const next = opts?.editableOnly
                ? nextEditableRef(sel.ref, dir, (r) => ctrl.isEditable(sel.sheet, r)) ??
                  stepRef(sel.ref, dir)
                : stepRef(sel.ref, dir);
            if (next) moveToRef(sel.sheet, next);
            return true;
        },
        [commit, getCtrl, moveToRef]
    );

    // Sheet keyboard: arrows (own nav), F2, type-to-edit, Delete/Backspace.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const ctrl = getCtrl();
            const sel = selectionRef.current;
            if (!ctrl || ctrl.mode !== 'edit') return;
            const t = e.target as HTMLElement | null;
            if (
                t?.closest?.(
                    'input, textarea, select, [contenteditable="true"], button, a, [role="button"], [role="option"], [role="listbox"]'
                )
            ) {
                return;
            }
            if (e.ctrlKey || e.metaKey || e.altKey) return;

            if (e.key === 'Escape') {
                if (handleEscape()) e.preventDefault();
                return;
            }

            if (busyRef.current) return;

            if (e.key === 'F2') {
                if (!sel?.editable) return;
                e.preventDefault();
                if (editingRef.current) {
                    const next: RecalcEditMode =
                        editModeRef.current === 'edit' ? 'enter' : 'edit';
                    setEditMode(next);
                    editModeRef.current = next;
                    setFocusEditSignal((n) => n + 1);
                } else {
                    startEdit('edit');
                    setFocusEditSignal((n) => n + 1);
                }
                return;
            }

            // Own arrow navigation while Ready: one cell at a time (incl. locked).
            if (!editingRef.current && sel) {
                const dir = arrowToDir(e.key);
                if (dir) {
                    e.preventDefault();
                    e.stopPropagation();
                    const next = stepRef(sel.ref, dir);
                    if (next) moveToRef(sel.sheet, next);
                    return;
                }

                // Enter: always one cell vertically (locked or input).
                if (e.key === 'Enter') {
                    e.preventDefault();
                    if (sel.editable) {
                        void commitAndMove(e.shiftKey ? 'up' : 'down');
                    } else {
                        const next = stepRef(sel.ref, e.shiftKey ? 'up' : 'down');
                        if (next) moveToRef(sel.sheet, next);
                    }
                    return;
                }
                // Tab: always one cell (A4→B4), never skip to next input (that was A4→D4).
                if (e.key === 'Tab') {
                    e.preventDefault();
                    if (sel.editable) {
                        void commitAndMove(e.shiftKey ? 'left' : 'right');
                    } else {
                        const next = stepRef(sel.ref, e.shiftKey ? 'left' : 'right');
                        if (next) moveToRef(sel.sheet, next);
                    }
                    return;
                }
            }

            if (!sel?.editable) return;

            if ((e.key === 'Delete' || e.key === 'Backspace') && !editingRef.current) {
                e.preventDefault();
                if (e.key === 'Delete') {
                    void commit('');
                } else {
                    // Backspace → Enter mode with empty cell
                    setDraft('');
                    draftRef.current = '';
                    setEditMode('enter');
                    editModeRef.current = 'enter';
                    setEditing(true);
                    editingRef.current = true;
                    setFocusEditSignal((n) => n + 1);
                }
                return;
            }

            // Printable → Enter mode
            if (e.key.length === 1 && !editingRef.current) {
                e.preventDefault();
                setEditMode('enter');
                editModeRef.current = 'enter';
                setEditing(true);
                editingRef.current = true;
                setDraft(e.key);
                draftRef.current = e.key;
                setInputError(null);
                setFocusEditSignal((n) => n + 1);
            }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [commit, commitAndMove, getCtrl, handleEscape, moveToRef, startEdit]);

    const bindHostPointer = useCallback(
        (
            host: HTMLElement,
            getC: () => SilurusXlsxControls | null,
            onValidationArrowHit?: () => void
        ) => {
            const onPointer = (ev: Event) => {
                const pe = ev as PointerEvent | MouseEvent;
                const ctrl = getCtrl();
                const viewer = getC()?.viewer;
                if (!ctrl || ctrl.mode !== 'edit' || !viewer) return;
                const addr = viewer.getCellAt(pe.clientX, pe.clientY);
                if (!addr) return;
                let ref: string;
                try {
                    if (addr.row >= 1 && addr.col >= 1) ref = silurusAddressToA1(addr);
                    else ref = silurusAddressToA1({ row: addr.row + 1, col: addr.col + 1 });
                } catch {
                    return;
                }
                const sheet =
                    viewer.sheetNames[viewer.sheetIndex] || ctrl.sheetNames()[0] || 'Sheet1';
                const info = buildInfo(sheet, ref);

                let arrowHit = false;
                if (
                    ev.type === 'pointerup' &&
                    info?.list &&
                    info.list.length > 0 &&
                    onValidationArrowHit &&
                    viewer.getCellViewportRect
                ) {
                    try {
                        const cellRect = viewer.getCellViewportRect(ref);
                        const canvas = host.querySelector('canvas');
                        const box = (canvas || host).getBoundingClientRect();
                        if (cellRect && box) {
                            const localX = pe.clientX - box.left;
                            const arrowLeft = cellRect.x + cellRect.width - 20;
                            if (localX >= arrowLeft && localX <= cellRect.x + cellRect.width + 4) {
                                arrowHit = true;
                            }
                        }
                    } catch {
                        /* ignore */
                    }
                }

                adoptSelection(info, { focus: false });
                if (arrowHit) onValidationArrowHit?.();

                if (ev.type === 'dblclick' && info?.editable) {
                    adoptSelection(info, { focus: true, mode: 'edit' });
                }
            };

            host.addEventListener('pointerup', onPointer);
            host.addEventListener('dblclick', onPointer);
            return () => {
                host.removeEventListener('pointerup', onPointer);
                host.removeEventListener('dblclick', onPointer);
            };
        },
        [adoptSelection, buildInfo, getCtrl]
    );

    const installTestHook = useCallback(() => {
        const api = {
            getCellCenter: (ref: string) => {
                const viewer = getControls()?.viewer;
                if (!viewer?.getCellViewportRect) return null;
                const rect = viewer.getCellViewportRect(ref);
                if (!rect) return null;
                const host = document.querySelector(
                    '[data-testid="excel-preview-host"]'
                ) as HTMLElement | null;
                const canvas = host?.querySelector('canvas');
                const box = (canvas || host)?.getBoundingClientRect();
                if (!box) return null;
                return {
                    x: box.left + rect.x + rect.width / 2,
                    y: box.top + rect.y + rect.height / 2,
                };
            },
            getCellValue: (ref: string) => {
                const c = getCtrl();
                const sheet =
                    getControls()?.viewer.sheetNames[getControls()!.viewer.sheetIndex] ||
                    c?.sheetNames()[0] ||
                    'Sheet1';
                return c?.cellValue(sheet, ref) ?? null;
            },
            getSelection: () => selectionRef.current,
            mode: () => getCtrl()?.mode ?? 'readonly',
        };
        (window as unknown as { __NEXO_RECALC__?: typeof api }).__NEXO_RECALC__ = api;
        return () => {
            delete (window as unknown as { __NEXO_RECALC__?: typeof api }).__NEXO_RECALC__;
        };
    }, [getControls, getCtrl]);

    const preferredSelectionRef = useCallback(() => selectionRef.current?.ref ?? null, []);

    return useMemo(
        () => ({
            selection,
            draft,
            editing,
            editMode,
            busy,
            inputError,
            focusEditSignal,
            setBusy,
            applySelectionFromSilurus,
            applySelectionRef,
            startEdit,
            setEditMode: (mode: RecalcEditMode) => {
                setEditMode(mode);
                editModeRef.current = mode;
            },
            setDraft: (v: string) => {
                draftRef.current = v;
                setDraft(v);
                setInputError(null);
            },
            commit,
            commitAndMove,
            cancel,
            handleEscape,
            preferredSelectionRef,
            bindHostPointer,
            installTestHook,
        }),
        [
            selection,
            draft,
            editing,
            editMode,
            busy,
            inputError,
            focusEditSignal,
            applySelectionFromSilurus,
            applySelectionRef,
            startEdit,
            commit,
            commitAndMove,
            cancel,
            handleEscape,
            preferredSelectionRef,
            bindHostPointer,
            installTestHook,
        ]
    );
}
