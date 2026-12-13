import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Check, Clock, Loader2, FileQuestion } from 'lucide-react';
import { API_URL } from '../api/constants';
import { isValidHttpUrl } from '../lib';
import { GlobalStyles } from '../components/layout/GlobalStyles';
import { Footer } from '../components/layout/Footer';

type ExtendInfo = {
    shareId: string;
    name: string;
    expiresAt: string | null;
    extendDays: number;
    confirmRequired: boolean;
};

/**
 * Soft-expiry confirmation page. GET only loads info; extending requires an explicit POST
 * so mail/link scanners cannot accidentally prolong the share.
 */
export function ExtendPage() {
    const { token } = useParams();
    const [info, setInfo] = useState<ExtendInfo | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [extending, setExtending] = useState(false);
    const [done, setDone] = useState<{ expiresAt: string; shareUrl: string } | null>(null);

    useEffect(() => {
        if (!token) {
            setError('Invalid link');
            setLoading(false);
            return;
        }
        fetch(`${API_URL}/extend/${encodeURIComponent(token)}`)
            .then(async (r) => {
                if (r.status === 404 || r.status === 410) {
                    const body = await r.json().catch(() => ({}));
                    setError(body.error || 'This extend link is invalid or has expired');
                    return null;
                }
                if (!r.ok) {
                    setError('Something went wrong');
                    return null;
                }
                return r.json();
            })
            .then((d) => {
                if (d) setInfo(d);
            })
            .catch(() => setError('Network error'))
            .finally(() => setLoading(false));
    }, [token]);

    const confirmExtend = async () => {
        if (!token || extending) return;
        setExtending(true);
        try {
            const r = await fetch(`${API_URL}/extend/${encodeURIComponent(token)}`, { method: 'POST' });
            const body = await r.json().catch(() => ({}));
            if (!r.ok) {
                setError(body.error || 'Could not extend share');
                return;
            }
            setDone({ expiresAt: body.expiresAt, shareUrl: body.shareUrl });
        } catch {
            setError('Network error');
        } finally {
            setExtending(false);
        }
    };

    return (
        <div className="min-h-screen bg-app flex flex-col">
            <GlobalStyles />
            <div className="flex-1 flex items-center justify-center p-4">
                <div className="bg-neutral-900 p-8 rounded-2xl border border-neutral-800 max-w-md w-full text-center anim-scale">
                    {loading && (
                        <Loader2 className="w-10 h-10 text-primary-400 animate-spin mx-auto" />
                    )}

                    {!loading && error && !done && (
                        <>
                            <div className="w-16 h-16 bg-neutral-800 rounded-full flex items-center justify-center mx-auto mb-4">
                                <FileQuestion className="w-8 h-8 text-neutral-500" />
                            </div>
                            <h1 className="heading-panel mb-2">Unavailable</h1>
                            <p className="text-neutral-400">{error}</p>
                        </>
                    )}

                    {!loading && !error && info && !done && (
                        <>
                            <div className="w-16 h-16 bg-primary/20 rounded-full flex items-center justify-center mx-auto mb-4">
                                <Clock className="w-8 h-8 text-primary-400" />
                            </div>
                            <h1 className="heading-panel mb-2">Extend share?</h1>
                            <p className="text-neutral-400 mb-1">
                                <span className="text-white font-medium">{info.name || 'Share'}</span>
                            </p>
                            {info.expiresAt && (
                                <p className="text-sm text-neutral-500 mb-6">
                                    Currently expires{' '}
                                    <span className="text-primary-300">
                                        {new Date(info.expiresAt).toLocaleString()}
                                    </span>
                                </p>
                            )}
                            {!info.expiresAt && <div className="mb-6" />}
                            <button
                                type="button"
                                onClick={confirmExtend}
                                disabled={extending}
                                className="w-full bg-gradient-brand hover:brightness-90 text-white px-6 py-3 rounded-xl font-bold transition btn-press disabled:opacity-60"
                            >
                                {extending ? (
                                    <span className="inline-flex items-center gap-2">
                                        <Loader2 className="w-4 h-4 animate-spin" /> Extending…
                                    </span>
                                ) : (
                                    `Extend by ${info.extendDays || 7} days`
                                )}
                            </button>
                            <p className="text-xs text-neutral-600 mt-4">
                                Opening this page does not extend the share. Only this button does.
                            </p>
                        </>
                    )}

                    {done && (
                        <>
                            <div className="w-16 h-16 bg-primary/20 rounded-full flex items-center justify-center mx-auto mb-4">
                                <Check className="w-8 h-8 text-primary-400" />
                            </div>
                            <h1 className="heading-panel mb-2">Extended</h1>
                            <p className="text-neutral-400 mb-6">
                                New expiry:{' '}
                                <span className="text-primary-300">
                                    {new Date(done.expiresAt).toLocaleString()}
                                </span>
                            </p>
                            <a
                                href={
                                    isValidHttpUrl(done.shareUrl)
                                        ? done.shareUrl
                                        : info?.shareId
                                          ? `/s/${encodeURIComponent(info.shareId)}`
                                          : '/'
                                }
                                className="inline-block text-primary-300 hover:text-white transition text-sm font-medium"
                            >
                                Open share
                            </a>
                        </>
                    )}
                </div>
            </div>
            <Footer />
        </div>
    );
}
