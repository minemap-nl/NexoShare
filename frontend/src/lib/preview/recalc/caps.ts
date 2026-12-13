/** Stricter caps for edit/recalc mode (on top of preview caps). */
export const RECALC_CAPS = {
    maxBytes: 4 * 1024 * 1024,
    maxCells: 80_000,
    maxFormulas: 8_000,
    maxComputeMs: 2_500,
    remountDebounceMs: 280,
} as const;

export type RecalcCapReason =
    | 'bytes'
    | 'cells'
    | 'formulas'
    | 'compute_time'
    | 'spill'
    | 'blocked_fn'
    | 'external'
    | 'macro'
    | 'self_check'
    | 'no_inputs'
    | 'no_formulas';

export function recalcCapMessage(
    reason: RecalcCapReason,
    detail?: { blockedFunctions?: string[]; mismatches?: { sheet: string; ref: string }[] }
): string {
    switch (reason) {
        case 'bytes':
            return 'Alleen-lezen: bestand te groot voor herberekening.';
        case 'cells':
            return 'Alleen-lezen: te veel cellen voor herberekening.';
        case 'formulas':
            return 'Alleen-lezen: te veel formules voor herberekening.';
        case 'compute_time':
            return 'Alleen-lezen: herberekening duurde te lang.';
        case 'spill':
            return 'Alleen-lezen: dynamische arrays / spill niet ondersteund.';
        case 'blocked_fn': {
            const fns = detail?.blockedFunctions?.slice(0, 4).join(', ');
            return fns
                ? `Alleen-lezen: functie ${fns} niet toegestaan.`
                : 'Alleen-lezen: netwerk- of externe functie niet toegestaan.';
        }
        case 'external':
            return 'Alleen-lezen: links naar andere werkboeken.';
        case 'macro':
            return 'Alleen-lezen: macro’s / VBA geblokkeerd.';
        case 'self_check': {
            const m = detail?.mismatches?.[0];
            if (m) {
                const more =
                    (detail?.mismatches?.length ?? 0) > 1
                        ? ` (+${(detail!.mismatches!.length - 1)} meer)`
                        : '';
                return `Alleen-lezen: berekende waarde wijkt af in ${m.sheet}!${m.ref}${more}.`;
            }
            return 'Alleen-lezen: berekende waarden wijken af van opgeslagen waarden.';
        }
        case 'no_inputs':
            return 'Alleen-lezen: geen bewerkbare invoercellen gevonden.';
        case 'no_formulas':
            return 'Alleen-lezen: geen formules in dit bestand.';
        default:
            return 'Alleen-lezen: herberekening niet beschikbaar.';
    }
}
