import React, { useState, useEffect, useRef, useCallback } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { listContainerVariants, listItemVariants } from '../lib/motionPresets';

import { useParams } from 'react-router-dom';
import {
    Download, Upload, File as FileIcon, Folder as FolderIcon, X, Check, Share2, Settings,
    LogOut, User, Shield,
    Trash2, Send, AlertTriangle, Loader2, Info, HelpCircle,
    XCircle, FileQuestion, CloudUpload, Eye,
    Copy, Plus, AlertCircle, ArrowRight, ChevronDown, Edit,
    Mail, Type, HardDrive, Calendar, MessageSquare, Globe,
    Sparkles, FileArchive, Contact, Lock as LockIcon
} from 'lucide-react';
import axios from 'axios';
import DOMPurify from 'dompurify';
import { useEscapeKey } from '../hooks/useEscapeKey';
import {
    startRegistration,
    startAuthentication
} from '@simplewebauthn/browser';
import { API_URL } from '../api/constants';
import {
    SHARES_LIST_CHANGED_EVENT,
    dispatchSharesListChanged,
    ACTIVE_UPLOAD_SHARE_EVENT,
    dispatchActiveUploadShare,
    dispatchConfigChanged,
    saveUploadState,
    loadUploadState,
    clearUploadState,
    formatBytes,
    UNITS,
    getUnitLabel,
    getFutureDate,
    computeChunkHash,
    getBackoffDelay,
    generateUUID,
    isValidHttpUrl,
    sortFiles,
    synthesizeDirectoryItems,
    traverseFileTree,
    processHandle,
} from '../lib';
import type { UploadItem, FileSystemHandle, FileSystemFileHandle, FileSystemDirectoryHandle } from '../types/upload';
import { useAppConfig } from '../context/AppConfigContext';
import { useUI } from '../context/UIContext';
import { GlobalStyles } from '../components/layout/GlobalStyles';
import { Footer } from '../components/layout/Footer';
import { ModalPortal } from '../components/ui/ModalPortal';
import { CopyButton } from '../components/ui/CopyButton';
import { ShareButton } from '../components/ui/ShareButton';
import { Checkbox } from '../components/ui/Checkbox';
import { Tooltip } from '../components/ui/Tooltip';
import { ExtensionSelector } from '../components/ui/ExtensionSelector';
import {
    ShareSettingsModal,
    type ShareSettingsAdvanced,
    type ShareSettingsOptions,
} from '../components/upload/ShareSettingsModal';
import { presetSelectionKey } from '../components/upload/PresetBar';
import { useSlugAvailability } from '../hooks/useSlugAvailability';
import {
    getAdminPresetsFromConfig,
    getShareDefaultsFromConfig,
    resolveEffectiveSharePolicy,
    type SharePresetConfig,
} from '../lib/sharePresets';


export function ReverseView({ active }: { active: boolean }) {
    const [shares, setShares] = useState<any[]>([]);
    const [createMode, setCreateMode] = useState(false);
    const [creating, setCreating] = useState(false);
    const [viewFiles, setViewFiles] = useState<any>(null);
    const [uploadedFiles, setUploadedFiles] = useState<any[]>([]);
    const [contacts, setContacts] = useState<any[]>([]);
    const [userPresets, setUserPresets] = useState<SharePresetConfig[]>([]);
    const [presetId, setPresetId] = useState<string | null>(null);
    const [openPrivacy, setOpenPrivacy] = useState(false);
    const [options, setOptions] = useState<ShareSettingsOptions>({
        name: '',
        password: '',
        recipients: '',
        message: '',
        thankYouMessage: '',
        customSlug: '',
        expirationVal: 1,
        expirationUnit: 'Weeks',
        maxDownloads: undefined,
        reverseMaxSizeVal: 1,
        reverseMaxSizeUnit: 'GB',
    });
    const [advanced, setAdvanced] = useState<ShareSettingsAdvanced>({
        allow_recipient_uploads: true,
        view_mode: 'list',
        strip_exif: false,
        webhook_url: '',
        notify_first_view: false,
        notify_first_download: false,
        notify_recipient_upload: true,
        notify_expiry: true,
    });
    const [idLength, setIdLength] = useState(12);
    const slugAvailability = useSlugAvailability(options.customSlug, createMode);
    const [copiedId, setCopiedId] = useState<string | null>(null);
    const [createResult, setCreateResult] = useState<{
        url: string;
        name?: string;
        expiresAt?: string | null;
    } | null>(null);
    const { notify, confirm, preview, isConfirming, isPreviewing } = useUI();
    const { config: revCfg } = useAppConfig();

    const globalDefaults = React.useMemo(() => getShareDefaultsFromConfig(revCfg), [revCfg]);
    const presetsEnabled = revCfg?.featurePresets !== false;
    const allowUserPresets = presetsEnabled && revCfg?.allowUserPresets === true;

    const reversePresets = React.useMemo(() => {
        if (!presetsEnabled) return [] as SharePresetConfig[];
        const adminList = getAdminPresetsFromConfig(revCfg).filter(
            (p) => p.enabled !== false && p.kind === 'reverse'
        );
        const personalList = allowUserPresets
            ? userPresets.filter((p) => p.enabled !== false && p.kind === 'reverse')
            : [];
        return [...adminList, ...personalList];
    }, [presetsEnabled, revCfg, allowUserPresets, userPresets]);

    const activePreset = React.useMemo(
        () => reversePresets.find((p) => presetSelectionKey(p) === presetId) ?? null,
        [reversePresets, presetId]
    );
    const effectivePolicy = React.useMemo(
        () => resolveEffectiveSharePolicy(globalDefaults, activePreset),
        [globalDefaults, activePreset]
    );

    // Esc keys
    useEscapeKey(() => setCreateMode(false), createMode && !isConfirming && !isPreviewing);
    useEscapeKey(() => setViewFiles(null), !!viewFiles && !isConfirming && !isPreviewing);

    const generateId = useCallback(async (len: number) => {
        try {
            const res = await fetch(`${API_URL}/utils/generate-id?length=${len}`, { credentials: 'include' });
            const data = await res.json();
            if (data.id) setOptions((prev) => ({ ...prev, customSlug: data.id }));
        } catch (e) { console.error(e); }
    }, []);

    const applyPolicyToModal = useCallback(
        (preset: SharePresetConfig | null, resetText = false) => {
            const policy = resolveEffectiveSharePolicy(globalDefaults, preset);
            const v = policy.values;
            setOptions((prev) => ({
                ...prev,
                ...(resetText ? { name: '', password: '', recipients: '' } : {}),
                expirationVal: v.expirationVal ?? 1,
                expirationUnit: v.expirationUnit || 'Weeks',
                reverseMaxSizeVal: v.reverseMaxSizeVal ?? 1,
                reverseMaxSizeUnit: (v.reverseMaxSizeUnit || 'GB') as 'MB' | 'GB' | 'TB',
                message: v.message ?? '',
                thankYouMessage: v.thankYouMessage ?? '',
            }));
            setAdvanced((prev) => ({
                ...prev,
                allow_recipient_uploads: true,
                notify_recipient_upload: v.notify_recipient_upload ?? true,
                notify_expiry: v.notify_expiry ?? true,
            }));
        },
        [globalDefaults]
    );

    const reverseDefaultsApplied = useRef(false);
    useEffect(() => {
        const cfg = revCfg;
        if (!cfg || typeof cfg !== 'object' || Object.keys(cfg).length === 0) return;
        if (reverseDefaultsApplied.current) return;
        reverseDefaultsApplied.current = true;
        const sl = cfg.shareIdLength ? parseInt(String(cfg.shareIdLength), 10) : 12;
        const validLen = !Number.isNaN(sl) && sl >= 8 ? sl : 12;
        setIdLength(validLen);
        generateId(validLen);
        applyPolicyToModal(null, false);
    }, [revCfg, generateId, applyPolicyToModal]);

    useEffect(() => {
        if (!active) return;
        fetch(`${API_URL}/contacts`, { credentials: 'include' })
            .then((r) => (r.ok ? r.json() : []))
            .then((data) => { if (Array.isArray(data)) setContacts(data); })
            .catch(() => {});
    }, [active]);

    useEffect(() => {
        if (!allowUserPresets) {
            setUserPresets([]);
            return;
        }
        let cancelled = false;
        fetch(`${API_URL}/users/me/presets`, { credentials: 'include' })
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
                if (!cancelled && data && Array.isArray(data.presets)) {
                    setUserPresets(data.presets.map((p: SharePresetConfig) => ({ ...p, scope: 'user' as const })));
                }
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [allowUserPresets, active]);

    const loadReverse = useCallback(async () => {
        try {
            const res = await fetch(`${API_URL}/reverse`, { credentials: 'include' });
            if (res.ok) {
                const data = await res.json();
                if (Array.isArray(data)) setShares(data);
            }
        } catch (e) { console.error(e); }
    }, []);

    useEffect(() => {
        if (!active) return;
        loadReverse();
    }, [active, loadReverse]);

    const openCreateModal = () => {
        setPresetId(null);
        setOpenPrivacy(false);
        applyPolicyToModal(null, true);
        generateId(idLength);
        setCreateMode(true);
    };

    const create = async () => {
        if (effectivePolicy.values.requirePassword && !options.password.trim()) {
            notify('A password is required for this link', 'error');
            return;
        }
        setCreating(true);
        try {
            const unitMul: Record<string, number> = {
                MB: 1024 ** 2,
                GB: 1024 ** 3,
                TB: 1024 ** 4,
            };
            const sizeInBytes = (Number(options.reverseMaxSizeVal) || 1) * (unitMul[options.reverseMaxSizeUnit] || unitMul.GB);

            const res = await fetch(`${API_URL}/reverse`, {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    name: options.name || activePreset?.label || 'File Request',
                    password: options.password || undefined,
                    expirationVal: Number(options.expirationVal) || 0,
                    expirationUnit: options.expirationUnit,
                    customSlug: options.customSlug || undefined,
                    maxSize: sizeInBytes,
                    notify: !!advanced.notify_recipient_upload,
                    notifyExpiry: !!advanced.notify_expiry,
                    message: options.message || undefined,
                    thankYouMessage: options.thankYouMessage || undefined,
                    sendEmailTo: options.recipients || undefined,
                    presetId: activePreset?.scope === 'admin' ? activePreset.id : undefined,
                }),
            });

            if (res.ok) {
                const data = await res.json();
                setCreateMode(false);
                setCreateResult({
                    url: data.url,
                    name: data.name,
                    expiresAt: data.expiresAt ?? null,
                });
                setPresetId(null);
                applyPolicyToModal(null, true);
                generateId(idLength);
                loadReverse();
            } else {
                const data = await res.json().catch(() => ({}));
                notify(data.error || 'Creation failed', 'error');
            }
        } catch {
            notify('Creation failed', 'error');
        } finally {
            setCreating(false);
        }
    };
    const deleteReverse = async (id: string) => { confirm("Delete?", async () => { await fetch(`${API_URL}/reverse/${id}`, { method: 'DELETE', credentials: 'include' }); loadReverse(); notify("Deleted", "success"); }); };
    const openFiles = async (id: string) => {
        const res = await fetch(`${API_URL}/reverse/${id}/files`, { credentials: 'include' });
        const json = await res.json();
        setUploadedFiles(json);


        // We reuse the viewFiles state logic, but we might need a separate state for the tree items if 'viewFiles' is just the ID string.
        // The original code used 'viewFiles' as the ID string. We'll stick to that and calculate the tree on render or use a useEffect/memo if needed.
        // For simplicity/perf, let's add a local var or state. Since this is inside MySharesView functional component, we can add a state for it at the top level or reuse 'uploadedFiles' if we typed it loosely. 
        // Better: let's add a state 'viewFilesTree' at the top level of MySharesView.
        setViewFiles(id);
    };

    const handleCopy = (id: string, url: string) => {
        navigator.clipboard.writeText(url);
        setCopiedId(id);
        setTimeout(() => setCopiedId(null), 2000);
    };

    if (createResult) {
        return (
            <div className="bg-neutral-900 p-4 md:p-8 rounded-2xl border border-neutral-800 text-center max-w-xl mx-auto mt-10 shadow-2xl anim-scale">
                <div className="w-16 h-16 md:w-20 md:h-20 bg-primary/20 rounded-full flex items-center justify-center mx-auto mb-4 md:mb-6">
                    <Check className="text-primary-400 w-8 h-8 md:w-10 md:h-10" />
                </div>
                <h2 className="text-2xl md:text-3xl font-bold text-white mb-6">Link created!</h2>
                <div className="bg-black/50 p-4 rounded-xl mb-6 border border-neutral-800">
                    <div className="flex flex-col sm:flex-row items-stretch gap-3">
                        <CopyButton
                            text={createResult.url}
                            className="flex-1 bg-transparent text-white px-2 outline-none font-mono text-sm justify-center break-all whitespace-normal text-center"
                        />
                        <ShareButton
                            variant="reverse"
                            url={createResult.url}
                            name={createResult.name}
                            expiresAt={createResult.expiresAt}
                            locale={revCfg?.appLocale}
                            onCopied={() => notify('Copied to clipboard', 'success')}
                            className="w-full sm:w-auto shrink-0"
                        />
                    </div>
                </div>
                <button
                    type="button"
                    onClick={() => setCreateResult(null)}
                    className="text-neutral-400 hover:text-white underline transition"
                >
                    Create another link
                </button>
            </div>
        );
    }

    if (viewFiles) {
        // Compute tree on the fly (or memoize if slow)
        const mapped: UploadItem[] = (uploadedFiles || []).map((f: any) => ({
            file: null,
            path: f.original_name,
            name: f.original_name.split('/').pop() || f.original_name,
            id: f.id,
            isDirectory: false,
            size: f.size
        }));
        const treeItems = sortFiles(synthesizeDirectoryItems(mapped));

        return (
            <div className="bg-neutral-900 rounded-xl border border-neutral-800 p-6 anim-scale">
                <div className="flex justify-between items-center mb-6"><h3 className="heading-panel flex gap-2"><Download className="text-primary-400" /> Received Files</h3><button onClick={() => setViewFiles(null)} className="text-neutral-400 hover:text-white transition">Back</button></div>
                {uploadedFiles.length === 0 ? <p className="text-neutral-500">Nothing uploaded yet.</p> : (
                    <div className="max-h-[500px] overflow-y-auto bg-black/30 rounded-lg border border-neutral-800" style={{ "--indent-step": "24px" } as React.CSSProperties}>
                        <style>{`@media (max-width: 768px) { [style*="--indent-step"] { --indent-step: 12px !important; } }`}</style>
                        {treeItems.map(item => {
                            const segments = item.path.split('/');
                            const depth = Math.max(0, segments.length - 1);

                            return (
                                <div key={item.id} className={`flex justify-between items-center px-3 py-2 last:border-0 hover:bg-neutral-800/50 transition gap-2 ${item.isDirectory ? 'bg-neutral-800/30' : ''}`}>
                                    <div className="flex items-center gap-2 md:gap-4 overflow-hidden flex-1 min-w-0" style={{ paddingLeft: `calc(${depth} * var(--indent-step, 12px))` }}>
                                        <div className="bg-black p-2 rounded-lg flex-shrink-0 relative">
                                            {item.isDirectory ? <FolderIcon className="w-4 h-4 text-primary-300" /> : <div className="uppercase text-xs font-bold text-primary-300 min-w-[2.5rem] w-auto text-center">{item.name.split('.').pop()}</div>}
                                            {depth > 0 && <div className="absolute -left-3 top-1/2 -translate-y-1/2 w-2 h-[1px] bg-neutral-600"></div>}
                                        </div>
                                        <div className="min-w-0 flex-1">
                                            <p className={`text-neutral-200 font-medium truncate text-sm md:text-base ${item.isDirectory ? 'text-primary-200' : ''}`}>{item.name}</p>
                                            {!item.isDirectory && <p className="text-neutral-500 text-xs">{formatBytes(item.size)}</p>}
                                        </div>
                                    </div>
                                    {!item.isDirectory && (
                                        <>
                                            <button onClick={() => preview(`${API_URL}/reverse/files/${item.id}/download`, item.name)} className="text-neutral-500 hover:text-white transition p-2 rounded hover:bg-neutral-800 flex-shrink-0" title="Preview"><Eye className="w-4 h-4" /></button>
                                            <a href={`${API_URL}/reverse/files/${encodeURIComponent(item.id)}/download`} className="text-primary-300 hover:text-white transition p-2 rounded hover:bg-neutral-800 flex-shrink-0"><Download className="w-4 h-4" /></a>
                                        </>
                                    )}
                                </div>
                            );
                        })}
                        <div className="p-4 border-t border-neutral-800 sticky bottom-0 bg-neutral-900/95 backdrop-blur">
                            <a href={`${API_URL}/reverse/${viewFiles}/download`} className="block w-full text-center bg-green-600 hover:bg-green-700 text-white px-4 py-3 rounded-lg font-bold transition btn-press shadow-lg shadow-green-900/20">Download everything (.zip)</a>
                        </div>
                    </div>
                )}
            </div>
        );
    }

    return (
        <div className="space-y-6 anim-slide">
            <div className="flex justify-between items-center">
                <h2 className="heading-section">Reverse Shares</h2>
                <button
                    onClick={openCreateModal}
                    className="bg-gradient-brand hover:brightness-90 text-white px-4 py-2 rounded-lg font-bold flex items-center gap-2 transition btn-press"
                >
                    <Plus className="w-4 h-4" /> New link
                </button>
            </div>

            <ShareSettingsModal
                open={createMode}
                context="reverse"
                isReverse
                options={options}
                onOptionsChange={setOptions}
                advanced={advanced}
                onAdvancedChange={setAdvanced}
                lockedFields={effectivePolicy.locked}
                requirePassword={!!effectivePolicy.values.requirePassword}
                allowNeverExpire={revCfg?.allowNeverExpire !== false && !revCfg?.demoMode}
                featureWebhooks={false}
                featureReverseEmbed
                locale={(revCfg?.appLocale as string) || 'en-GB'}
                idLength={idLength}
                onIdLengthChange={setIdLength}
                onGenerateId={generateId}
                slugAvailability={slugAvailability}
                contacts={contacts}
                openCollab={false}
                onToggleCollab={() => {}}
                openPrivacy={openPrivacy}
                onTogglePrivacy={() => setOpenPrivacy((v) => !v)}
                presets={reversePresets}
                activePresetId={presetId}
                onSelectPreset={(key) => {
                    const p = reversePresets.find((item) => presetSelectionKey(item) === key || item.id === key) ?? null;
                    setPresetId(p ? presetSelectionKey(p) : null);
                    applyPolicyToModal(p, false);
                }}
                onClearPreset={() => {
                    setPresetId(null);
                    applyPolicyToModal(null, false);
                }}
                submitting={creating}
                submitLabel={creating ? 'Creating...' : 'Create link'}
                onClose={() => setCreateMode(false)}
                onSubmit={() => { void create(); }}
            />

            {shares.length === 0 && !createMode && (
                <div className="bg-neutral-900/50 rounded-2xl border-2 border-dashed border-neutral-800 p-10 flex flex-col items-center justify-center text-neutral-500">
                    <FileQuestion className="w-12 h-12 mb-4 opacity-50" /><p className="text-lg font-medium">You don't have any reverse shares yet.</p><p className="text-sm">Create a link to receive files.</p>
                </div>
            )}

            <motion.div
                className="grid gap-4"
                variants={listContainerVariants}
                initial="hidden"
                animate="visible"
            >
                <AnimatePresence>
                    {shares.map(s => (
                        <motion.div
                            key={s.id}
                            variants={listItemVariants}
                            initial="hidden"
                            animate="visible"
                            exit="exit"
                            transition={{ duration: 0.25, ease: 'easeOut' }}
                            className="bg-neutral-900 p-4 md:p-6 rounded-xl border border-neutral-800 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 hover:border-neutral-600 transition duration-300"
                        >
                            <div>
                                <h4 className="font-bold text-white flex items-center gap-2">{s.name} {s.protected && <LockIcon className="w-3 h-3 text-yellow-500" />}</h4>
                                <div className="flex gap-2 md:gap-3 text-sm text-neutral-400 mt-1 flex-wrap items-center">
                                    <CopyButton text={s.url} className="bg-primary/10 text-primary-300 px-2 rounded font-mono break-all text-left whitespace-normal" />
                                    <span>{s.file_count || 0} receive files</span>

                                    {/* Datum weergave */}
                                    <span className="hidden sm:inline">•</span>
                                    <span>Expires on: {s.expires_at ? new Date(s.expires_at).toLocaleDateString() : 'Never'}</span>
                                </div>
                            </div>
                            <div className="flex gap-2 items-center flex-shrink-0">
                                <ShareButton
                                    variant="reverse"
                                    compact
                                    showLabel
                                    iconRow
                                    url={s.url}
                                    name={s.name}
                                    expiresAt={s.expires_at ?? null}
                                    locale={revCfg?.appLocale}
                                    onCopied={() => notify('Copied to clipboard', 'success')}
                                />
                                <button
                                    onClick={() => handleCopy(s.id, s.url)}
                                    className={`p-2 rounded transition-all duration-300 ${copiedId === s.id
                                        ? 'bg-green-600 text-white scale-110'
                                        : 'bg-neutral-700 hover:bg-neutral-600 text-white'
                                        }`}
                                    title="Copy link"
                                >
                                    {copiedId === s.id ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                                </button>
                                <button onClick={() => openFiles(s.id)} className="p-2 bg-primary hover:bg-primary-700 rounded text-white transition" title="View files"><Eye className="w-4 h-4" /></button>
                                <button onClick={() => deleteReverse(s.id)} className="p-2 bg-red-500/10 text-red-500 hover:bg-red-500/20 rounded transition"><Trash2 className="w-4 h-4" /></button>
                            </div>
                        </motion.div>
                    ))}
                </AnimatePresence>
            </motion.div>
        </div>
    );
};

