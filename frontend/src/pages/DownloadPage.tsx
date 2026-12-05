import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Download, FileQuestion, Loader2, LayoutGrid, List as ListIcon, Film, File as FileIcon } from 'lucide-react';
import DOMPurify from 'dompurify';
import { API_URL } from '../api/constants';
import { useUI } from '../context/UIContext';
import { GlobalStyles } from '../components/layout/GlobalStyles';
import { Footer } from '../components/layout/Footer';
import { FileBrowser, type FileBrowserItem } from '../components/files/FileBrowser';
import { GuestUploadView } from './GuestUploadPage';


export function DownloadPage() {
    const { id } = useParams();
    const navigate = useNavigate();
    const [data, setData] = useState<any>(null);
    const [browserItems, setBrowserItems] = useState<FileBrowserItem[]>([]);
    const [browserPath, setBrowserPath] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [password, setPassword] = useState('');
    // null = follow the server (effectiveViewMode); otherwise the visitor's manual toggle.
    const [viewOverride, setViewOverride] = useState<'list' | 'gallery' | null>(null);
    const { notify, preview } = useUI();

    const mapShareFiles = (files: { id: string; original_name: string; size?: number }[]): FileBrowserItem[] =>
        (files || []).map(f => {
            const path = f.original_name;
            return {
                id: f.id,
                path,
                name: path.split('/').pop() || path,
                isDirectory: false,
                size: f.size,
            };
        });

    useEffect(() => {
        // We passen de fetch aan om errors af te vangen
        fetch(`${API_URL}/public/shares/${id}`)
            .then(async r => {
                if (r.status === 404) { setError('Share not found'); return null; }
                if (r.status === 410) { setError('This share is no longer available (expired or limit reached)'); return null; }
                if (!r.ok) { setError('An error occurred'); return null; }
                return r.json();
            })
            .then(d => {
                if (d) {
                    // Old /r/<id> alias (migrated reverse share): land on the canonical share id.
                    if (d.id && id && d.id !== id) { navigate(`/s/${d.id}`, { replace: true }); return; }
                    setData(d);
                    setBrowserItems(mapShareFiles(d.files || []));
                    setBrowserPath('');
                }
            })
            .catch(() => setError('Network error'));
    }, [id, navigate]);

    const verify = async () => {
        const res = await fetch(`${API_URL}/shares/${id}/verify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
        const json = await res.json();
        if (json.valid) {
            setData({ ...data, files: json.files, protected: false, view_mode: json.view_mode, effectiveViewMode: json.effectiveViewMode });
            setBrowserItems(mapShareFiles(json.files || []));
            setBrowserPath('');
        } else notify('Wrong password', "error");
    };

    // Error Scherm
    if (error) return (
        <div className="min-h-screen bg-app flex items-center justify-center p-4">
            <div className="bg-neutral-900 p-8 rounded-2xl border border-neutral-800 max-w-md w-full text-center anim-scale">
                <div className="w-16 h-16 bg-neutral-800 rounded-full flex items-center justify-center mx-auto mb-4">
                    <FileQuestion className="w-8 h-8 text-neutral-500" />
                </div>
                <h2 className="heading-panel mb-2">Unavailable</h2>
                <p className="text-neutral-400">{error}</p>
                <a href="/" className="mt-6 inline-block text-primary-300 hover:text-white transition text-sm font-medium">Go to home</a>
            </div>
        </div>
    );

    if (!data) return <div className="min-h-screen bg-app flex items-center justify-center text-white"><Loader2 className="w-8 h-8 animate-spin text-primary-400" /></div>;

    // Reverse capability (blind drop): the public payload never lists files; show the upload view.
    if (data.allowRecipientUploads || data.kind === 'reverse') return <GuestUploadView id={data.id || id} />;

    const serverView: 'list' | 'gallery' =
        data.effectiveViewMode === 'gallery' || data.view_mode === 'gallery' ? 'gallery' : 'list';
    const viewMode = viewOverride ?? serverView;
    const isGallery = viewMode === 'gallery' && !data.protected;
    const shareFiles: { id: string; original_name: string; mime_type?: string }[] = data.files || [];
    const hasMedia = shareFiles.some(f => /^(image|video)\//.test(f.mime_type || ''));

    return (
        <div className="min-h-screen bg-app flex items-center justify-start pt-24 md:pt-32 p-4 flex-col">
            <GlobalStyles />
            <div className={`bg-neutral-900 rounded-2xl p-6 md:p-8 w-full border border-neutral-800 shadow-2xl anim-scale mb-8 ${isGallery ? 'max-w-4xl' : 'max-w-lg'}`}>
                <div className="text-center mb-8">
                    <div className="w-16 h-16 bg-primary/20 rounded-2xl flex items-center justify-center mx-auto mb-4"><Download className="text-primary-400 w-8 h-8" /></div>
                    <h1 className="heading-section mb-1">{data.name}</h1>
                    <p className="text-neutral-400 text-sm">Shared with {data.appName || 'Nexo Share'}</p>
                </div>
                {data.protected ? (
                    <form
                        onSubmit={(e) => { e.preventDefault(); verify(); }}
                        className="text-center space-y-4 anim-fade"
                    >
                        <div className="bg-yellow-500/10 text-yellow-500 p-3 rounded-lg text-sm mb-4 border border-yellow-500/20">
                            This download is protected with a password.
                        </div>
                        <input
                            className="input-field text-center"
                            type="password"
                            placeholder="Enter password"
                            value={password}
                            onChange={e => setPassword(e.target.value)}
                            autoFocus
                        />
                        <button
                            type="submit"
                            className="bg-gradient-brand hover:brightness-110 text-white px-6 py-3 rounded-lg font-bold w-full transition-all btn-press"
                        >
                            Unlock
                        </button>
                    </form>
                ) : (
                    <div className="anim-fade">
                        {data.message && (
                            <div className="bg-black/50 p-4 rounded-xl border border-neutral-800 mb-6 text-neutral-300 text-sm italic relative">
                                <span className="absolute -top-3 left-4 bg-neutral-900 px-2 text-xs text-primary-300 font-bold uppercase">Message</span>
                                <div dangerouslySetInnerHTML={{
                                    __html: DOMPurify.sanitize(data.message, {
                                        ALLOWED_TAGS: ['b', 'i', 'em', 'strong', 'br', 'p'],
                                        ALLOWED_ATTR: []
                                    })
                                }} />
                            </div>
                        )}

                        {hasMedia && (
                            <div className="flex justify-end gap-1 mb-3">
                                <button
                                    type="button"
                                    onClick={() => setViewOverride('list')}
                                    aria-pressed={!isGallery}
                                    title="List view"
                                    className={`p-2 rounded-lg border transition ${!isGallery ? 'bg-primary/20 border-primary/40 text-primary-300' : 'border-neutral-800 text-neutral-400 hover:text-white'}`}
                                >
                                    <ListIcon className="w-4 h-4" />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setViewOverride('gallery')}
                                    aria-pressed={isGallery}
                                    title="Gallery view"
                                    className={`p-2 rounded-lg border transition ${isGallery ? 'bg-primary/20 border-primary/40 text-primary-300' : 'border-neutral-800 text-neutral-400 hover:text-white'}`}
                                >
                                    <LayoutGrid className="w-4 h-4" />
                                </button>
                            </div>
                        )}

                        {isGallery ? (
                            <div className="mb-6 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                                {shareFiles.map(f => {
                                    const name = f.original_name.split('/').pop() || f.original_name;
                                    const mime = f.mime_type || '';
                                    const isImage = mime.startsWith('image/') && mime !== 'image/svg+xml';
                                    const fileUrl = `${API_URL}/shares/${id}/files/${f.id}`;
                                    return (
                                        <button
                                            key={f.id}
                                            type="button"
                                            onClick={() => preview(fileUrl, name)}
                                            title={name}
                                            className="group relative aspect-square overflow-hidden rounded-lg border border-neutral-800 bg-black/50 hover:border-primary/50 transition text-left"
                                        >
                                            {isImage ? (
                                                <img
                                                    src={`${fileUrl}/thumbnail`}
                                                    alt={name}
                                                    loading="lazy"
                                                    decoding="async"
                                                    className="w-full h-full object-cover"
                                                    onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = 'hidden'; }}
                                                />
                                            ) : (
                                                <div className="w-full h-full flex items-center justify-center text-neutral-500">
                                                    {mime.startsWith('video/') ? <Film className="w-8 h-8" /> : <FileIcon className="w-8 h-8" />}
                                                </div>
                                            )}
                                            <span className="absolute inset-x-0 bottom-0 truncate bg-black/60 px-2 py-1 text-xs text-neutral-200 opacity-0 group-hover:opacity-100 transition">
                                                {name}
                                            </span>
                                        </button>
                                    );
                                })}
                            </div>
                        ) : (
                            <div className="mb-6 overflow-hidden rounded-lg border border-neutral-800 bg-black/50">
                                <FileBrowser
                                    items={browserItems}
                                    mode="readonly"
                                    currentPath={browserPath}
                                    onNavigate={setBrowserPath}
                                    onPreview={(item) =>
                                        preview(`${API_URL}/shares/${id}/files/${item.id}`, item.name)
                                    }
                                    onDownload={(item) => {
                                        window.open(`${API_URL}/shares/${id}/files/${item.id}`, '_blank', 'noopener,noreferrer');
                                    }}
                                    className="!bg-transparent"
                                />
                            </div>
                        )}
                        <a
                            href={`${API_URL}/shares/${encodeURIComponent(id!)}/download`}
                            target="_blank"             // Opent in nieuw tabblad
                            rel="noopener noreferrer"
                            className="block w-full bg-gradient-brand hover:brightness-90 text-center text-white font-bold py-3 rounded-lg transition btn-press shadow-lg shadow-green-900/20"
                        >
                            Download everything (.zip)
                        </a>
                    </div>
                )}
            </div>
            <Footer />
        </div>
    );
};
