# Office preview — production chunk sizes (gzip)

Measured: `bun run build` on `feat/office-preview-silurus-prod` (no `VITE_PREVIEW_SPIKE`).

| Asset | raw | gzip | When loaded |
|-------|----:|-----:|-------------|
| `preview-silurus-*.js` (shared OOXML JS) | ~3.97 MB | **~1 137 KB** | First Office (docx/xlsx/pptx) open |
| `docx_parser_bg-*.wasm` | ~2.40 MB | **~1 019 KB** | DOCX only |
| `xlsx_parser_bg-*.wasm` | ~1.99 MB | **~832 KB** | XLSX/XLSM only |
| `pptx_parser_bg-*.wasm` | ~2.06 MB | **~835 KB** | PPTX only |
| `preview-xlsx-*.js` (SheetJS) | ~488 KB | **~160 KB** | `.xls`/`.ods`/`.csv` or XLSX runtime fallback |
| `WordPreview-*.js` | ~4 KB | **~1.8 KB** | Word preview lazy |
| `ExcelPreview-*.js` | ~9.5 KB | **~3.8 KB** | Excel preview lazy |
| `PowerPointPreview-*.js` | ~9.3 KB | **~4.0 KB** | PPTX preview lazy |

**Not in production graph:** `docx-preview`, `@aiden0z/pptx-renderer`, spike pages (only with `VITE_PREVIEW_SPIKE=1` or DEV).
