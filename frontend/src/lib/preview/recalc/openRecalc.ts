import type { BookInput } from 'xlcalc/core';
import { RECALC_CAPS, type RecalcCapReason, recalcCapMessage } from './caps';
import { ingestXlsxForRecalc, type IngestResult } from './ingestXlsx';
import { computeBook, openSession } from './engine';
import { selfCheckAgainstCached } from './selfCheck';
import { encodeCellPatch, patchOoxmlCachedValues, type PatchedCell } from './patchOoxmlValues';
import type { Session } from 'xlcalc/core';

export type RecalcMode = 'edit' | 'readonly';

export type RecalcOpenResult = {
    mode: RecalcMode;
    reason?: RecalcCapReason;
    message?: string;
    ingest: IngestResult;
    session: Session | null;
    /** Original bytes (never mutated) */
    originalBytes: ArrayBuffer;
    metrics: {
        computeMs: number;
        formulaCount: number;
        cellCount: number;
        heapMb?: number;
    };
};

function heapMb(): number | undefined {
    const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    return mem ? mem.usedJSHeapSize / (1024 * 1024) : undefined;
}

function readonly(
    ingest: IngestResult,
    originalBytes: ArrayBuffer,
    reason: RecalcCapReason,
    computeMs: number,
    detail?: { blockedFunctions?: string[]; mismatches?: { sheet: string; ref: string }[] }
): RecalcOpenResult {
    return {
        mode: 'readonly',
        reason,
        message: recalcCapMessage(reason, detail),
        ingest,
        session: null,
        originalBytes,
        metrics: {
            computeMs,
            formulaCount: ingest.formulaCount,
            cellCount: ingest.cellCount,
            heapMb: heapMb(),
        },
    };
}

/**
 * Ingest → caps → compute with closures → self-check vs cached `<v>`.
 * Edit mode only when self-check passes and no security/spill/size gates fire.
 */
export async function openRecalcFromBytes(bytes: ArrayBuffer): Promise<RecalcOpenResult> {
    if (bytes.byteLength > RECALC_CAPS.maxBytes) {
        const emptyIngest: IngestResult = {
            sheets: [],
            formulaCount: 0,
            cellCount: 0,
            inputRefs: [],
            hasSpill: false,
            hasExternal: false,
            hasMacroVba: false,
            blockedFunctions: [],
            bookInput: { sheets: [] },
            cached: { sheets: [] },
        };
        return readonly(emptyIngest, bytes, 'bytes', 0);
    }

    const ingest = await ingestXlsxForRecalc(bytes);

    if (ingest.formulaCount === 0) return readonly(ingest, bytes, 'no_formulas', 0);
    if (ingest.inputRefs.length === 0) return readonly(ingest, bytes, 'no_inputs', 0);
    if (ingest.cellCount > RECALC_CAPS.maxCells) return readonly(ingest, bytes, 'cells', 0);
    if (ingest.formulaCount > RECALC_CAPS.maxFormulas) return readonly(ingest, bytes, 'formulas', 0);
    if (ingest.hasSpill) return readonly(ingest, bytes, 'spill', 0);
    if (ingest.hasExternal) return readonly(ingest, bytes, 'external', 0);
    if (ingest.hasMacroVba) return readonly(ingest, bytes, 'macro', 0);
    if (ingest.blockedFunctions.length) {
        return readonly(ingest, bytes, 'blocked_fn', 0, {
            blockedFunctions: ingest.blockedFunctions,
        });
    }

    const book = ingest.bookInput as BookInput;
    const t0 = performance.now();
    let result;
    try {
        result = computeBook(book, {
            cached: ingest.cached as never,
            limits: {
                formulas: RECALC_CAPS.maxFormulas,
                cells: RECALC_CAPS.maxCells,
            },
        });
    } catch {
        return readonly(ingest, bytes, 'compute_time', performance.now() - t0);
    }
    const computeMs = performance.now() - t0;
    if (computeMs > RECALC_CAPS.maxComputeMs) {
        return readonly(ingest, bytes, 'compute_time', computeMs);
    }

    const check = selfCheckAgainstCached(ingest, result.sheets);
    if (!check.ok) {
        return readonly(ingest, bytes, 'self_check', computeMs, {
            mismatches: check.mismatches.map((m) => ({ sheet: m.sheet, ref: m.ref })),
        });
    }

    const session = openSession(book);
    return {
        mode: 'edit',
        ingest,
        session,
        originalBytes: bytes,
        metrics: {
            computeMs,
            formulaCount: ingest.formulaCount,
            cellCount: ingest.cellCount,
            heapMb: heapMb(),
        },
    };
}

export function collectValuePatches(
    ingest: IngestResult,
    sheets: { name: string; cells: Record<string, { value?: unknown }> }[]
): PatchedCell[] {
    const patches: PatchedCell[] = [];
    for (const sh of ingest.sheets) {
        const out = sheets.find((s) => s.name === sh.name);
        if (!out) continue;
        for (const [ref, cell] of Object.entries(out.cells)) {
            // Patch formula cells + edited inputs so Silurus shows new values
            const enc = encodeCellPatch(cell.value ?? null);
            patches.push({
                sheetPath: sh.path,
                ref,
                t: enc.t,
                v: enc.v,
            });
        }
    }
    return patches;
}

export async function bytesAfterSessionEdit(
    opened: RecalcOpenResult,
    sheet: string,
    ref: string,
    value: unknown
): Promise<{ bytes: ArrayBuffer; remountMs: number } | { error: string }> {
    if (!opened.session || opened.mode !== 'edit') {
        return { error: 'not editable' };
    }
    const t0 = performance.now();
    try {
        opened.session.setCells([{ sheet, cell: ref, input: { value: value as never } }]);
    } catch (e) {
        return { error: e instanceof Error ? e.message : 'setCells failed' };
    }
    // Session already recalculated dependents; gather values for OOXML patch
    // and keep ingest in sync for the formula bar.
    const sheetNames = opened.ingest.sheets.map((sh) => sh.name);
    const computedSheets = sheetNames.map((name) => {
        const cells: Record<string, { value?: unknown }> = {};
        const sh = opened.ingest.sheets.find((x) => x.name === name)!;
        for (const refKey of Object.keys(sh.cells)) {
            try {
                const view = opened.session!.getCell(name, refKey);
                const value = view?.value ?? null;
                cells[refKey] = { value };
                const existing = sh.cells[refKey];
                if (existing) existing.value = value as never;
            } catch {
                /* skip */
            }
        }
        // Ensure the edited input exists on the *edited* sheet only (never copy into others).
        if (name === sheet) {
            try {
                const view = opened.session!.getCell(sheet, ref);
                if (!sh.cells[ref]) {
                    sh.cells[ref] = { ref, value: (view?.value ?? null) as never };
                } else {
                    sh.cells[ref].value = (view?.value ?? null) as never;
                }
                cells[ref] = { value: view?.value ?? null };
            } catch {
                /* skip */
            }
        }
        return { name, cells };
    });
    const patches = collectValuePatches(opened.ingest, computedSheets);
    const bytes = await patchOoxmlCachedValues(opened.originalBytes, patches);
    // Also patch the edited input cell into original model for subsequent remounts:
    // keep session as source of truth; next patch uses same original + full computed set.
    return { bytes, remountMs: performance.now() - t0 };
}
