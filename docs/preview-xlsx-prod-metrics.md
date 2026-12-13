# XLSX production metrics (excerpt)

Source: `docs/preview-xlsx-prod-metrics.json` — production build + `vite preview`, Chrome.

## Chunks (gzip)

| Asset | raw | gzip |
|-------|----:|-----:|
| `preview-silurus-*.js` (shared Silurus OOXML) | ~3.49 MB | **~992 KB** |
| `preview-xlsx-*.js` (SheetJS) | ~488 KB | **~160 KB** |
| `xlsx_parser_bg-*.wasm` | ~1.99 MB | **~819–832 KB** |
| `docx_parser_bg-*.wasm` | ~2.40 MB | **~978–1001 KB** |
| `xlsx-source-worker-*.mjs` | ~18 KB | **~5 KB** |

**First open per format (parser WASM only, gzip9 of package assets):**

| Format | WASM loaded | gzip cost |
|--------|-------------|----------:|
| DOCX | `docx_parser` only | **~978–1001 KB** |
| XLSX | `xlsx_parser` only | **~819–832 KB** |

E2E (`16-preview-xlsx-runtime-caps-wasm`) asserts the opposite format’s `.wasm` is not requested. Shared JS chunk may still load once either Office viewer is used.

Note: Silurus DOCX+XLSX(+PPTX) share one `preview-silurus` manual chunk today.

## ~100k rows (~15.6 MB) — Silurus

| | first paint | peak JS heap (Chrome `performance.memory`) |
|--|------------:|---------------------------------------------:|
| **Cold** | **338 ms** | **~346 MB** |
| **Warm** | **266 ms** | **~373 MB** |

Heap includes the injected ArrayBuffer (~15 MB) already resident before mount; peak is not an isolated process measurement.
