/**
 * Kill-switch for Silurus Office previews → message + download (no engine load).
 *
 * Runtime (no frontend rebuild): set server env `DISABLE_SILURUS_PREVIEW=1`
 * (or `NEXOSHARE_DISABLE_SILURUS_PREVIEW=1`). Exposed on `/api/config` as
 * `disableSilurusPreview`. Restart the Node/Bun process to flip.
 *
 * Build-time override for local/CI: `VITE_DISABLE_SILURUS_PREVIEW=1`.
 */

export const SILURUS_DISABLED_MESSAGE =
    'Office preview is temporarily disabled. Download the file to open it locally.';

export type SilurusKillSwitchConfig = {
    disableSilurusPreview?: boolean;
};

export function isSilurusPreviewDisabled(config?: SilurusKillSwitchConfig | null): boolean {
    if (config?.disableSilurusPreview === true) return true;
    try {
        if (import.meta.env.VITE_DISABLE_SILURUS_PREVIEW === '1') return true;
    } catch {
        /* non-Vite */
    }
    return false;
}
