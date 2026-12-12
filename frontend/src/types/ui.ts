export type ToastType = 'success' | 'error' | 'info';

export interface Toast {
    id: number;
    message: string;
    type: ToastType;
}

export interface PreviewItem {
    file: File | Blob | string;
    name: string;
    type?: string;
    subtitle?: string;
    /** Byte size from listing — refuse oversized preview fetches before download. */
    sizeBytes?: number;
}

export interface PreviewOptions {
    items?: PreviewItem[];
    index?: number;
    subtitle?: string;
    sizeBytes?: number;
}

export interface UIContextType {
    notify: (msg: string, type?: ToastType) => void;
    confirm: (msg: string, onConfirm: () => void) => void;
    preview: (file: File | Blob | string, name: string, type?: string, options?: PreviewOptions) => void;
    isConfirming: boolean;
    isPreviewing: boolean;
}
