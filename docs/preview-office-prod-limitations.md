# Office preview — known limitations & deviations

## Kill-switch

- Env: `DISABLE_SILURUS_PREVIEW=1` / `NEXOSHARE_DISABLE_SILURUS_PREVIEW=1` on the **API process**. Requires process restart, not a frontend rebuild.
- When on: Silurus Office kinds (docx/xlsx/pptx) show message + download. SheetJS still serves `.xls`/`.ods`/`.csv` (not Silurus).

## XLSX

- Heap cap (220 MB mobile / 512 MB desktop) is **Chromium-only** (`performance.memory`). Safari/iOS: byte + row + **cell** caps only.
- Cell cap uses sheet `<dimension>` estimates (rows×cols); unusual sheets without dimension may skip the pre-check (Silurus `maxCells` still applies).
- Formula results without cached `<v>`: banner; no calculation.
- Runtime WASM/CSP failure: SheetJS simplified table (xlsx/xlsm only), not full fidelity.

## PPTX

- **Speaker notes: not supported.**
- Hidden slides: skipped; banner reports count. PDF exports that include hidden slides will differ.
- SmartArt: XML detection → visible notice. Silurus may still draw a fallback; empty holes should not be silent (placeholders + banner).
- Charts: DrawingML charts expected; ChartEx/3-D may need optional modules (not wired) → placeholder / notice risk.
- Thumbnails: lazy, ~96 px wide; not print-quality.
- Mobile package cap **15 MB** (desktop 40 MB).

## Shared

- Legacy `.doc` / `.ppt`: message + download only.
- Encrypted Office (CFB): shared gate, message + download.
- `docx-preview` and `@aiden0z/pptx-renderer` are **not** on the production preview path (spike/comparison only).
- Shared JS chunk `preview-silurus` may load once any Office format is opened; **WASM parsers stay per-format**.
- Google Fonts removed from shell; Plus Jakarta is self-hosted.

## Ops

- Pin: `@silurus/ooxml` exact version; Renovate group `silurus-ooxml`, **no automerge**.
- Proxy must not strip CSP `wasm-unsafe-eval` / `worker-src blob:` or Silurus fails (XLSX may SheetJS-fallback; Word/PPTX → download).
