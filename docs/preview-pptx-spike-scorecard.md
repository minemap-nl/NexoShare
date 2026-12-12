# PPTX preview — production status

**Production path: wired** on `feat/office-preview-silurus-prod` (Silurus-first).  
Spike UI remains at `/dev/preview-spike-pptx` for comparison. **pptx-renderer is not used in production.**

See `docs/preview-office-prod-checklist.md` and `docs/preview-office-prod-limitations.md`.

## Scope

| Topic | Decision |
|-------|----------|
| Speaker notes | Not supported |
| Thumbnails | Lazy, ~96 px |
| Hard fail | Message + Download |
| Hidden slides | `skip` + banner with count |
| SmartArt | XML detect + visible notice |
| Kill-switch | `DISABLE_SILURUS_PREVIEW=1` |

## Real fixture

`public/spike-fixtures/email-triage-pitch.pptx` — 38 slides, 2 charts, images, no SmartArt.
