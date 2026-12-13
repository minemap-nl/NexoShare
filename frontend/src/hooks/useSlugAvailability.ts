import { useEffect, useState } from 'react';
import { API_URL } from '../api/constants';
import { normalizeSlugInput } from '../lib/slug';

export type SlugAvailability =
    | { state: 'idle' }
    | { state: 'checking' }
    | { state: 'available'; slug: string }
    | { state: 'unavailable'; slug: string; reason: string };

/** Debounced (default 300ms) availability check against GET /utils/check-slug. */
export function useSlugAvailability(rawSlug: string, enabled = true, delayMs = 300): SlugAvailability {
    const [result, setResult] = useState<SlugAvailability>({ state: 'idle' });

    useEffect(() => {
        const slug = normalizeSlugInput(rawSlug);
        if (!enabled || !slug) {
            setResult({ state: 'idle' });
            return;
        }
        setResult({ state: 'checking' });
        const controller = new AbortController();
        const timer = window.setTimeout(async () => {
            try {
                const res = await fetch(`${API_URL}/utils/check-slug?slug=${encodeURIComponent(slug)}`, {
                    credentials: 'include',
                    signal: controller.signal,
                });
                if (!res.ok) {
                    setResult({ state: 'idle' });
                    return;
                }
                const data = await res.json();
                if (data.available) setResult({ state: 'available', slug: data.slug ?? slug });
                else setResult({ state: 'unavailable', slug: data.slug ?? slug, reason: data.reason || 'Not available' });
            } catch (e) {
                if ((e as { name?: string })?.name !== 'AbortError') setResult({ state: 'idle' });
            }
        }, delayMs);
        return () => {
            window.clearTimeout(timer);
            controller.abort();
        };
    }, [rawSlug, enabled, delayMs]);

    return result;
}
