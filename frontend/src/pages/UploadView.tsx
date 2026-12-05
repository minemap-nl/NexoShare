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
    Sparkles, FileArchive, Contact, Lock as LockIcon, Dice5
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
import { PresetBar } from '../components/upload/PresetBar';
import { SlugHint } from '../components/upload/SlugHint';
import { useSlugAvailability } from '../hooks/useSlugAvailability';
import { normalizeSlugInput, normalizeSlugWhileTyping } from '../lib/slug';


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
    const [options, setOpts] = useState({
        name: '', password: '', recipients: '', message: '', customSlug: '',
        expirationVal: 1 as number | '', expirationUnit: 'Weeks',
        maxDownloads: undefined as number | undefined
    });
    /** Laag 3 capability + notification options (progressive disclosure). */
    const [advanced, setAdvanced] = useState({
        is_live: false,
        allow_recipient_uploads: false,
        view_mode: 'auto' as 'auto' | 'list' | 'gallery',
        strip_exif: false,
        webhook_url: '',
        notify_first_view: false,
        notify_first_download: false,
        notify_recipient_upload: false,
        notify_expiry: true,
    });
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

    useEffect(() => {
        const cfg = appCfg;
        if (!cfg || typeof cfg !== 'object' || Object.keys(cfg).length === 0) return;
        if (cfg.appLocale) setLocale(cfg.appLocale as string);
        if (cfg.shareIdLength) {
            const sl = parseInt(String(cfg.shareIdLength), 10);
            if (!Number.isNaN(sl)) {
                setIdLength(sl);
                generateId(sl);
            }
        }
        if (!uploadDefaultsFromConfigApplied.current) {
            uploadDefaultsFromConfigApplied.current = true;
            setOpts(prev => ({
                ...prev,
                expirationVal: (cfg.defaultExpirationVal as number) ?? 1,
                expirationUnit: (cfg.defaultExpirationUnit as string) || 'Weeks'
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
            if (saved.options) setOpts(saved.options);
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

    const generateReadableId = async () => {
        try {
            const res = await fetch(`${API_URL}/utils/generate-id?style=readable`, { credentials: 'include' });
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
        setUploading(true);
        setShowSettings(false);
        setUploadProgress(0);
        (window as any).__uploading = true;

        let currentShareId: string | null = null;
        /** Voorkomt dat finally sessionStorage opnieuw vult na clearUploadState (cancel / lege upload / success). */
        let storageHandled = false;

        const optsNow = optionsRef.current;
        const advNow = advancedRef.current;
        saveUploadState({ files: filesRef.current, options: optsNow, uploading: true, progress: 0 });

        try {
            // Bestanden opvragen: create a reverse/request share without owner files.
            if (presetIdRef.current === 'request' || advNow.allow_recipient_uploads) {
                const configRes = await fetch(`${API_URL}/config`, { credentials: 'include' });
                const config = await configRes.json();
                const maxSizeVal = Number(config?.maxSizeVal ?? 10) || 10;
                const maxSizeUnit = String(config?.maxSizeUnit ?? 'GB');
                const unitMul: Record<string, number> = {
                    KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4,
                };
                const maxSize = maxSizeVal * (unitMul[maxSizeUnit] || unitMul.GB);
                const reverseRes = await axios.post(`${API_URL}/reverse`, {
                    name: optsNow.name || 'Bestanden opvragen',
                    password: optsNow.password || undefined,
                    expirationVal: Number(optsNow.expirationVal) || 0,
                    expirationUnit: optsNow.expirationUnit,
                    customSlug: optsNow.customSlug || undefined,
                    maxSize,
                    notify: !!advNow.notify_recipient_upload,
                    thankYouMessage: optsNow.message || undefined,
                    sendEmailTo: optsNow.recipients?.split(',')[0]?.trim() || undefined,
                });
                clearUploadState();
                storageHandled = true;
                setResult({
                    shareUrl: reverseRes.data.url,
                    recipientsNotified: !!optsNow.recipients,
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
                is_live: advNow.is_live || presetIdRef.current === 'living',
                strip_exif: advNow.strip_exif,
                view_mode: advNow.view_mode,
                webhook_url: advNow.webhook_url.trim() || undefined,
                notify_first_view: advNow.notify_first_view,
                notify_first_download: advNow.notify_first_download,
                notify_recipient_upload: advNow.notify_recipient_upload,
                notify_expiry: advNow.notify_expiry,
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

    const applyPreset = (id: string) => {
        setPresetId(id);
        switch (id) {
            case 'quick':
                setOpts(prev => ({ ...prev, expirationVal: 1, expirationUnit: 'Days', password: '' }));
                setAdvanced(prev => ({
                    ...prev,
                    is_live: false,
                    allow_recipient_uploads: false,
                    strip_exif: false,
                    notify_first_view: false,
                    notify_first_download: false,
                    notify_recipient_upload: false,
                    notify_expiry: true,
                    webhook_url: '',
                    view_mode: 'auto',
                }));
                setOpenCollab(false);
                setOpenPrivacy(false);
                break;
            case 'business':
                setOpts(prev => ({ ...prev, expirationVal: 7, expirationUnit: 'Days' }));
                setAdvanced(prev => ({
                    ...prev,
                    is_live: false,
                    allow_recipient_uploads: false,
                    strip_exif: true,
                    notify_first_view: true,
                    notify_first_download: true,
                    notify_recipient_upload: false,
                    notify_expiry: true,
                    view_mode: 'auto',
                }));
                setOpenCollab(false);
                setOpenPrivacy(true);
                break;
            case 'living':
                setOpts(prev => ({ ...prev, expirationVal: 0, expirationUnit: 'Days' }));
                setAdvanced(prev => ({
                    ...prev,
                    is_live: true,
                    allow_recipient_uploads: false,
                    strip_exif: false,
                    notify_first_view: false,
                    notify_first_download: false,
                    notify_recipient_upload: false,
                    notify_expiry: true,
                    view_mode: 'auto',
                }));
                setOpenCollab(true);
                setOpenPrivacy(false);
                break;
            case 'request':
                setOpts(prev => ({ ...prev, expirationVal: 7, expirationUnit: 'Days' }));
                setAdvanced(prev => ({
                    ...prev,
                    is_live: false,
                    allow_recipient_uploads: true,
                    strip_exif: false,
                    notify_first_view: false,
                    notify_first_download: false,
                    notify_recipient_upload: true,
                    notify_expiry: true,
                    view_mode: 'list',
                }));
                setOpenCollab(true);
                setOpenPrivacy(true);
                break;
        }
    };

    const collabActiveCount = [
        advanced.is_live,
        advanced.allow_recipient_uploads,
        advanced.view_mode !== 'auto',
    ].filter(Boolean).length;
    const privacyActiveCount = [
        advanced.strip_exif,
        advanced.notify_first_view,
        advanced.notify_first_download,
        advanced.notify_recipient_upload,
        !!advanced.webhook_url.trim(),
    ].filter(Boolean).length;

    const presetSummary = (() => {
        const val = Number(options.expirationVal);
        const expiry = Number.isFinite(val) && val > 0
            ? `Verloopt over ${val} ${getUnitLabel(val, options.expirationUnit).toLowerCase()}`
            : 'Verloopt nooit';
        const bits = [
            expiry,
            options.password ? 'Wachtwoord' : 'Geen wachtwoord',
            advanced.strip_exif ? 'EXIF strippen' : null,
            advanced.is_live ? 'Levende map' : null,
            advanced.allow_recipient_uploads ? 'Bestanden opvragen' : null,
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
        setAdvanced({
            is_live: false,
            allow_recipient_uploads: false,
            view_mode: 'auto',
            strip_exif: false,
            webhook_url: '',
            notify_first_view: false,
            notify_first_download: false,
            notify_recipient_upload: false,
            notify_expiry: true,
        });
        setOpts({
            name: '', password: '', recipients: '', message: '', customSlug: '',
            expirationVal: 1, expirationUnit: 'Weeks', maxDownloads: undefined
        });
        generateId(idLength);
    }, [idLength]);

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
                    activeId={presetId}
                    onSelect={(id) => {
                        if (id === 'living' && appCfg?.featureLiveShares === false) {
                            notify('Live shares are disabled by the administrator', 'error');
                            return;
                        }
                        if (id === 'request' && appCfg?.featureReverseEmbed === false) {
                            notify('File requests are disabled by the administrator', 'error');
                            return;
                        }
                        applyPreset(id);
                    }}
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
                {presetId !== 'request' && (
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
                        {presetId === 'request'
                            ? <FileQuestion className="w-8 h-8 md:w-10 md:h-10 text-primary-400" />
                            : <Upload className="w-8 h-8 md:w-10 md:h-10 text-primary-400" />}
                    </div>
                    <h2 className="text-xl font-bold tracking-tight text-white md:text-2xl mb-2">
                        {presetId === 'request' ? 'Bestanden opvragen' : 'Upload files or folders'}
                    </h2>
                    <p className="text-sm md:text-base text-neutral-400 text-center max-w-sm">
                        {presetId === 'request'
                            ? 'Maak een link waarmee anderen bestanden naar jou kunnen sturen.'
                            : 'Drag files & folders here, or click to browse files.'}
                    </p>
                </div>

                {/* 4. Buttons - High Z-Index to catch their own clicks */}
                <div className="relative z-20 flex gap-3 mt-0 pb-6 pointer-events-auto">
                    {presetId === 'request' ? (
                        <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setShowSettings(true); }}
                            className="text-xs bg-gradient-brand hover:brightness-90 text-white px-4 py-2 rounded-lg transition font-semibold cursor-pointer"
                        >
                            Link klaarzetten
                        </button>
                    ) : (
                        <>
                            <button type="button" onClick={(e) => { e.stopPropagation(); requestFilePick(); }} className="text-xs bg-neutral-800 hover:bg-neutral-700 text-white px-3 py-2 rounded-lg transition border border-neutral-700 cursor-pointer hover:border-primary-400">Select Files</button>
                            <button type="button" onClick={(e) => { e.stopPropagation(); onPickFolder(); }} className="text-xs bg-neutral-800 hover:bg-neutral-700 text-white px-3 py-2 rounded-lg transition border border-neutral-700 flex items-center gap-2 cursor-pointer hover:border-primary-400"><FolderIcon className="w-3 h-3" /> Select Folder</button>
                        </>
                    )}
                </div>
                {maxLimitLabel && presetId !== 'request' && (
                    <div className="mt-0 px-3 py-1 rounded-full bg-neutral-800 border border-neutral-700 text-xs text-neutral-400 font-medium group-hover:border-primary-400/30 group-hover:text-primary-200 mb-4 md:mb-0">
                        Max size: {maxLimitLabel}
                    </div>
                )}
            </div>
            )}

            {files.length > 0 && presetId !== 'request' && (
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

            <AnimatePresence>
                {showSettings && (
                    <ModalPortal>
                        <motion.div
                            key="settings-modal"
                            initial={{ opacity: 0, backdropFilter: "blur(0px)" }}
                            animate={{ opacity: 1, backdropFilter: "blur(4px)" }}
                            exit={{ opacity: 0, backdropFilter: "blur(0px)" }}
                            className="fixed inset-0 bg-black/80 z-[9999] flex items-center justify-center p-4"
                            onClick={() => setShowSettings(false)}
                        >
                            <motion.div
                                initial={{ scale: 0.95, opacity: 0 }}
                                animate={{ scale: 1, opacity: 1 }}
                                exit={{ scale: 0.95, opacity: 0 }}
                                className="bg-neutral-900 w-full max-w-2xl rounded-2xl border border-neutral-700 shadow-2xl p-4 md:p-8 space-y-2 md:space-y-2 max-h-[90vh] overflow-y-auto"
                                onClick={(e: React.MouseEvent) => e.stopPropagation()}
                            >
                                <h3 className="heading-section flex gap-2 items-center"><Settings className="text-primary-400" /> Share Settings</h3>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                    <div>
                                        <label className="label-form-compact">Name</label>
                                        <input className="input-field" value={options.name} onChange={e => setOpts({ ...options, name: e.target.value })} placeholder={presetId === 'request' ? 'e.g. Files for the project' : 'Optional'} />
                                    </div>

                                    {/* ID GENERATOR UI */}
                                    <div>
                                        <label className="text-xs font-bold text-neutral-500 uppercase mb-1 flex justify-between">
                                            <span>Unique Link ID</span>
                                            <span className="text-primary-300">{options.customSlug.length} characters</span>
                                        </label>
                                        <div className="flex gap-2 mb-2">
                                            <input
                                                className={`input-field font-mono text-center tracking-wider ${slugAvailability.state === 'unavailable' ? 'border-red-500/60' : slugAvailability.state === 'available' ? 'border-emerald-500/50' : ''}`}
                                                value={options.customSlug}
                                                maxLength={64}
                                                spellCheck={false}
                                                autoCapitalize="off"
                                                onChange={e => setOpts({ ...options, customSlug: normalizeSlugWhileTyping(e.target.value) })}
                                                onBlur={e => setOpts(prev => ({ ...prev, customSlug: normalizeSlugInput(e.target.value) }))}
                                            />
                                            <button type="button" onClick={() => generateReadableId()} className="bg-neutral-800 hover:bg-neutral-700 p-3 rounded-lg text-white transition" title="Generate readable link" aria-label="Generate readable link">
                                                <Dice5 className="w-5 h-5" />
                                            </button>
                                        </div>
                                        <SlugHint availability={slugAvailability} />
                                        <input
                                            type="range"
                                            min="8"
                                            max="32"
                                            value={idLength}
                                            onChange={(e) => {
                                                const len = parseInt(e.target.value);
                                                setIdLength(len);
                                                generateId(len);
                                            }}
                                            className="w-full accent-primary h-2 bg-neutral-800 rounded-lg appearance-none cursor-pointer"
                                            aria-label="Random ID length"
                                        />
                                        <p className="mt-1 text-xs text-neutral-500">Slider: random ID of {idLength} characters. Dice: readable link.</p>
                                    </div>
                                </div>

                                <div><label className="label-form-compact">Message</label><textarea className="input-field" rows={2} value={options.message} onChange={e => setOpts({ ...options, message: e.target.value })} /></div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                    <div><label className="label-form-compact">Password</label><input className="input-field" type="password" placeholder="Optional" value={options.password} onChange={e => setOpts({ ...options, password: e.target.value })} /></div>
                                    <div>
                                        <label className="label-form-compact">Expires after</label>
                                        <div className="flex gap-2">
                                            <input
                                                type="number" min="0"
                                                className="input-field w-20 text-center"
                                                value={options.expirationVal === '' ? '' : options.expirationVal}
                                                onChange={e => {
                                                    const val = e.target.value;
                                                    setOpts({ ...options, expirationVal: val === '' ? '' : parseInt(val) })
                                                }}
                                                onBlur={() => {
                                                    if (options.expirationVal === '') setOpts({ ...options, expirationVal: 0 });
                                                }}
                                            />
                                            <div className="relative flex-1">
                                                <select
                                                    className="input-field appearance-none pr-10"
                                                    value={options.expirationUnit}
                                                    onChange={e => setOpts({ ...options, expirationUnit: e.target.value })}
                                                >
                                                    {UNITS.map(u => (
                                                        <option key={u} value={u}>
                                                            {getUnitLabel(Number(options.expirationVal), u)}
                                                        </option>
                                                    ))}
                                                </select>
                                                <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-500 pointer-events-none" />
                                            </div>
                                        </div>
                                        <div className="text-[10px] text-neutral-500 mt-1.5 flex items-center gap-1.5">
                                            <Info className="w-3 h-3" />
                                            {Number(options.expirationVal) > 0
                                                ? <span>Expires on: <span className="text-primary-300">{getFutureDate(Number(options.expirationVal), options.expirationUnit, locale)}</span></span>
                                                : <span>Link <span className="text-green-500">always remains valid</span></span>
                                            }
                                        </div>
                                    </div>

                                    <div>
                                        <label className="label-form-compact">Max Downloads (Optional)</label>
                                        <input
                                            type="number"
                                            min="0"
                                            placeholder="Unlimited"
                                            className="input-field"
                                            value={options.maxDownloads || ''}
                                            onChange={e => setOpts({ ...options, maxDownloads: e.target.value ? parseInt(e.target.value) : undefined })}
                                        />
                                        <p className="text-[10px] text-neutral-500 mt-1">Leave empty for unlimited</p>
                                    </div>
                                </div>

                                <div>
                                    <label className="label-form-compact flex items-center gap-2">
                                        Recipients
                                        <Tooltip content="Use commas to separate multiple email addresses.">
                                            <HelpCircle className="w-3.5 h-3.5 text-neutral-500 cursor-help" />
                                        </Tooltip>
                                    </label>
                                    <input className="input-field" placeholder="dan@example.com..." value={options.recipients} onChange={e => setOpts({ ...options, recipients: e.target.value })} list="contacts" />
                                    <datalist id="contacts">{contacts.map(c => <option key={c.id} value={c.email} />)}</datalist>
                                </div>

                                {/* Laag 3: progressive disclosure — collapsed unless a preset opens them */}
                                <div className="space-y-2 pt-2 border-t border-neutral-800">
                                    <button
                                        type="button"
                                        onClick={() => setOpenCollab(v => !v)}
                                        className="w-full flex items-center justify-between text-left py-2 text-sm font-medium text-neutral-300 hover:text-white transition"
                                    >
                                        <span className="flex items-center gap-2">
                                            Samenwerken & weergave
                                            {collabActiveCount > 0 && (
                                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-primary-950/50 text-primary-300 border border-primary-900">
                                                    {collabActiveCount} actief
                                                </span>
                                            )}
                                        </span>
                                        <ChevronDown className={`w-4 h-4 transition-transform ${openCollab ? 'rotate-180' : ''}`} />
                                    </button>
                                    {openCollab && (
                                        <div className="space-y-3 pb-2 pl-0.5">
                                            <Checkbox
                                                checked={advanced.is_live}
                                                disabled={advanced.allow_recipient_uploads}
                                                onChange={e => setAdvanced(a => ({
                                                    ...a,
                                                    is_live: e.target.checked,
                                                    allow_recipient_uploads: e.target.checked ? false : a.allow_recipient_uploads,
                                                }))}
                                                label="Levende map (later bijwerken op dezelfde link)"
                                            />
                                            <Checkbox
                                                checked={advanced.allow_recipient_uploads}
                                                disabled={advanced.is_live}
                                                onChange={e => {
                                                    const on = e.target.checked;
                                                    setAdvanced(a => ({
                                                        ...a,
                                                        allow_recipient_uploads: on,
                                                        is_live: on ? false : a.is_live,
                                                        notify_recipient_upload: on ? true : a.notify_recipient_upload,
                                                    }));
                                                    if (on) setPresetId('request');
                                                }}
                                                label="Ontvangers mogen uploaden (bestanden opvragen)"
                                            />
                                            <div>
                                                <label className="label-form-compact">Weergavemodus</label>
                                                <select
                                                    className="input-field"
                                                    value={advanced.view_mode}
                                                    onChange={e => setAdvanced(a => ({
                                                        ...a,
                                                        view_mode: e.target.value as 'auto' | 'list' | 'gallery',
                                                    }))}
                                                >
                                                    <option value="auto">Automatisch</option>
                                                    <option value="list">Lijst</option>
                                                    <option value="gallery">Fotogalerij</option>
                                                </select>
                                            </div>
                                        </div>
                                    )}

                                    <button
                                        type="button"
                                        onClick={() => setOpenPrivacy(v => !v)}
                                        className="w-full flex items-center justify-between text-left py-2 text-sm font-medium text-neutral-300 hover:text-white transition"
                                    >
                                        <span className="flex items-center gap-2">
                                            Privacy & meldingen
                                            {privacyActiveCount > 0 && (
                                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-primary-950/50 text-primary-300 border border-primary-900">
                                                    {privacyActiveCount} actief
                                                </span>
                                            )}
                                        </span>
                                        <ChevronDown className={`w-4 h-4 transition-transform ${openPrivacy ? 'rotate-180' : ''}`} />
                                    </button>
                                    {openPrivacy && (
                                        <div className="space-y-3 pb-2 pl-0.5">
                                            <Checkbox
                                                checked={advanced.strip_exif}
                                                onChange={e => setAdvanced(a => ({ ...a, strip_exif: e.target.checked }))}
                                                label="Strip EXIF & locatiegegevens"
                                            />
                                            <Checkbox
                                                checked={advanced.notify_first_view}
                                                onChange={e => setAdvanced(a => ({ ...a, notify_first_view: e.target.checked }))}
                                                label="Seintje bij eerste weergave"
                                            />
                                            <Checkbox
                                                checked={advanced.notify_first_download}
                                                onChange={e => setAdvanced(a => ({ ...a, notify_first_download: e.target.checked }))}
                                                label="Seintje bij eerste download"
                                            />
                                            <Checkbox
                                                checked={advanced.notify_recipient_upload}
                                                onChange={e => setAdvanced(a => ({ ...a, notify_recipient_upload: e.target.checked }))}
                                                label="Seintje bij ontvanger-upload"
                                            />
                                            <Checkbox
                                                checked={advanced.notify_expiry}
                                                onChange={e => setAdvanced(a => ({ ...a, notify_expiry: e.target.checked }))}
                                                label="Herinnering 24 uur voor verlopen"
                                            />
                                            {appCfg?.featureWebhooks !== false && (
                                                <div>
                                                    <label className="label-form-compact">Webhook URL (optioneel)</label>
                                                    <input
                                                        className="input-field font-mono text-sm"
                                                        type="url"
                                                        placeholder="https://hooks.example.com/…"
                                                        value={advanced.webhook_url}
                                                        onChange={e => setAdvanced(a => ({ ...a, webhook_url: e.target.value }))}
                                                    />
                                                    <p className="text-[10px] text-neutral-500 mt-1">Alleen publieke https-hosts; private IPs vereisen WEBHOOK_ALLOWLIST.</p>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>

                                <div className="flex justify-end gap-3 pt-4 border-t border-neutral-800">
                                    <button type="button" onClick={() => setShowSettings(false)} className="text-neutral-400 hover:text-white px-4 py-2 transition">Cancel</button>
                                    <button type="button" onClick={requestSend} disabled={uploading} className="bg-gradient-brand hover:brightness-90 px-8 py-3 rounded-lg text-white font-bold transition btn-press shadow-lg shadow-primary-950/25">{finalizing ? 'Processing...' : uploading ? 'In progress...' : (presetId === 'request' ? 'Link maken' : 'Send')}</button>
                                </div>
                            </motion.div>
                        </motion.div>
                    </ModalPortal>
                )}
            </AnimatePresence>

            <IosPickerNotice
                open={noticeOpen}
                intent={iosNoticeIntent}
                onConfirm={confirmNotice}
                onDismiss={dismissNotice}
            />
        </div>
    );
};

