/** 0-based column index → A1 letters */
export function colIndexToLetters(index: number): string {
    let n = index + 1;
    let s = '';
    while (n > 0) {
        const rem = (n - 1) % 26;
        s = String.fromCharCode(65 + rem) + s;
        n = Math.floor((n - 1) / 26);
    }
    return s;
}

/** A1 letters → 0-based column index */
export function lettersToColIndex(letters: string): number {
    let n = 0;
    for (const ch of letters.toUpperCase()) {
        n = n * 26 + (ch.charCodeAt(0) - 64);
    }
    return n - 1;
}

export function cellRef(row1Based: number, col0Based: number): string {
    return `${colIndexToLetters(col0Based)}${row1Based}`;
}

const REF_RE = /^([A-Za-z]+)(\d+)$/;

export function parseCellRef(ref: string): { row: number; col: number } | null {
    const m = REF_RE.exec(ref.trim());
    if (!m) return null;
    return { col: lettersToColIndex(m[1]), row: Number(m[2]) };
}
