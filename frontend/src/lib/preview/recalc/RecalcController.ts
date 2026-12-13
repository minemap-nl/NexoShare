import { RECALC_CAPS } from './caps';
import {
    bytesAfterSessionEdit,
    openRecalcFromBytes,
    type RecalcOpenResult,
} from './openRecalc';
import { expandSqref } from './ingestXlsx';
import { buildEditableRefs } from './editableInputs';
import {
    captureViewerState,
    restoreViewerState,
    type SilurusViewerLike,
    type XlsxViewState,
} from './viewerState';

export type RecalcBanner =
    | { kind: 'edit' }
    | { kind: 'readonly'; message: string }
    | null;

export type RecalcControllerCallbacks = {
    remount: (bytes: ArrayBuffer, restore: XlsxViewState | null) => Promise<SilurusViewerLike | null>;
    onBanner: (banner: RecalcBanner) => void;
    onBusy?: (busy: boolean) => void;
    getViewer: () => SilurusViewerLike | null;
    /** Preferred A1 after remount (UI may have moved selection during commit). */
    getPreferredSelection?: () => string | null;
};

/**
 * Owns edit-session lifecycle: debounce edits → patch OOXML → remount with view restore.
 */
export class RecalcController {
    private opened: RecalcOpenResult | null = null;
    private debounceTimer: ReturnType<typeof setTimeout> | null = null;
    private pending: { sheet: string; ref: string; value: unknown } | null = null;
    private destroyed = false;
    private remountMs = 0;
    private editableBySheet = new Map<string, Set<string>>();
    /** Serializes remounts so blur+Enter / rapid commits cannot stack viewers. */
    private flushChain: Promise<void> | null = null;
    private readonly cb: RecalcControllerCallbacks;

    constructor(cb: RecalcControllerCallbacks) {
        this.cb = cb;
    }

    get mode() {
        return this.opened?.mode ?? 'readonly';
    }

    get metrics() {
        return this.opened?.metrics;
    }

    get lastRemountMs(): number {
        return this.remountMs;
    }

    /** Input cell refs that may be edited (no formula). */
    sheetNames(): string[] {
        return this.opened?.ingest.sheets.map((s) => s.name) ?? [];
    }

    isEditable(sheet: string, ref: string): boolean {
        if (this.opened?.mode !== 'edit') return false;
        if (this.isFormula(sheet, ref)) return false;
        const set = this.editableBySheet.get(sheet);
        return Boolean(set?.has(ref.toUpperCase()));
    }

    isDropdown(sheet: string, ref: string): boolean {
        const list = this.validationList(sheet, ref);
        return Boolean(list && list.length > 0);
    }

    isFormula(sheet: string, ref: string): boolean {
        return Boolean(this.cell(sheet, ref)?.formula);
    }

    cellValue(sheet: string, ref: string): unknown {
        if (this.opened?.session) {
            try {
                const live = this.opened.session.getCell(sheet, ref);
                if (live && 'value' in live) return live.value;
            } catch {
                /* fall through */
            }
        }
        const cell = this.cell(sheet, ref);
        return cell?.value ?? null;
    }

    cellFormula(sheet: string, ref: string): string | undefined {
        return this.cell(sheet, ref)?.formula;
    }

    private cell(sheet: string, ref: string) {
        const sh = this.opened?.ingest.sheets.find((s) => s.name === sheet);
        return sh?.cells[ref] ?? sh?.cells[ref.toUpperCase()];
    }

    /** List options for data-validation dropdowns (literal or range formula1). */
    validationList(sheet: string, ref: string): string[] | null {
        const sh = this.opened?.ingest.sheets.find((s) => s.name === sheet);
        if (!sh) return null;
        const want = ref.toUpperCase();
        for (const v of sh.validations) {
            if (v.type && v.type !== 'list') continue;
            const refs = expandSqref(v.sqref).map((r) => r.toUpperCase());
            if (!refs.includes(want)) continue;
            if (!v.formula1) return [];
            const raw = v.formula1.replace(/^"|"$/g, '').trim();
            if (raw.includes(',') && !raw.includes('$') && !/^[A-Za-z]+\d/.test(raw)) {
                return raw.split(',').map((s) => s.trim()).filter(Boolean);
            }
            // Range like $AO$2:$AO$3
            const rangeRefs = expandSqref(raw.replace(/\$/g, ''));
            const opts: string[] = [];
            for (const r of rangeRefs) {
                const c = sh.cells[r] ?? sh.cells[r.toUpperCase()];
                if (c?.value == null) continue;
                opts.push(String(c.value));
            }
            return opts;
        }
        return null;
    }

    /** Commit immediately (for Enter / e2e); still goes through remount path. */
    async commitEdit(sheet: string, ref: string, value: unknown): Promise<void> {
        if (!this.isEditable(sheet, ref)) return;
        this.pending = { sheet, ref, value };
        if (this.debounceTimer) clearTimeout(this.debounceTimer);
        this.debounceTimer = null;
        await this.flush();
    }

    async init(bytes: ArrayBuffer): Promise<RecalcOpenResult> {
        const opened = await openRecalcFromBytes(bytes);
        if (this.destroyed) return opened;
        this.opened = opened;
        this.editableBySheet =
            opened.mode === 'edit' ? buildEditableRefs(opened.ingest) : new Map();
        if (opened.mode === 'edit') {
            this.cb.onBanner({ kind: 'edit' });
        } else if (opened.message) {
            this.cb.onBanner({ kind: 'readonly', message: opened.message });
        } else {
            this.cb.onBanner(null);
        }
        return opened;
    }

    queueEdit(sheet: string, ref: string, value: unknown): void {
        if (!this.isEditable(sheet, ref)) return;
        this.pending = { sheet, ref, value };
        if (this.debounceTimer) clearTimeout(this.debounceTimer);
        this.debounceTimer = setTimeout(() => {
            void this.flush();
        }, RECALC_CAPS.remountDebounceMs);
    }

    async flush(): Promise<void> {
        if (this.destroyed) return;
        if (this.flushChain) {
            await this.flushChain;
            if (this.pending && !this.destroyed) await this.flush();
            return;
        }
        if (!this.pending || !this.opened) return;

        const run = (async () => {
            while (this.pending && this.opened && !this.destroyed) {
                const edit = this.pending;
                this.pending = null;
                this.cb.onBusy?.(true);
                try {
                    const viewer = this.cb.getViewer();
                    const state = viewer ? captureViewerState(viewer) : null;
                    const result = await bytesAfterSessionEdit(
                        this.opened,
                        edit.sheet,
                        edit.ref,
                        edit.value
                    );
                    if (this.destroyed) return;
                    if ('error' in result) {
                        this.opened = { ...this.opened, mode: 'readonly', session: null };
                        this.pending = null;
                        this.cb.onBanner({
                            kind: 'readonly',
                            message: result.error,
                        });
                        return;
                    }
                    this.remountMs = result.remountMs;
                    const nextViewer = await this.cb.remount(result.bytes, state);
                    // Prefer UI selection if the user clicked another cell during commit.
                    const preferred = this.cb.getPreferredSelection?.() ?? edit.ref;
                    try {
                        nextViewer?.setSelection(preferred || edit.ref);
                    } catch {
                        /* ignore */
                    }
                } finally {
                    this.cb.onBusy?.(false);
                }
            }
        })();

        this.flushChain = run;
        try {
            await run;
        } finally {
            this.flushChain = null;
        }
    }

    destroy(): void {
        this.destroyed = true;
        if (this.debounceTimer) clearTimeout(this.debounceTimer);
        this.pending = null;
        this.opened = null;
    }
}

export { restoreViewerState, captureViewerState };
export type { XlsxViewState, SilurusViewerLike };
