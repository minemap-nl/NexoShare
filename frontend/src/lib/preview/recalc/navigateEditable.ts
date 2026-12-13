import { cellRef, parseCellRef } from './colRef';

export type MoveDir = 'up' | 'down' | 'left' | 'right';

/** Excel-like: Enter = type-to-edit (arrows commit+move); Edit = F2/bar (arrows move caret). */
export type RecalcEditMode = 'enter' | 'edit';

const DELTA: Record<MoveDir, readonly [number, number]> = {
    up: [-1, 0],
    down: [1, 0],
    left: [0, -1],
    right: [0, 1],
};

export function stepRef(ref: string, dir: MoveDir): string | null {
    const p = parseCellRef(ref);
    if (!p) return null;
    const [dr, dc] = DELTA[dir];
    const row = p.row + dr;
    const col = p.col + dc;
    if (row < 1 || col < 0 || col > 16_383 || row > 1_048_576) return null;
    return cellRef(row, col);
}

/**
 * Next editable cell in a direction (like Excel on a protected sheet).
 * Skips non-editable cells; stops after a hard step limit.
 */
export function nextEditableRef(
    fromRef: string,
    dir: MoveDir,
    isEditable: (ref: string) => boolean,
    maxSteps = 400
): string | null {
    let cur = fromRef;
    for (let i = 0; i < maxSteps; i++) {
        const next = stepRef(cur, dir);
        if (!next) return null;
        if (isEditable(next)) return next;
        cur = next;
    }
    return null;
}

export function valuesEqual(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    if (typeof a === 'number' && typeof b === 'number') {
        return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 1e-9;
    }
    if (a == null && b == null) return true;
    return String(a ?? '') === String(b ?? '');
}
