/**
 * Preview engine registry.
 * Production Word/Excel (.xlsx/.xlsm) = Silurus. SheetJS for .xls/.ods/.csv.
 * docx-preview is a documented, disabled fallback.
 */
export { wordSilurusEngine, SILURUS_DOCX_PRODUCTION_MODE, mountSilurusDocx } from './wordSilurus';
export {
    wordDocxPreviewEngine,
    DOCX_PREVIEW_FALLBACK_ENABLED,
    mountDocxPreviewFallback,
} from './wordDocxPreview';
export {
    excelSilurusEngine,
    mountSilurusXlsx,
    SHEETJS_ROW_LIMIT,
    EXCEL_HEAP_CAP_MB,
} from './excelSilurus';
export type { PreviewEngine, PreviewEngineControls, PreviewEngineKind } from '../types';
