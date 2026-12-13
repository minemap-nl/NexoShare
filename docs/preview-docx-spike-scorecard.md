# DOCX preview — productiebesluit (update 4)

**Besluit:** Silurus (`DocxScrollViewer` + `fitWidth`, mode **`main`**) is het DOCX-productiepad.  
docx-preview blijft gedocumenteerde fallback, **uitgeschakeld**, `renderAltChunks: false`.

---

## altChunk / XSS

| Check | Resultaat |
|---|---|
| docx-preview default (`renderAltChunks: true`) | **1 iframe srcdoc**; marker in **`iframe.contentWindow`**: `executed+onerror` (parent leeg) |
| Zichtbare spike-mount (`renderAltChunks: false`) | **0 iframes**; alleen “Before/After altChunk” |
| Silurus altChunk-fixture | Mount **OK**, 1 canvas-pagina, **geen** HTML-chunk-tekst (chunk genegeerd / leeg) |

Adapter/fallback: altijd `renderAltChunks: false`.

---

## Mode-keuze (productiebuild / vite preview, hard reload + cache clear)

Layout fixture — first page (mount na pagina-load):

| Conditie | main | worker+progressive |
|---|---:|---:|
| Unthrottled cold | **422 ms** | 478 ms |
| Unthrottled warm | **195 ms** | 447 ms |
| Slow 4G + 4× CPU cold | **6190 ms** | 9871 ms |
| Slow 4G + 4× CPU warm | **5375 ms** | 9926 ms |

**Keuze: `main`** — sneller first-page onder Slow 4G; vermijdt extra **~854 KB** `render-worker` gzip.  
Prefetch laadt `@silurus/ooxml/docx` (+ WASM) zodra een share `.docx`/`.docm` toont of preview wordt aangeraakt; **niet** bij `navigator.connection.saveData`.

Constant: `SILURUS_DOCX_PRODUCTION_MODE = 'main'` in `wordSilurus.ts`.

---

## Productiepad (geleverd)

- Adapter `mountSilurusDocx` + lazy `WordPreview`
- Cap **20 MB** vóór fetch + Silurus `resourceLimits`
- CFB-precheck → melding + download
- `.doc` → melding + download; `.docm` als word
- Laadstatus met downloadknop vanaf seconde 0
- Zoom/fitWidth/refitOnResize (touch pinch via Silurus `enableZoom`)
- Prefetch op DownloadPage
- Mammoth verwijderd
- Renovate-groep `@silurus/ooxml` (exact, geen automerge) — bestond al
- Playwright: no-egress + fixture-regressie + cold bench

---

## Fixtures

- A4 `11906×16838`, Calibri 11 `docDefaults`, echte `tblGrid`
- Images: **3000×2000 JPEG ~2–3 MB** klein weergegeven + anchored **behindDoc**

---

## XLSX

**Niet gestart** — wacht op jouw akkoord.
