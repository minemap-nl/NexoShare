# Nexo Share v1.08.00 — release checklist

## Highlights

- Silurus Office preview (DOCX / XLSX / PPTX) with Nexo chrome theming.
- **Excel browser recalc** (session-only): formula bar, Enter/Edit keys, locked formulas, no share mutation.
- PPTX: vertical thumbnails, dimmed hidden slides, Esc/keyboard polish.

## Build / CI

- Docker and GHCR images always set `VITE_EXCEL_RECALC=1`.
- GitHub Actions CI frontend test + build use the same env.

## Demo update (`demo-nexoshare`)

After the GHCR image for `v1.08.00` is public:

1. On the demo host, pull `ghcr.io/minemap-nl/nexoshare:v1.08.00` (or `:latest`).
2. Recreate the demo container with existing `DEMO_MODE=true` (and related demo env) unchanged.
3. Smoke: open a share with a small rekentool `.xlsx` → formula bar + “Alleen in je browser…” → edit a number → close preview → reopen → original values.
4. Confirm download still serves the **original** file.

## Ship steps (GitHub)

1. Commit Office preview + recalc changes on a clean branch (exclude personal fixtures).
2. Open PR → merge to `main`.
3. Tag / release: either push a feature commit and create `v1.08.00` via `gh release create`, or run **Dependency Release & GHCR Push** / a manual image build that tags `v1.08.00`.
4. Update the demo host to the new tag (above).

## Out of scope / do not commit

- Personal workbooks (e.g. Europa Park) under `fixtures/recalc/`.
- Unrelated local WIP (presets/share UI) unless intentionally part of this release.
