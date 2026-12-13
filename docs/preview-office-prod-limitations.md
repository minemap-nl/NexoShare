# Office preview — known limitations & deviations

## Kill-switch

- Env: `DISABLE_SILURUS_PREVIEW=1` / `NEXOSHARE_DISABLE_SILURUS_PREVIEW=1` on the **API process**. Requires process restart, not a frontend rebuild.
- When on: Silurus Office kinds (docx/xlsx/pptx) show message + download. SheetJS still serves `.xls`/`.ods`/`.csv` (not Silurus).

## XLSX

- Heap cap (220 MB mobile / 512 MB desktop) is **Chromium-only** (`performance.memory`). Safari/iOS: byte + row + **cell** caps only.
- Cell cap uses sheet `<dimension>` estimates (rows×cols); unusual sheets without dimension may skip the pre-check (Silurus `maxCells` still applies).
- Formula results without cached `<v>`: banner; no calculation (unless browser recalc opens in edit mode after self-check — see below).
- Runtime WASM/CSP failure: SheetJS simplified table (xlsx/xlsm only), not full fidelity.

### Browser recalc (product)

- Always built in (`VITE_EXCEL_RECALC=1` in Docker/CI). Edits are **session-only** in the browser; closing the preview resets; download is always the original file.
- Edit mode only after self-check vs cached formula results, size/security caps, and no blocked functions (WEBSERVICE/CUBE/VBA/external/spill).
- Only input cells (list validation or formula-referenced non-formula cells) are editable; formulas stay locked.
- Engine: pinned `xlcalc` (closures). Remount after each commit may flash on large sheets. No in-cell editor yet (formula bar only).

## PPTX

- **Speaker notes: not supported** (no UI chrome for notes).
- Hidden slides: shown **dimmed** in the main scroll view and in the left thumbnail strip (`hiddenSlideMode: 'dim'`). PDF exports that include hidden slides at full opacity will still differ.
- SmartArt / part failures: screen-reader status only (no persistent notice bar).
- Charts: DrawingML charts expected; ChartEx/3-D may need optional modules (not wired) → placeholder risk.
- Thumbnails: vertical left strip (PowerPoint-like), lazy ~96 px wide; not print-quality.
- Mobile package cap **15 MB** (desktop 40 MB).

## Shared

- Legacy `.doc` / `.ppt`: message + download only.
- Encrypted Office (CFB): shared gate, message + download.
- `docx-preview` and `@aiden0z/pptx-renderer` are **not** on the production preview path (spike/comparison only).
- Shared JS chunk `preview-silurus` may load once any Office format is opened; **WASM parsers stay per-format**.
- Google Fonts removed from shell; Plus Jakarta is self-hosted.

## Excel chrome (Nexo theme)

- Silurus has **no full theme / headless API** for the composite footer. Theming uses CSS vars `--ooxml-xlsx-chrome-*` on `[data-preview-engine="silurus-xlsx"]` (Nexo zinc + teal), plus Plus Jakarta Sans.
- Public controls: `showZoomSlider`, `goToSheet` / `nextSheet` / `prevSheet`, `setScale` / `getScale` / `zoomIn` / `zoomOut`. Custom bar is possible by hiding the slider and driving those APIs; not required while CSS vars match the shell.
- App shell is dark-only today; chrome tokens match dark. Light-mode vars can be added if/when the shell gains a light theme.

## DOCX / PPTX text selection

- `enableTextSelection: true` on Word and PowerPoint Silurus viewers (DOM text overlay for select/copy).
- Search (`findText` / highlight colors) stays on; teal match highlights follow Nexo accent.
- **Known deviations:** overlay uses substituted fonts (Carlito/Caladea metrics). Selection boxes can drift a few pixels vs canvas glyphs on complex layouts (kerning, justified text, vertical text, SmartArt). Copy is plain text, not rich formatting. PPTX text in charts/SmartArt may remain non-selectable.

## Ops

- Pin: `@silurus/ooxml` exact version; Renovate group `silurus-ooxml`, **no automerge**.
- Proxy must not strip CSP `wasm-unsafe-eval` / `worker-src blob:` or Silurus fails (XLSX may SheetJS-fallback; Word/PPTX → download).
