import { useEffect, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { API_URL } from '../api/constants';

/**
 * Legacy `/r/:id` links → unified `/s/:id`.
 * Reverse ids that collided with a share id during the 4A migration live in `share_id_aliases`;
 * the backend resolves those to the canonical id. On any failure we fall back to `/s/:id`.
 */
export function ReverseRedirect() {
    const { id } = useParams();
    const [target, setTarget] = useState<string | null>(null);

    useEffect(() => {
        if (!id) return;
        let cancelled = false;
        fetch(`${API_URL}/public/reverse/${encodeURIComponent(id)}/resolve`)
            .then(r => (r.ok ? r.json() : null))
            .then(d => { if (!cancelled) setTarget(d?.id ? String(d.id) : id); })
            .catch(() => { if (!cancelled) setTarget(id); });
        return () => { cancelled = true; };
    }, [id]);

    if (!id) return <Navigate to="/" replace />;
    if (!target) return null;
    return <Navigate to={`/s/${encodeURIComponent(target)}`} replace />;
}
