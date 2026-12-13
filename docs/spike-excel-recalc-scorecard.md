# Excel browser recalc — product notes

**Status:** enabled in all product builds (`VITE_EXCEL_RECALC=1` in Docker/CI; gate always on)  
**Engine:** `xlcalc@0.92.0` (exact pin; Renovate group, no automerge, `minimumReleaseAge`)

---

## xlcalc

| | |
|--|--|
| Package | exact `xlcalc@0.92.0` |
| Licentie | MIT, 0 runtime dependencies |
| Execution | `closures` only (tests fail on `eval`) |
| Imports | `xlcalc/core` + `xlcalc/functions` — no xlsx/xlsb/pivot/worker in the recalc chunk |

**Supply-chain:** `--ignore-scripts` in Docker install; pin + manual review on upgrades.

---

## Ontwerp

1. **Zelfcontrole:** `compute` → vergelijk met cached `<v>` (ε); alleen bij match → edit. Anders readonly + melding.
2. **Remount:** capture/restore sheetIndex, scale, viewport, selection; debounce.
3. **Caps:** zie `RECALC_CAPS` (bytes / cellen / formules / compute-tijd).
4. **Bewerkbaar:** non-formule cellen met list-validation **of** gerefereerd door formules.
5. **Blocked:** WEBSERVICE / CUBE* / external / VBA / spill → readonly.
6. **Sessie-only:** patches in geheugen; download = originele share-bytes; modal dicht = reset.

---

## Bediening

- Invoer via formulebalk (geen in-cel overlay nog).
- Enter- vs Edit-modus (Excel-achtig); Tab/Enter → volgende bewerkbare cel; pijltjes → één cel.
- Banner: *Alleen in je browser berekend, niet opgeslagen*.

---

## Tests

- Unit: `frontend/src/lib/preview/recalc/*.test.ts`
- E2E: `19-preview-excel-recalc-spike.spec.ts`, `20-preview-excel-recalc-edit.spec.ts` (synthetic workbooks only)
