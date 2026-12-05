import { z } from 'zod';

export const ShareViewModeSchema = z.enum(['auto', 'list', 'gallery']);
export type ShareViewMode = z.infer<typeof ShareViewModeSchema>;

export const ZipStatusSchema = z.enum(['none', 'building', 'ready', 'stale']);
export type ZipStatus = z.infer<typeof ZipStatusSchema>;

export const ScanStatusSchema = z.enum(['pending', 'scanning', 'clean', 'infected', 'failed']);
export type ScanStatus = z.infer<typeof ScanStatusSchema>;

export const ShareCapabilitiesSchema = z.object({
    is_live: z.boolean(),
    allow_recipient_uploads: z.boolean(),
    view_mode: ShareViewModeSchema,
    strip_exif: z.boolean(),
});
export type ShareCapabilities = z.infer<typeof ShareCapabilitiesSchema>;

export const FolderNameSchema = z
    .string()
    .trim()
    .min(1)
    .max(255)
    .refine((v) => !/[\\/]/.test(v) && v !== '.' && v !== '..', 'Invalid folder name');

export const FolderCreateSchema = z.object({
    name: FolderNameSchema,
    parent_folder_id: z.uuid().nullable().optional(),
});
export type FolderCreate = z.infer<typeof FolderCreateSchema>;

export const FolderRenameSchema = z.object({
    name: FolderNameSchema,
});
export type FolderRename = z.infer<typeof FolderRenameSchema>;

export const UploadStatusResponseSchema = z.object({
    status: ScanStatusSchema,
});
export type UploadStatusResponse = z.infer<typeof UploadStatusResponseSchema>;
