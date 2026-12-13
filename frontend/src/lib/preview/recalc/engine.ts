/**
 * xlcalc engine wrapper — closures only, core + selected function groups.
 * Do NOT import xlcalc/xlsx, xls, xlsb, pivot, or worker from this module.
 */
import {
    compute,
    createSession,
    registerFunctions,
    type BookInput,
    type ComputeResult,
    type Session,
} from 'xlcalc/core';
import { lambda } from 'xlcalc/functions';

let functionsReady = false;

function ensureFunctions(): void {
    if (functionsReady) return;
    // LET is in core for 0.92; LAMBDA group kept for LAMBDA/helper forms.
    registerFunctions(lambda);
    functionsReady = true;
}

/** Hard-fail if someone switches to eval / new Function. */
export function assertClosuresExecution(execution: string | undefined): void {
    if (execution != null && execution !== 'closures') {
        throw new Error(`xlcalc execution must be 'closures' (got ${execution})`);
    }
}

export const XL_CALC_OPTS = {
    execution: 'closures' as const,
    display: true as const,
};

export function computeBook(
    book: BookInput,
    opts?: Parameters<typeof compute>[1]
): ComputeResult {
    ensureFunctions();
    // XL_CALC_OPTS last so callers cannot override execution:'eval'.
    const merged = { ...opts, ...XL_CALC_OPTS };
    assertClosuresExecution(merged.execution);
    return compute(book, merged);
}

export function openSession(book: BookInput): Session {
    ensureFunctions();
    assertClosuresExecution(XL_CALC_OPTS.execution);
    return createSession(book, { ...XL_CALC_OPTS });
}

/** Detect accidental eval/codegen path in tests. */
export function xlcalcUsesClosuresOnly(): boolean {
    return XL_CALC_OPTS.execution === 'closures';
}
