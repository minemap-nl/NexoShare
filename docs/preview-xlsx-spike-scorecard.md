# XLSX preview spike — scorecard

Measured against **production build** (`VITE_PREVIEW_SPIKE=1` + `vite preview` on Chrome), 2026-12-12.  
Raw: `docs/preview-xlsx-spike-raw.json`. Heap = `performance.memory.usedJSHeapSize` (Chrome only; sequential runs, not isolated processes).

## Corpus results

| Fixture | Silurus first paint | SheetJS first paint | Notes |
|---------|--------------------:|--------------------:|-------|
| Multi-sheet (3 tabs) | **196 ms** | 13 ms | Both OK; Silurus has native sheet tabs |
| Merge + dates/€ | **125 ms** | 15 ms | Formats/merges render in Silurus canvas |
| Chart (bar) | **154 ms** | 12 ms | SheetJS HTML ignores chart drawing |
| Formulas without `<v>` cache | **115 ms** | 13 ms | Silurus: blank/formula only (no recalc) |
| ~100k rows (~15.6 MB) | **259 ms** | **9076 ms** | Silurus virtualized; SheetJS sheet_to_html pays full DOM |
| Legacy `.xls` | n/a (CFB → not OOXML) | **3 ms** | SheetJS only |
| Encrypted CFB stub | blocked precheck | n/a | Same as DOCX adapter |

Heap deltas on small fixtures were ~2–4 MB for Silurus cold mounts. The ~100k case shows ~336 MB heap *before* mount because the bench injects the full ArrayBuffer (base64→bytes) into the page; Silurus Δ≈+3 MB after load vs SheetJS which spikes then drops after HTML build (~−100 MB reported after GC noise).

## Proposal (await OK before production)

**Ship Silurus-first for `.xlsx` / `.xlsm`**, same adapter pattern as DOCX:

1. Lazy `@silurus/ooxml/xlsx` chunk + self-hosted Carlito/Caladea `fonts` (already shared).
2. Cap **before fetch**: keep `PREVIEW_MAX_BYTES.excel` (25 MB) on known size; Silurus `resourceLimits` + `xlsxWorksheetLimits` (e.g. maxRows 120k).
3. **CFB precheck**: treat CFB as encrypted/unsupported for `.xlsx`/`.xlsm`; do **not** apply that block to `.xls` (also CFB) — route `.xls`/`.ods`/`.csv` to SheetJS.
4. **OOM**: soft heap guard (spike used 512 MB) → clear message + Download; hard fail on `OoxmlResourceLimitError`.
5. No-egress + Docker wasm/CSP already required for Silurus workers (`worker-src 'self' blob:`).

### Formula fallback (no cached results)

Silurus never recalculates. When cells have `<f>` without `<v>`:

- Show a compact banner: *“Dit bestand bevat formules zonder opgeslagen resultaten. Preview toont geen berekende waarden.”*
- Keep Download CTA (already from t=0).
- Do **not** invent numbers; optional later: SheetJS secondary path only if we detect “all formula cells empty” and user opts in (out of scope for v1).

### SheetJS retention

Keep current SheetJS path for **`.xls` / `.ods` / `.csv`**, and as emergency fallback if Silurus throws `not-ooxml` / resource limit (download still primary).

### Not proposing yet

- Production wiring / replacing `ExcelPreview.tsx` — **wait for OK**.
- Lowering excel cap to 20 MB (DOCX-aligned) — optional; 100k fixture is ~15.6 MB.
