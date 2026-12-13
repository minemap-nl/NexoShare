import { useParams } from 'react-router-dom';
import { GuestUploadView } from './GuestUploadPage';
import { useAppConfig } from '../context/AppConfigContext';
import { isAllowedBrandingUrl } from '../lib';

/**
 * Minimal, iframe-friendly recipient upload page served at `/embed/:id`.
 *
 * - Public (no auth); talks to the same /public/reverse/:id API as /s/:id.
 * - No Dashboard chrome, no footer, no links back to the app.
 * - The backend omits X-Frame-Options for /embed* and uses CSP `frame-ancestors`
 *   (config.embedFrameAncestors / env EMBED_FRAME_ANCESTORS; defaults to `*`).
 *
 * Embed snippet for site owners:
 *   <iframe src="{appUrl}/embed/{id}" width="100%" height="560" style="border:0"
 *           allow="clipboard-write" loading="lazy" title="Upload files"></iframe>
 */
export function EmbedUploadPage() {
    const { id } = useParams();
    const { config } = useAppConfig();
    const logo = config?.logoUrl && isAllowedBrandingUrl(config.logoUrl) ? config.logoUrl : null;

    return (
        <div className="min-h-screen bg-app flex flex-col">
            {logo && (
                <div className="pt-3 pb-1 flex justify-center shrink-0">
                    <img src={logo} className="h-8 object-contain" alt="" />
                </div>
            )}
            <div className="flex-1">
                <GuestUploadView id={id} embedded />
            </div>
        </div>
    );
}
