# Office preview — operator test checklist

Branch: `feat/office-preview-silurus-prod`. Deploy your usual image, then verify on **desktop browser** and **phone**.

## Kill-switch

1. Restart app with `DISABLE_SILURUS_PREVIEW=1` (or `NEXOSHARE_DISABLE_SILURUS_PREVIEW=1`).
2. Open a `.docx`, `.xlsx`, and `.pptx` → **message + Download**, no canvas.
3. Remove the env var, restart → previews work again (**no frontend rebuild**).

## DOCX

- [ ] Doc with images / layout
- [ ] Legacy `.doc` → message + download
- [ ] Encrypted/password (CFB) → encrypted message + download
- [ ] Corrupt package → error + download
- [ ] File over 20 MB (listing size) → too large, **no fetch**

## XLSX

- [ ] Multi-sheet `.xlsx` with formats
- [ ] Large sheet (tens of thousands of rows) within caps
- [ ] Dense sheet that exceeds **cell cap** (mobile stricter) → message + download
- [ ] `.xls` / `.csv` → SheetJS table (not Silurus)
- [ ] Encrypted + oversize (25 MB desktop / 10 MB mobile)
- [ ] Optional: Worker/CSP break → SheetJS fallback banner (desktop)

## PPTX

- [ ] Deck with **charts** (e.g. Email Triage pitch)
- [ ] Deck with **hidden slides** → banner “N hidden slides not shown”
- [ ] SmartArt deck (when available) → visible SmartArt notice (not a blank hole)
- [ ] Legacy `.ppt` → message + download
- [ ] Encrypted / corrupt / oversize (40 MB desktop / **15 MB mobile**)
- [ ] Thumbnails: scroll strip loads lazily; notes not offered

## No-egress / CSP

- [ ] While a preview is open: Network tab shows **no** fonts.googleapis / CDNs
- [ ] Document CSP still has `'wasm-unsafe-eval'` and `worker-src 'self' blob:`

## Chunk / first open

- [ ] Cold open DOCX then XLSX: only the matching `*_parser*.wasm` loads for that format
