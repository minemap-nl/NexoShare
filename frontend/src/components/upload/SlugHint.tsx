import { Check, X, Loader2 } from 'lucide-react';
import type { SlugAvailability } from '../../hooks/useSlugAvailability';

export function SlugHint({ availability }: { availability: SlugAvailability }) {
    if (availability.state === 'idle') return null;
    if (availability.state === 'checking') {
        return (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-neutral-500" role="status">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking availability...
            </p>
        );
    }
    if (availability.state === 'available') {
        return (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-emerald-400" role="status">
                <Check className="h-3.5 w-3.5" /> Available
            </p>
        );
    }
    return (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-red-400" role="alert">
            <X className="h-3.5 w-3.5" /> {availability.reason}
        </p>
    );
}
