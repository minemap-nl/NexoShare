import type { IngestResult } from './ingestXlsx';

const NUM_EPS = 1e-6;
const REL_EPS = 1e-9;

export type SelfCheckMismatch = {
    sheet: string;
    ref: string;
    cached: unknown;
    computed: unknown;
};

function normalizeError(v: unknown): string | null {
    if (v && typeof v === 'object' && 'error' in (v as object)) {
        return String((v as { error: string }).error)
            .replace(/^#/, '')
            .toUpperCase();
    }
    if (typeof v === 'string' && v.startsWith('#')) {
        return v.replace(/^#/, '').toUpperCase();
    }
    return null;
}

export function valuesAgree(cached: unknown, computed: unknown): boolean {
    const ce = normalizeError(cached);
    const ee = normalizeError(computed);
    if (ce != null || ee != null) return ce === ee;

    if (cached == null && (computed == null || computed === '')) return true;
    if (typeof cached === 'boolean' || typeof computed === 'boolean') {
        return Boolean(cached) === Boolean(computed);
    }
    if (typeof cached === 'number' && typeof computed === 'number') {
        if (!Number.isFinite(cached) && !Number.isFinite(computed)) return true;
        const abs = Math.abs(cached - computed);
        if (abs <= NUM_EPS) return true;
        const scale = Math.max(1, Math.abs(cached), Math.abs(computed));
        return abs / scale <= REL_EPS * 1e3; // slightly looser relative for large € totals
    }
    // Excel may cache number as text in edge cases
    if (typeof cached === 'string' && typeof computed === 'number') {
        const n = Number(cached.replace(',', '.'));
        if (Number.isFinite(n)) return valuesAgree(n, computed);
    }
    if (typeof computed === 'string' && typeof cached === 'number') {
        const n = Number(computed.replace(',', '.'));
        if (Number.isFinite(n)) return valuesAgree(cached, n);
    }
    return String(cached ?? '') === String(computed ?? '');
}

export function selfCheckAgainstCached(
    ingest: IngestResult,
    computedSheets: {
        name: string;
        cells: Record<string, { value?: unknown }>;
    }[]
): { ok: boolean; mismatches: SelfCheckMismatch[] } {
    const mismatches: SelfCheckMismatch[] = [];
    for (const sh of ingest.cached.sheets) {
        const out = computedSheets.find((s) => s.name === sh.name);
        if (!out) {
            mismatches.push({
                sheet: sh.name,
                ref: '(sheet)',
                cached: 'present',
                computed: 'missing',
            });
            continue;
        }
        for (const [ref, cell] of Object.entries(sh.cells)) {
            const got = out.cells[ref]?.value;
            if (!valuesAgree(cell.value, got)) {
                mismatches.push({
                    sheet: sh.name,
                    ref,
                    cached: cell.value,
                    computed: got,
                });
            }
        }
    }
    return { ok: mismatches.length === 0, mismatches };
}
