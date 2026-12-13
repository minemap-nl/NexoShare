import React, { useState, useEffect, useRef, useCallback } from 'react';
import { AnimatePresence, motion } from 'motion/react';

import { useParams } from 'react-router-dom';
import {
    Download, Upload, File as FileIcon, Folder as FolderIcon, Check, Share2, Settings,
    LogOut, User, Shield,
    Trash2, Send, AlertTriangle, Loader2, Info, HelpCircle,
    FileQuestion, CloudUpload,
    Plus, AlertCircle, ArrowRight, ChevronDown, Edit,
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
    getUploadErrorMessage,
    generateUUID,
    isValidHttpUrl,
    sortFiles,
    synthesizeDirectoryItems,
    traverseFileTree,
    processHandle,
    uploadFileViaTus,
    resolveTusChunkSize,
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
import { ExtensionSelector } from '../components/ui/ExtensionSelector';
import { Tooltip } from '../components/ui/Tooltip';
import { IosPickerNotice } from '../components/ui/IosPickerNotice';
import { useIosPickerNotice } from '../hooks/useIosPickerNotice';
import { FileBrowser } from '../components/files/FileBrowser';
import { PresetBar, presetSelectionKey } from '../components/upload/PresetBar';
import {
    ShareSettingsModal,
    type ShareSettingsAdvanced,
    type ShareSettingsOptions,
} from '../components/upload/ShareSettingsModal';
import { useSlugAvailability } from '../hooks/useSlugAvailability';
import {
    getAdminPresetsFromConfig,
    getShareDefaultsFromConfig,
    resolveEffectiveSharePolicy,
    type SharePresetConfig,
} from '../lib/sharePresets';


export type UploadViewProps = {
    active: boolean;
    onUploadSurfaceChange?: (s: { showSuccess: boolean }) => void;
    registerReset?: React.MutableRefObject<(() => void) | null>;
};

export function UploadView({ active, onUploadSurfaceChange, registerReset }: UploadViewProps) {
    const [files, setFiles] = useState<UploadItem[]>([]);
    const [uploading, setUploading] = useState(false);
    const [finalizing, setFinalizing] = useState(false);
    const [uploadProgress, setUploadProgress] = useState(0);
    const [result, setResult] = useState<any>(null);
    const [showSettings, setShowSettings] = useState(false);
    const [options, setOpts] = useState<ShareSettingsOptions>({
        name: '', password: '', recipients: '', message: '', thankYouMessage: '', customSlug: '',
        expirationVal: 1 as number | '', expirationUnit: 'Weeks',
        maxDownloads: undefined as number | undefined,
        reverseMaxSizeVal: 1 as number | '',
        reverseMaxSizeUnit: 'GB',
    });
    /** Laag 3 capability + notification options (progressive disclosure). */
    const [advanced, setAdvanced] = useState<ShareSettingsAdvanced>({
        allow_recipient_uploads: false,
        view_mode: 'auto' as 'auto' | 'list' | 'gallery',
        strip_exif: false,
        webhook_url: '',
        notify_first_view: false,
        notify_first_download: false,
        notify_recipient_upload: false,
        notify_expiry: true,
    });
    const [userPresets, setUserPresets] = useState<SharePresetConfig[]>([]);
    const [openCollab, setOpenCollab] = useState(false);
    const [openPrivacy, setOpenPrivacy] = useState(false);
    const [idLength, setIdLength] = useState(12);
    const slugAvailability = useSlugAvailability(options.customSlug, showSettings);
    const [contacts, setContacts] = useState<any[]>([]);
    /** Folder currently shown in the staging FileBrowser ('' = root). */
    const [browserPath, setBrowserPath] = useState('');
    /** Selected share preset. */
    const [presetId, setPresetId] = useState<string | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const folderInputRef = useRef<HTMLInputElement>(null); // Nieue Ref voor mappen
    /** Houdt altijd de laatste files/options bij voor async upload + sessionStorage (geen stale closure). */
    const filesRef = useRef<UploadItem[]>(files);
    const optionsRef = useRef(options);
    const hasSeenSuccessWhileUploadTabActiveRef = useRef(false);
    const pendingResetOnNextUploadFocusRef = useRef(false);
    const prevActiveRef = useRef(active);
    const { notify, preview, isConfirming, isPreviewing } = useUI();
    const {
        isIOS,
        noticeOpen,
        intent: iosNoticeIntent,
        requestAction,
        confirmNotice,
        dismissNotice,
    } = useIosPickerNotice();

    // Must not rely on useEffect: if the user switches tabs before effects run, hasSeen would stay false
    // and leaving the Upload tab would never arm pendingReset (Docker / fast navigation).
    if (active && result) {
        hasSeenSuccessWhileUploadTabActiveRef.current = true;
    }
    const { config: appCfg } = useAppConfig();

    useEffect(() => { filesRef.current = files; }, [files]);
    useEffect(() => { optionsRef.current = options; }, [options]);
    const presetIdRef = useRef<string | null>(presetId);
    useEffect(() => { presetIdRef.current = presetId; }, [presetId]);
    const advancedRef = useRef(advanced);
    useEffect(() => { advancedRef.current = advanced; }, [advanced]);

    useEscapeKey(() => setShowSettings(false), showSettings && !isConfirming && !isPreviewing);
    const [locale, setLocale] = useState('en-GB');
    const [maxLimitLabel, setMaxLimitLabel] = useState('');
    const uploadDefaultsFromConfigApplied = useRef(false);

    const globalDefaults = React.useMemo(() => getShareDefaultsFromConfig(appCfg), [appCfg]);
    const presetsEnabled = appCfg?.featurePresets !== false;
    const allowUserPresets = presetsEnabled && appCfg?.allowUserPresets === true;

    const availablePresets = React.useMemo(() => {
        if (!presetsEnabled) return [] as SharePresetConfig[];
        const adminList = getAdminPresetsFromConfig(appCfg).filter((p) => p.enabled !== false);
        const personalList = allowUserPresets ? userPresets.filter((p) => p.enabled !== false) : [];
        const combined = [...adminList, ...personalList];
        if (appCfg?.featureReverseEmbed === false) {
            return combined.filter((p) => p.kind !== 'reverse');
        }
        return combined;
    }, [presetsEnabled, appCfg, allowUserPresets, userPresets]);

    const activePreset = React.useMemo(
        () => availablePresets.find((p) => presetSelectionKey(p) === presetId) ?? null,
        [availablePresets, presetId]
    );
    const activePresetRef = useRef<SharePresetConfig | null>(activePreset);
    useEffect(() => { activePresetRef.current = activePreset; }, [activePreset]);

    const effectivePolicy = React.useMemo(
        () => resolveEffectiveSharePolicy(globalDefaults, activePreset),
        [globalDefaults, activePreset]
    );
    const effectivePolicyRef = useRef(effectivePolicy);
    useEffect(() => { effectivePolicyRef.current = effectivePolicy; }, [effectivePolicy]);

    const isReverseMode = activePreset?.kind === 'reverse' || advanced.allow_recipient_uploads;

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

    // Clear active preset if admin disabled presets or removed it
    useEffect(() => {
        if (presetId && !availablePresets.some((p) => presetSelectionKey(p) === presetId)) {
            setPresetId(null);
        }
    }, [presetId, availablePresets]);

    useEffect(() => {
        const cfg = appCfg;
        if (!cfg || typeof cfg !== 'object' || Object.keys(cfg).length === 0) return;
        if (cfg.appLocale) setLocale(cfg.appLocale as string);
        if (!uploadDefaultsFromConfigApplied.current) {
            uploadDefaultsFromConfigApplied.current = true;
            if (cfg.shareIdLength) {
                const sl = parseInt(String(cfg.shareIdLength), 10);
                if (!Number.isNaN(sl)) {
                    setIdLength(sl);
                    generateId(sl);
                }
            }
            const policy = resolveEffectiveSharePolicy(getShareDefaultsFromConfig(cfg), null);
            const v = policy.values;
            setOpts(prev => ({
                ...prev,
                expirationVal: v.expirationVal ?? (cfg.defaultExpirationVal as number) ?? 1,
                expirationUnit: v.expirationUnit || (cfg.defaultExpirationUnit as string) || 'Weeks',
                maxDownloads: v.maxDownloads ?? undefined,
                message: v.message || prev.message,
                thankYouMessage: v.thankYouMessage || prev.thankYouMessage,
                reverseMaxSizeVal: v.reverseMaxSizeVal ?? (cfg.reverseDefaultMaxSizeVal as number) ?? 1,
                reverseMaxSizeUnit: (v.reverseMaxSizeUnit || (cfg.reverseDefaultMaxSizeUnit as any) || 'GB') as 'MB' | 'GB' | 'TB',
            }));
            setAdvanced(prev => ({
                ...prev,
                view_mode: v.view_mode || 'auto',
                strip_exif: !!v.strip_exif,
                notify_first_view: !!v.notify_first_view,
                notify_first_download: !!v.notify_first_download,
                notify_recipient_upload: !!v.notify_recipient_upload,
                notify_expiry: v.notify_expiry ?? true,
            }));
        }
        const maxVal = (cfg.maxSizeVal as number) ?? 10;
        const maxUnit = (cfg.maxSizeUnit as string) || 'GB';
        setMaxLimitLabel(`${maxVal} ${maxUnit}`);
    }, [appCfg]);

    useEffect(() => {
        const loadData = async () => {
            try {
                const res = await fetch(`${API_URL}/contacts`, { credentials: 'include' });
                if (res.ok) {
                    const data = await res.json();
                    if (Array.isArray(data)) setContacts(data);
                }
            } catch (e) { console.error(e); }
        };
        loadData();

        // Restore from sessionStorage (page refresh). File/Blob objecten zijn niet te serialiseren — geen file-lijst herstellen.
        const saved = loadUploadState();
        if (saved) {
            if (saved.options) setOpts(prev => ({ ...prev, ...saved.options }));
            if (saved.result && !saved.uploading) setResult(saved.result);
            // Na refresh bestaat er geen lopende JS-upload meer; voorkom valse "uploading" in storage/UI.
            if (saved.uploading) {
                clearUploadState();
                const { uploading: _u, files: _f, progress: _p, ...kept } = saved;
                saveUploadState({ ...kept, uploading: false });
            }
        }
    }, []);

    const generateId = async (len: number) => {
        try {
            const res = await fetch(`${API_URL}/utils/generate-id?length=${len}`, { credentials: 'include' });
            const data = await res.json();
            if (data.id) setOpts(prev => ({ ...prev, customSlug: data.id }));
        } catch (e) { console.error(e); }
    };

    const handleDrop = async (e: any) => {
        e.preventDefault();

        const items = e.dataTransfer.items;
        if (items) {
            const promises = [];
            for (let i = 0; i < items.length; i++) {
                const item = items[i].webkitGetAsEntry ? items[i].webkitGetAsEntry() : null;
                if (item) {
                    promises.push(traverseFileTree(item));
                } else if (items[i].kind === 'file') {
                    // Fallback
                    const f = items[i].getAsFile();
                    if (f) promises.push(Promise.resolve([{
                        file: f,
                        path: f.name,
                        name: f.name,
                        id: generateUUID(),
                        isDirectory: false,
                        size: f.size
                    }]));
                }
            }
            const results = await Promise.all(promises);
            let flatFiles = results.flat();

            // Consolidate and Sort
            setFiles(prev => {
                const updated = sortFiles(synthesizeDirectoryItems([...prev, ...flatFiles]));
                if (!uploading) saveUploadState({ files: updated, options: optionsRef.current, uploading: false });
                return updated;
            });
        } else if (e.target.files) {
            // Fallback
            const newFiles = Array.from(e.target.files as FileList).map((f: any) => ({
                file: f,
                path: f.webkitRelativePath || f.name,
                name: f.name,
                id: generateUUID(),
                isDirectory: false,
                size: f.size
            }));
            setFiles(prev => {
                const updated = sortFiles(synthesizeDirectoryItems([...prev, ...newFiles]));
                if (!uploading) saveUploadState({ files: updated, options: optionsRef.current, uploading: false });
                return updated;
            });
        }

        // Reset inputs
        if (e.target.value) e.target.value = '';
    };

    const handleFileSelect = (e: any) => {
        if (e.target.files) {
            const list = Array.from(e.target.files as FileList);
            const newFiles = list.map((f: any) => ({
                file: f,
                path: f.webkitRelativePath || f.name,
                name: f.name,
                id: generateUUID(),
                isDirectory: false,
                size: f.size
            }));

            setFiles(prev => {
                const updated = sortFiles(synthesizeDirectoryItems([...prev, ...newFiles]));
                if (!uploading) saveUploadState({ files: updated, options: optionsRef.current, uploading: false });
                return updated;
            });
            if (isIOS && list.length > 0 && e.target === fileInputRef.current) {
                notify(
                    list.length === 1 ? '1 file added' : `${list.length} files added`,
                    'success'
                );
            }
            e.target.value = '';
        }
    };

    // --- On Pick Folder: Native API with Fallback ---
    const onPickFolder = async () => {
        try {
            // @ts-ignore: API might not be in standard definitions yet
            if (window.showDirectoryPicker) {
                // @ts-ignore
                const dirHandle = await window.showDirectoryPicker();
                const items = await processHandle(dirHandle);
                setFiles(prev => {
                    const updated = sortFiles(synthesizeDirectoryItems([...prev, ...items]));
                    if (!uploading) saveUploadState({ files: updated, options: optionsRef.current, uploading: false });
                    return updated;
                });
            } else {
                // Fallback for Safari/Firefox
                folderInputRef.current?.click();
            }
        } catch (err: any) {
            // AbortError means user cancelled, ignore.
            if (err.name !== 'AbortError') {
                console.error('Folder pick failed, trying fallback...', err);
                folderInputRef.current?.click();
            }
        }
    };

    // Warn before leaving page during upload
    useEffect(() => {
        const handleBeforeUnload = (e: BeforeUnloadEvent) => {
            if ((window as any).__uploading) {
                e.preventDefault();
                e.returnValue = 'Upload in progress. Are you sure you want to leave?';
                return e.returnValue;
            }
        };
        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => window.removeEventListener('beforeunload', handleBeforeUnload);
    }, []);

    const handleUpload = async () => {
        const optsNow = optionsRef.current;
        const advNow = advancedRef.current;
        const activePresetNow = activePresetRef.current;
        const policyNow = effectivePolicyRef.current;

        if (policyNow.values.requirePassword && !optsNow.password.trim()) {
            notify('A password is required for this share', 'error');
            setShowSettings(true);
            return;
        }

        setUploading(true);
        setShowSettings(false);
        setUploadProgress(0);
        (window as any).__uploading = true;

        let currentShareId: string | null = null;
        /** Voorkomt dat finally sessionStorage opnieuw vult na clearUploadState (cancel / lege upload / success). */
        let storageHandled = false;

        saveUploadState({ files: filesRef.current, options: optsNow, uploading: true, progress: 0 });

        try {
            // Reverse / file request share without owner files.
            if (activePresetNow?.kind === 'reverse' || advNow.allow_recipient_uploads) {
                const unitMul: Record<string, number> = {
                    KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4,
                };
                const revSizeVal = Number(optsNow.reverseMaxSizeVal) || 1;
                const revSizeUnit = optsNow.reverseMaxSizeUnit || 'GB';
                const maxSize = revSizeVal * (unitMul[revSizeUnit] || unitMul.GB);
                const reverseRes = await axios.post(`${API_URL}/reverse`, {
                    name: optsNow.name || activePresetNow?.label || 'File request',
                    password: optsNow.password || undefined,
                    expirationVal: Number(optsNow.expirationVal) || 0,
                    expirationUnit: optsNow.expirationUnit,
                    customSlug: optsNow.customSlug || undefined,
                    maxSize,
                    notify: !!advNow.notify_recipient_upload,
                    notifyExpiry: !!advNow.notify_expiry,
                    message: optsNow.message || undefined,
                    thankYouMessage: optsNow.thankYouMessage || undefined,
                    sendEmailTo: optsNow.recipients || undefined,
                    presetId: activePresetNow?.scope === 'admin' ? activePresetNow.id : undefined,
                });
                clearUploadState();
                storageHandled = true;
                setResult({
                    shareUrl: reverseRes.data.url,
                    recipientsNotified: !appCfg?.demoMode && Boolean(reverseRes.data?.recipientsNotified),
                });
                dispatchSharesListChanged();
                notify('Upload request ready', 'success');
                return;
            }

            const configRes = await fetch(`${API_URL}/config`, { credentials: 'include' });
            const config = await configRes.json();

            const k = 1024;
            const sizeMap: any = { 'KB': k, 'MB': k * k, 'GB': k * k * k, 'TB': k * k * k * k };
            const rawMaxSizeVal = Number(config?.maxSizeVal ?? 10);
            const maxSizeVal = Number.isFinite(rawMaxSizeVal) && rawMaxSizeVal > 0 ? rawMaxSizeVal : 10;
            const fallbackMaxUnit = config?.demoMode ? 'MB' : 'GB';
            const maxSizeUnit = String(config?.maxSizeUnit ?? fallbackMaxUnit);
            const maxBytes = maxSizeVal * (sizeMap[maxSizeUnit] || sizeMap['GB']);

            const uploadableFiles = filesRef.current.filter(f => !f.isDirectory && f.file && !f.cancelled);
            const totalUploadSize = uploadableFiles.reduce((acc, item) => acc + item.size, 0);

            if (uploadableFiles.length === 0) {
                notify('No files to upload', 'error');
                return;
            }

            if (totalUploadSize > maxBytes) {
                throw new Error(`Total size (${formatBytes(totalUploadSize)}) exceeds the limit of ${maxSizeVal} ${maxSizeUnit}.`);
            }

            const rawChunkSizeVal = Number(config?.chunkSizeVal ?? 20);
            const chunkSizeVal = Number.isFinite(rawChunkSizeVal) && rawChunkSizeVal > 0 ? rawChunkSizeVal : 20;
            const chunkSizeUnit = String(config?.chunkSizeUnit ?? 'MB');
            const configChunkBytes = chunkSizeVal * (sizeMap[chunkSizeUnit] || sizeMap['MB']);
            const CHUNK_SIZE = resolveTusChunkSize(configChunkBytes);

            const initPayload = {
                ...optsNow,
                // Backend forces is_live=true for outbound; reverse uses /reverse instead.
                strip_exif: advNow.strip_exif,
                view_mode: advNow.view_mode,
                webhook_url: advNow.webhook_url.trim() || undefined,
                notify_first_view: advNow.notify_first_view,
                notify_first_download: advNow.notify_first_download,
                notify_recipient_upload: advNow.notify_recipient_upload,
                notify_expiry: advNow.notify_expiry,
                presetId: activePresetNow?.scope === 'admin' ? activePresetNow.id : undefined,
                totalUploadBytes: totalUploadSize,
                fileNames: uploadableFiles.map((item) => item.path || item.name),
            };
            const initRes = await axios.post(`${API_URL}/shares/init`, initPayload);

            if (!initRes.data.success) throw new Error('Initialization failed');

            const shareId = initRes.data.shareId;
            currentShareId = shareId;
            dispatchActiveUploadShare(shareId);

            let uploadedCount = 0;
            let uploadedBytes = 0;
            const totalBytes = Math.max(totalUploadSize, 1);
            const fileByteOffset = new Map<string, number>();

            const abortController = new AbortController();
            (window as any).__uploadAbortController = abortController;

            for (const item of uploadableFiles) {
                const currentFileState = filesRef.current.find(f => f.id === item.id);
                if (!currentFileState || currentFileState.cancelled) {
                    continue;
                }

                const file = item.file as File;
                fileByteOffset.set(item.id, 0);

                try {
                    await uploadFileViaTus({
                        file,
                        shareId,
                        relativePath: item.path || file.name,
                        chunkSize: CHUNK_SIZE,
                        signal: abortController.signal,
                        onProgress: (sent) => {
                            const prevSent = fileByteOffset.get(item.id) || 0;
                            uploadedBytes += Math.max(0, sent - prevSent);
                            fileByteOffset.set(item.id, sent);
                            const progress = Math.min(Math.round((uploadedBytes * 100) / totalBytes), 99);
                            setUploadProgress(progress);
                            setFiles(prev => {
                                const updated = prev.map(f =>
                                    f.id === item.id
                                        ? { ...f, uploadProgress: Math.min(Math.round((sent * 100) / Math.max(file.size, 1)), 99) }
                                        : f
                                );
                                saveUploadState({
                                    files: updated,
                                    options: optionsRef.current,
                                    uploading: true,
                                    progress,
                                });
                                return updated;
                            });
                        },
                    });
                } catch (err: any) {
                    if (err?.name === 'AbortError' || abortController.signal.aborted) {
                        throw new Error('cancelled');
                    }
                    throw err;
                }

                const fileState = filesRef.current.find(f => f.id === item.id);
                if (!fileState?.cancelled) {
                    uploadedCount += 1;
                    setFiles(prev => prev.map(f =>
                        f.id === item.id ? { ...f, uploadProgress: 100 } : f
                    ));
                }
            }

            setUploadProgress(99);

            if (uploadedCount === 0) {
                setFiles([]);
                clearUploadState();
                storageHandled = true;
                notify('Upload cancelled', 'info');
                try { await axios.delete(`${API_URL}/shares/${shareId}`); } catch { /* noop */ }
                dispatchSharesListChanged();
                return;
            }

            setFinalizing(true);
            let finalRes;
            try {
                finalRes = await axios.post(`${API_URL}/shares/${shareId}/finalize`, {
                    tusComplete: true,
                });
            } catch (err: any) {
                const status = err?.response?.status;
                if (status === 503 || status === 504 || status === 502) {
                    await new Promise(res => setTimeout(res, 1000));
                    finalRes = await axios.post(`${API_URL}/shares/${shareId}/finalize`, {
                        tusComplete: true,
                    });
                } else {
                    throw err;
                }
            }
            setFinalizing(false);

            if (finalRes.data.success) {
                setResult(finalRes.data);
                storageHandled = true;
                saveUploadState({ files: [], options: optionsRef.current, uploading: false, result: finalRes.data });
                notify("Successfully uploaded!", "success");
                dispatchSharesListChanged();
                setTimeout(() => {
                    clearUploadState();
                    setFiles([]);
                }, 2000);
            }

        } catch (e: any) {
            if (e.name === 'AbortError' || e.message?.includes('cancelled')) {
                if (currentShareId) {
                    try { await axios.delete(`${API_URL}/shares/${currentShareId}`); } catch { /* noop */ }
                }
                try {
                    const res = await fetch(`${API_URL}/utils/generate-id?length=12`, { credentials: 'include' });
                    const data = await res.json();
                    if (data.id) setOpts(prev => ({ ...prev, customSlug: data.id }));
                } catch { /* noop */ }
                setFiles(prev => prev.map(f => ({ ...f, cancelled: false, uploadProgress: 0 })));
                notify("Upload cancelled", "info");
                clearUploadState();
                storageHandled = true;
                dispatchSharesListChanged();
                return;
            }

            if (currentShareId) {
                try {
                    await axios.delete(`${API_URL}/shares/${currentShareId}`);
                } catch (cleanupErr) { console.error("Cleanup failed", cleanupErr); }
                dispatchSharesListChanged();
            }

            const msg = getUploadErrorMessage(e);
            notify(msg, "error");
        } finally {
            dispatchActiveUploadShare(null);
            delete (window as any).__uploadAbortController;
            delete (window as any).__uploading;
            setUploading(false);
            setFinalizing(false);
            setUploadProgress(0);
            setFiles(prev => {
                const next = prev.map(f => ({ ...f, cancelled: false, uploadProgress: 0 }));
                if (!storageHandled) {
                    saveUploadState({
                        files: next,
                        options: optionsRef.current,
                        uploading: false,
                        progress: 0
                    });
                }
                return next;
            });
        }
    };

    // Fall back to the root when the folder being viewed no longer exists (removed files, finished upload).
    useEffect(() => {
        if (!browserPath) return;
        const exists = files.some(f => f.path === browserPath || f.path.startsWith(browserPath + '/'));
        if (!exists) setBrowserPath('');
    }, [files, browserPath]);

    const handleRemoveItem = (item: UploadItem) => {
        if (uploading) {
            // Mark as cancelled during upload
            setFiles(prev => prev.map(f =>
                (f.id === item.id || f.path.startsWith(item.path + '/'))
                    ? { ...f, cancelled: true }
                    : f
            ));
            // Abort the upload
            const abortCtrl = (window as any).__uploadAbortController;
            if (abortCtrl) {
                abortCtrl.abort();
            }
        } else {
            setFiles(prev => {
                const next = prev.filter(x => x.id !== item.id && !x.path.startsWith(item.path + '/'));
                saveUploadState({ files: next, options: optionsRef.current, uploading: false });
                return next;
            });
        }
    };

    const applyPolicyToState = useCallback(
        (preset: SharePresetConfig | null) => {
            const policy = resolveEffectiveSharePolicy(globalDefaults, preset);
            const v = policy.values;
            const rev = preset?.kind === 'reverse';
            setOpts((prev) => ({
                ...prev,
                expirationVal: v.expirationVal ?? 1,
                expirationUnit: v.expirationUnit || 'Weeks',
                maxDownloads: v.maxDownloads ?? undefined,
                message: v.message ?? '',
                thankYouMessage: v.thankYouMessage ?? '',
                reverseMaxSizeVal: v.reverseMaxSizeVal ?? 1,
                reverseMaxSizeUnit: (v.reverseMaxSizeUnit || 'GB') as 'MB' | 'GB' | 'TB',
                password: preset && !v.requirePassword && preset.id === 'quick' ? '' : prev.password,
            }));
            setAdvanced((prev) => ({
                ...prev,
                allow_recipient_uploads: rev,
                view_mode: v.view_mode || 'auto',
                strip_exif: !!v.strip_exif,
                notify_first_view: !!v.notify_first_view,
                notify_first_download: !!v.notify_first_download,
                notify_recipient_upload: rev ? (v.notify_recipient_upload ?? true) : !!v.notify_recipient_upload,
                notify_expiry: v.notify_expiry ?? true,
                webhook_url: preset?.id === 'quick' ? '' : prev.webhook_url,
            }));
            setOpenCollab(rev || (!!v.view_mode && v.view_mode !== 'auto'));
            setOpenPrivacy(
                rev ||
                    !!v.strip_exif ||
                    !!v.notify_first_view ||
                    !!v.notify_first_download ||
                    !!v.notify_recipient_upload
            );
        },
        [globalDefaults]
    );

    const applyPreset = (key: string) => {
        const preset = availablePresets.find((p) => presetSelectionKey(p) === key || p.id === key);
        if (!preset) return;
        if (preset.kind === 'reverse' && appCfg?.featureReverseEmbed === false) {
            notify('File requests are disabled by the administrator', 'error');
            return;
        }
        setPresetId(presetSelectionKey(preset));
        applyPolicyToState(preset);
    };

    const clearPreset = () => {
        setPresetId(null);
        applyPolicyToState(null);
    };

    const presetSummary = (() => {
        const val = Number(options.expirationVal);
        const expiry = Number.isFinite(val) && val > 0
            ? `Expires in ${val} ${getUnitLabel(val, options.expirationUnit).toLowerCase()}`
            : 'Never expires';
        const bits = [
            expiry,
            options.password
                ? 'Password'
                : effectivePolicy.values.requirePassword
                    ? 'Password required'
                    : 'No password',
            !isReverseMode && advanced.strip_exif ? 'Strip EXIF' : null,
            isReverseMode ? 'File request' : null,
        ].filter(Boolean);
        return bits.join(' · ');
    })();

    const openFilePicker = () => fileInputRef.current?.click();
    const requestFilePick = () => requestAction(openFilePicker, 'pick');
    const requestSend = () => requestAction(() => { void handleUpload(); }, 'upload');

    const [qrCode, setQrCode] = useState<string | null>(null);

    const reset = useCallback(() => {
        pendingResetOnNextUploadFocusRef.current = false;
        hasSeenSuccessWhileUploadTabActiveRef.current = false;
        setResult(null);
        setQrCode(null);
        clearUploadState();
        setPresetId(null);
        setBrowserPath('');
        setOpenCollab(false);
        setOpenPrivacy(false);
        const policy = resolveEffectiveSharePolicy(globalDefaults, null);
        const v = policy.values;
        setAdvanced({
            allow_recipient_uploads: false,
            view_mode: v.view_mode || 'auto',
            strip_exif: !!v.strip_exif,
            webhook_url: '',
            notify_first_view: !!v.notify_first_view,
            notify_first_download: !!v.notify_first_download,
            notify_recipient_upload: !!v.notify_recipient_upload,
            notify_expiry: v.notify_expiry ?? true,
        });
        setOpts({
            name: '',
            password: '',
            recipients: '',
            message: v.message || '',
            thankYouMessage: v.thankYouMessage || '',
            customSlug: '',
            expirationVal: v.expirationVal ?? 1,
            expirationUnit: v.expirationUnit || 'Weeks',
            maxDownloads: v.maxDownloads ?? undefined,
            reverseMaxSizeVal: v.reverseMaxSizeVal ?? 1,
            reverseMaxSizeUnit: (v.reverseMaxSizeUnit || 'GB') as 'MB' | 'GB' | 'TB',
        });
        generateId(idLength);
    }, [idLength, globalDefaults]);

    useEffect(() => {
        onUploadSurfaceChange?.({ showSuccess: !!result });
    }, [result, onUploadSurfaceChange]);

    useEffect(() => {
        if (registerReset) {
            registerReset.current = () => reset();
            return () => { registerReset.current = null; };
        }
    }, [registerReset, reset]);

    useEffect(() => {
        const prev = prevActiveRef.current;
        if (prev && !active) {
            if (result && hasSeenSuccessWhileUploadTabActiveRef.current) {
                pendingResetOnNextUploadFocusRef.current = true;
            }
        }
        if (!prev && active) {
            if (pendingResetOnNextUploadFocusRef.current) {
                pendingResetOnNextUploadFocusRef.current = false;
                hasSeenSuccessWhileUploadTabActiveRef.current = false;
                reset();
            }
        }
        prevActiveRef.current = active;
    }, [active, result, reset]);

    useEffect(() => {
        if (result?.shareUrl) {
            fetch(`${API_URL}/utils/qr?url=${encodeURIComponent(result.shareUrl)}`)
                .then(r => r.json())
                .then(d => setQrCode(d.qr))
                .catch(console.error);
        }
    }, [result]);

    const shareExpiresAt = (() => {
        const val = options.expirationVal;
        if (val === '' || val === undefined || val === null || Number(val) <= 0) return null;
        const k: Record<string, number> = {
            Minutes: 60000, Hours: 3600000, Days: 86400000,
            Weeks: 604800000, Months: 2592000000, Years: 31536000000,
        };
        return new Date(Date.now() + Number(val) * (k[options.expirationUnit] || 604800000));
    })();

    if (result) return (
        <div className="bg-neutral-900 p-4 md:p-8 rounded-2xl border border-neutral-800 text-center max-w-xl mx-auto mt-10 shadow-2xl anim-scale">
            <div className="w-16 h-16 md:w-20 md:h-20 bg-primary/20 rounded-full flex items-center justify-center mx-auto mb-4 md:mb-6"><Check className="text-primary-400 w-8 h-8 md:w-10 md:h-10" /></div>
            <h2 className={`text-2xl md:text-3xl font-bold text-white ${result.recipientsNotified === true ? 'mb-2' : 'mb-6'}`}>Files Shared!</h2>
            {result.recipientsNotified === true && (
                <p className="text-neutral-400 mb-6">The recipients have been notified.</p>
            )}

            <div className="bg-black/50 p-4 rounded-xl mb-6 border border-neutral-800">
                <div className="flex flex-col sm:flex-row items-stretch gap-3 mb-4">
                    <CopyButton text={result.shareUrl} className="flex-1 bg-transparent text-white px-2 outline-none font-mono text-sm justify-center break-all whitespace-normal text-center" />
                    <ShareButton
                        variant="outbound"
                        url={result.shareUrl}
                        name={options.name}
                        description={options.message}
                        expiresAt={shareExpiresAt}
                        locale={appCfg?.appLocale}
                        onCopied={() => notify('Copied to clipboard', 'success')}
                        className="w-full sm:w-auto shrink-0"
                    />
                </div>
                {/* QR Code Sectie - Klikbaar om te kopiëren */}
                {qrCode && (
                    <div className="flex flex-col items-center justify-center pt-6 border-t border-neutral-800 mt-4">
                        <div
                            className="bg-white p-3 rounded-xl mb-3 cursor-pointer shadow-lg transition-transform duration-200 ease-out hover:scale-105 active:scale-95"
                            onClick={async () => {
                                try {
                                    const res = await fetch(qrCode);
                                    const blob = await res.blob();
                                    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
                                    const el = document.getElementById('qr-hint');
                                    if (el) { el.innerText = "Copied!"; setTimeout(() => el.innerText = "Click to copy QR", 2000); }
                                } catch (e) {
                                    console.error('Copy failed', e);
                                }
                            }}
                        >
                            {qrCode && (qrCode.startsWith('data:image/') || qrCode.startsWith('https://')) ?
                                <img src={qrCode} alt="QR Code" className="w-32 h-32" />
                                : null
                            }
                        </div>
                        <p id="qr-hint" className="text-xs text-neutral-500 font-medium transition-colors">Click to copy QR</p>
                    </div>
                )}
            </div>
            <button onClick={reset} className="text-neutral-400 hover:text-white underline transition">Create new share</button>
        </div>
    );

    return (
        <div className="relative">
            {!uploading && (
                <PresetBar
                    presets={availablePresets}
                    activeId={presetId}
                    onSelect={applyPreset}
                    onClear={clearPreset}
                    summary={presetSummary}
                    className="mb-3"
                />
            )}
            {!uploading && (
            <div
                className="isolate group relative flex flex-col items-center justify-center overflow-hidden rounded-2xl bg-neutral-900 p-8 md:p-10 min-h-[250px] md:min-h-[300px] outline-none focus-visible:outline-none [transform:translateZ(0)] [backface-visibility:hidden]"
                onDragOver={e => e.preventDefault()}
                onDrop={handleDrop}
            >
                {/* Rand: géén transition op border-color (geeft wit tussenframes) — paarse rand als aparte laag met opacity-tween */}
                <div className="pointer-events-none absolute inset-0 z-0 rounded-2xl bg-primary-400/[0.06] opacity-0 transition-opacity duration-300 ease-out group-hover:opacity-100" aria-hidden />
                <div className="pointer-events-none absolute inset-0 z-[1] rounded-2xl border-2 border-dashed border-neutral-800" aria-hidden />
                <div className="pointer-events-none absolute inset-0 z-[2] rounded-2xl border-2 border-dashed border-primary-400 opacity-0 transition-opacity duration-300 ease-out group-hover:opacity-100" aria-hidden />
                {/* 1. Invisible Click Overlay for File Upload - Acts as background click */}
                {!isReverseMode && (
                    <div
                        className="absolute inset-0 z-[3] cursor-pointer"
                        onClick={requestFilePick}
                    />
                )}

                {/* 2. Hidden Inputs */}
                <input ref={fileInputRef} type="file" multiple className="hidden" onChange={handleFileSelect} />
                {/* @ts-ignore: Directory attribute is standard but TS might complain without proper types */}
                <input ref={folderInputRef} type="file" multiple webkitdirectory="" directory="" className="hidden" onChange={handleFileSelect} />

                {/* 3. Content - Pointer events none on text/icon so clicks fall through to overlay */}
                <div className="relative z-10 pointer-events-none flex flex-col items-center p-6">
                    <div className="bg-black p-3 md:p-4 rounded-full mb-3 md:mb-4 transition-transform duration-300 group-hover:scale-[1.03]">
                        {isReverseMode
                            ? <FileQuestion className="w-8 h-8 md:w-10 md:h-10 text-primary-400" />
                            : <Upload className="w-8 h-8 md:w-10 md:h-10 text-primary-400" />}
                    </div>
                    <h2 className="text-xl font-bold tracking-tight text-white md:text-2xl mb-2">
                        {isReverseMode ? (activePreset?.kind === 'reverse' ? activePreset.label : 'File request') : 'Upload files or folders'}
                    </h2>
                    <p className="text-sm md:text-base text-neutral-400 text-center max-w-sm">
                        {isReverseMode
                            ? 'Create a link so others can send files to you.'
                            : 'Drag files & folders here, or click to browse files.'}
                    </p>
                </div>

                {/* 4. Buttons - High Z-Index to catch their own clicks */}
                <div className="relative z-20 flex gap-3 mt-0 pb-6 pointer-events-auto">
                    {isReverseMode ? (
                        <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setShowSettings(true); }}
                            className="text-xs bg-gradient-brand hover:brightness-90 text-white px-4 py-2 rounded-lg transition font-semibold cursor-pointer"
                        >
                            Set up link
                        </button>
                    ) : (
                        <>
                            <button type="button" onClick={(e) => { e.stopPropagation(); requestFilePick(); }} className="text-xs bg-neutral-800 hover:bg-neutral-700 text-white px-3 py-2 rounded-lg transition border border-neutral-700 cursor-pointer hover:border-primary-400">Select Files</button>
                            <button type="button" onClick={(e) => { e.stopPropagation(); onPickFolder(); }} className="text-xs bg-neutral-800 hover:bg-neutral-700 text-white px-3 py-2 rounded-lg transition border border-neutral-700 flex items-center gap-2 cursor-pointer hover:border-primary-400"><FolderIcon className="w-3 h-3" /> Select Folder</button>
                        </>
                    )}
                </div>
                {maxLimitLabel && !isReverseMode && (
                    <div className="mt-0 px-3 py-1 rounded-full bg-neutral-800 border border-neutral-700 text-xs text-neutral-400 font-medium group-hover:border-primary-400/30 group-hover:text-primary-200 mb-4 md:mb-0">
                        Max size: {maxLimitLabel}
                    </div>
                )}
            </div>
            )}

            {files.length > 0 && !isReverseMode && (
                <div className="mt-2 anim-slide bg-neutral-900 rounded-2xl border border-neutral-800 overflow-hidden shadow-xl">
                    <FileBrowser
                        items={files.filter(f => !f.cancelled || uploading)}
                        mode="staging"
                        currentPath={browserPath}
                        onNavigate={setBrowserPath}
                        onPreview={(item) => { if (item.file) preview(item.file, item.name); }}
                        onDelete={handleRemoveItem}
                        uploading={uploading}
                    />

                    {/* PROGRESS BAR */}
                    {uploading && (
                        <div className="px-4 py-3 bg-black border-t border-neutral-800">
                            <div className="flex justify-between text-xs text-neutral-400 mb-1">
                                <span>{finalizing ? (appCfg?.clamavEnabled ? 'Finalizing & Scanning...' : 'Assembling files...') : 'Uploading...'}</span>
                                <span>{uploadProgress}%</span>
                            </div>
                            <div className="w-full bg-neutral-800 rounded-full h-2 overflow-hidden">
                                <div className={`h-2 rounded-full transition-all duration-300 relative ${finalizing ? 'bg-primary w-full animate-pulse' : 'bg-gradient-to-r from-primary to-primary-300'}`} style={{ width: finalizing ? '100%' : `${uploadProgress}%` }}>
                                    {finalizing && <div className="absolute inset-0 animate-scan rounded-full" />}
                                </div>
                            </div>
                            {finalizing && (
                                <p className="text-[10px] text-neutral-500 mt-1.5 text-center">
                                    Server is assembling files{appCfg?.clamavEnabled ? ' and checking for viruses' : ''}. Please wait.
                                </p>
                            )}
                        </div>
                    )}

                    <div className="p-4 bg-neutral-900/90 border-t border-neutral-800 flex justify-end">
                        <button onClick={() => setShowSettings(true)} disabled={uploading} className="bg-gradient-brand hover:brightness-90 text-white px-8 py-3 rounded-xl font-bold shadow-lg shadow-primary-950/25 transition-all btn-press flex items-center gap-2 text-lg">
                            {uploading ? <Loader2 className="w-5 h-5 animate-spin" /> : <ArrowRight className="w-5 h-5" />}
                            {finalizing ? (appCfg?.clamavEnabled ? 'Scanning...' : 'Processing...') : uploading ? 'In progress...' : 'Share'}
                        </button>
                    </div>
                </div>
            )}

            <ShareSettingsModal
                open={showSettings}
                context="upload"
                isReverse={isReverseMode}
                options={options}
                onOptionsChange={setOpts}
                advanced={advanced}
                onAdvancedChange={setAdvanced}
                onToggleReverse={(on) => {
                    setAdvanced((a) => ({
                        ...a,
                        allow_recipient_uploads: on,
                        notify_recipient_upload: on ? true : a.notify_recipient_upload,
                    }));
                    if (on) {
                        const firstReverse = availablePresets.find((p) => p.kind === 'reverse');
                        if (firstReverse) setPresetId(presetSelectionKey(firstReverse));
                    } else if (activePreset?.kind === 'reverse') {
                        setPresetId(null);
                    }
                }}
                lockedFields={effectivePolicy.locked}
                requirePassword={!!effectivePolicy.values.requirePassword}
                allowNeverExpire={appCfg?.allowNeverExpire !== false && !appCfg?.demoMode}
                featureWebhooks={appCfg?.featureWebhooks !== false && !appCfg?.demoMode}
                featureReverseEmbed={appCfg?.featureReverseEmbed !== false}
                locale={locale}
                idLength={idLength}
                onIdLengthChange={setIdLength}
                onGenerateId={generateId}
                slugAvailability={slugAvailability}
                contacts={contacts}
                openCollab={openCollab}
                onToggleCollab={() => setOpenCollab((v) => !v)}
                openPrivacy={openPrivacy}
                onTogglePrivacy={() => setOpenPrivacy((v) => !v)}
                submitting={uploading}
                submitLabel={
                    finalizing
                        ? 'Processing...'
                        : uploading
                            ? 'In progress...'
                            : isReverseMode
                                ? 'Create link'
                                : 'Send'
                }
                onClose={() => setShowSettings(false)}
                onSubmit={requestSend}
            />

            <IosPickerNotice
                open={noticeOpen}
                intent={iosNoticeIntent}
                onConfirm={confirmNotice}
                onDismiss={dismissNotice}
            />
        </div>
    );
};

