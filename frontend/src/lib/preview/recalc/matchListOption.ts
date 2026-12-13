/**
 * Resolve typed dropdown text to a list option (case-insensitive).
 * Only returns when the match is unambiguous — never silently picks the
 * shortest of several prefixes (e.g. "N" vs Nederland/Noorwegen).
 */
export function matchListOption(raw: string, list: string[]): string | null {
    const t = raw.trim();
    if (!t || list.length === 0) return null;

    const exact = list.find((o) => o === t);
    if (exact !== undefined) return exact;

    const lower = t.toLowerCase();
    const ci = list.find((o) => o.toLowerCase() === lower);
    if (ci !== undefined) return ci;

    const prefixes = list.filter((o) => o.toLowerCase().startsWith(lower));
    if (prefixes.length === 1) return prefixes[0];
    if (prefixes.length > 1) return null;

    const includes = list.filter((o) => o.toLowerCase().includes(lower));
    if (includes.length === 1) return includes[0];
    if (includes.length > 1) return null;

    // Unique closest by edit distance (reject ties / too far)
    let best: string | null = null;
    let bestDist = Infinity;
    let tie = false;
    for (const o of list) {
        const d = editDistance(lower, o.toLowerCase());
        if (d < bestDist) {
            bestDist = d;
            best = o;
            tie = false;
        } else if (d === bestDist) {
            tie = true;
        }
    }
    if (best == null || tie) return null;
    const maxLen = Math.max(lower.length, best.length);
    if (bestDist > Math.max(2, Math.ceil(maxLen / 2))) return null;
    return best;
}

function editDistance(a: string, b: string): number {
    const m = a.length;
    const n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;
    const prev = new Array<number>(n + 1);
    const cur = new Array<number>(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
        cur[0] = i;
        for (let j = 1; j <= n; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
        }
        for (let j = 0; j <= n; j++) prev[j] = cur[j];
    }
    return prev[n];
}
