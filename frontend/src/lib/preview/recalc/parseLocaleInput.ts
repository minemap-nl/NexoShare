export type ParseInputResult =
    | { ok: true; value: number | string | boolean | null }
    | { ok: false; hint: string };

/**
 * Parse user cell entry using workbook-like (NL) conventions:
 * 0,8 → 0.8; 1.234,50 → 1234.5; 12% → 0.12; (1,5) → -1.5
 */
/** Strip common currency / unit chrome so "€ 0,18" / "$1.5" parse as numbers. */
function stripCurrencyChrome(raw: string): string {
    return raw
        .trim()
        .replace(/^(EUR|USD|GBP|CHF)\s+/i, '')
        .replace(/[€$£¥₩₿]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * NL-ish date → Excel serial (days since 1899-12-30), or null.
 * Accepts d-m-y / d/m/y / d.m.y with 2- or 4-digit year.
 */
function parseDateToExcelSerial(raw: string): number | null {
    const m = raw.trim().match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
    if (!m) return null;
    const day = Number(m[1]);
    const month = Number(m[2]);
    let year = Number(m[3]);
    if (year < 100) year += 2000;
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const dt = new Date(Date.UTC(year, month - 1, day));
    if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
        return null;
    }
    const epoch = Date.UTC(1899, 11, 30);
    return Math.round((dt.getTime() - epoch) / 86_400_000);
}

/** Clock time → Excel fraction of day (e.g. 14:30 → 0.604166…). */
function parseTimeToExcelFraction(raw: string): number | null {
    const m = raw.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    const sec = m[3] != null ? Number(m[3]) : 0;
    if (h > 23 || min > 59 || sec > 59) return null;
    return (h * 3600 + min * 60 + sec) / 86_400;
}

export function parseLocaleInput(raw: string): ParseInputResult {
    const t = stripCurrencyChrome(raw);
    if (t === '') return { ok: true, value: null };
    if (/^(true|waar)$/i.test(t)) return { ok: true, value: true };
    if (/^(false|onwaar)$/i.test(t)) return { ok: true, value: false };

    const asDate = parseDateToExcelSerial(t);
    if (asDate != null) return { ok: true, value: asDate };
    const asTime = parseTimeToExcelFraction(t);
    if (asTime != null) return { ok: true, value: asTime };

    let s = t.replace(/\s/g, '');
    let negative = false;
    if (/^\(.*\)$/.test(s)) {
        negative = true;
        s = s.slice(1, -1);
    }
    if (s.startsWith('+')) s = s.slice(1);
    if (s.startsWith('-')) {
        negative = !negative;
        s = s.slice(1);
    }

    let percent = false;
    if (s.endsWith('%')) {
        percent = true;
        s = s.slice(0, -1);
    }

    // Pure text (no digits): not a number entry (dropdowns bypass this parser)
    if (!/\d/.test(s)) {
        return { ok: false, hint: 'Ongeldige invoer' };
    }

    // Reject mixed junk like 12a34
    if (/[^0-9.,]/.test(s)) {
        return { ok: false, hint: 'Ongeldige invoer' };
    }

    const lastComma = s.lastIndexOf(',');
    const lastDot = s.lastIndexOf('.');
    let normalized: string;
    if (lastComma >= 0 && lastDot >= 0) {
        // Both: the rightmost is decimal separator
        if (lastComma > lastDot) {
            // 1.234,56
            normalized = s.replace(/\./g, '').replace(',', '.');
        } else {
            // 1,234.56
            normalized = s.replace(/,/g, '');
        }
    } else if (lastComma >= 0) {
        // Only comma → decimal (NL)
        const parts = s.split(',');
        if (parts.length > 2) return { ok: false, hint: 'Ongeldig getal' };
        normalized = parts.length === 2 ? `${parts[0].replace(/\./g, '')}.${parts[1]}` : parts[0];
    } else if (lastDot >= 0) {
        const parts = s.split('.');
        // Multiple dots → thousands (1.234.567). A single dot is always decimal
        // so "0.123" / "1.500" are not silently scaled (US paste / keyboards).
        if (parts.length > 2) {
            normalized = parts.join('');
        } else {
            normalized = s;
        }
    } else {
        normalized = s;
    }

    const n = Number(normalized);
    if (!Number.isFinite(n)) return { ok: false, hint: 'Ongeldig getal' };
    let value = negative ? -n : n;
    if (percent) value = value / 100;
    return { ok: true, value };
}
