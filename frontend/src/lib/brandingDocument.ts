import { isAllowedBrandingUrl } from './security';

const MANAGED_ATTR = 'data-nexoshare-favicon';

const DEFAULT_FAVICON_LINKS: Array<{ rel: string; href: string; type?: string; sizes?: string }> = [
    { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
    { rel: 'icon', href: '/favicon-96x96.png', type: 'image/png', sizes: '96x96' },
    { rel: 'shortcut icon', href: '/favicon.ico', type: 'image/x-icon' },
];

function faviconMime(href: string): string {
    const path = href.split('?')[0].toLowerCase();
    if (path.endsWith('.svg')) return 'image/svg+xml';
    if (path.endsWith('.ico')) return 'image/x-icon';
    if (path.endsWith('.gif')) return 'image/gif';
    return 'image/png';
}

function removeManagedFaviconLinks(): void {
    document.querySelectorAll(`link[${MANAGED_ATTR}]`).forEach((el) => el.remove());
}

function removeBuiltInFaviconLinks(): void {
    document
        .querySelectorAll("link[rel='icon'], link[rel='shortcut icon']")
        .forEach((el) => {
            if (!el.hasAttribute(MANAGED_ATTR)) el.remove();
        });
}

function restoreDefaultFaviconLinks(): void {
    for (const spec of DEFAULT_FAVICON_LINKS) {
        const exists = document.querySelector(`link[rel="${spec.rel}"][href="${spec.href}"]`);
        if (exists) continue;
        const link = document.createElement('link');
        link.rel = spec.rel;
        link.href = spec.href;
        if (spec.type) link.type = spec.type;
        if (spec.sizes) link.sizes = spec.sizes;
        document.head.appendChild(link);
    }
}

function appendManagedIcon(rel: string, href: string): void {
    const link = document.createElement('link');
    link.rel = rel;
    link.href = href;
    link.type = faviconMime(href);
    link.setAttribute(MANAGED_ATTR, '1');
    document.head.appendChild(link);
}

/**
 * Apply branding favicon from config. Replaces all built-in index.html icon links when custom URL is set.
 */
export function applyDocumentFavicon(url?: string | null): void {
    if (typeof document === 'undefined') return;

    removeManagedFaviconLinks();

    if (!url || !isAllowedBrandingUrl(url)) {
        restoreDefaultFaviconLinks();
        return;
    }

    removeBuiltInFaviconLinks();

    const href = url.includes('?') ? url : `${url}?v=${encodeURIComponent(url)}`;
    appendManagedIcon('icon', href);
    appendManagedIcon('shortcut icon', href);
}

const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/** Accepts `#RGB` / `#RRGGBB`. */
export function isValidHexColor(hex: unknown): hex is string {
    return typeof hex === 'string' && HEX_RE.test(hex.trim());
}

/** Expand to lower-case `#rrggbb`. Caller must validate first. */
function expandHex(hex: string): string {
    const h = hex.trim().slice(1).toLowerCase();
    return `#${h.length === 3 ? h.split('').map((c) => c + c).join('') : h}`;
}

function relativeLuminance(hex: string): number {
    const full = expandHex(hex).slice(1);
    const [r, g, b] = [0, 2, 4].map((i) => {
        const c = parseInt(full.slice(i, i + 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Pick black or white text for the best WCAG contrast against `hex`.
 * Invalid input falls back to white (the default dark brand look).
 */
export function contrastForeground(hex: string): '#000000' | '#ffffff' {
    if (!isValidHexColor(hex)) return '#ffffff';
    const L = relativeLuminance(hex);
    const contrastWithWhite = 1.05 / (L + 0.05);
    const contrastWithBlack = (L + 0.05) / 0.05;
    return contrastWithBlack > contrastWithWhite ? '#000000' : '#ffffff';
}

/** Mix hex with black (amount < 0) or white (amount > 0); amount in -1..1. Returns #rrggbb. */
export function shadeHex(hex: string, amount: number): string {
    if (!isValidHexColor(hex)) return hex;
    const full = expandHex(hex).slice(1);
    const target = amount < 0 ? 0 : 255;
    const t = Math.min(1, Math.abs(amount));
    const out = [0, 2, 4].map((i) => {
        const c = parseInt(full.slice(i, i + 2), 16);
        return Math.round(c + (target - c) * t).toString(16).padStart(2, '0');
    });
    return '#' + out.join('');
}

const BRAND_VARS = [
    '--brand-primary',
    '--brand-primary-fg',
    '--brand-gradient-start',
    '--brand-gradient-mid',
    '--brand-gradient-end',
    '--color-primary',
] as const;

/**
 * Apply the accent colour as CSS variables on <html>. Invalid / empty value clears the overrides
 * so the defaults from index.css apply again.
 */
export function applyBrandCssVariables(primary?: string | null): void {
    if (typeof document === 'undefined') return;
    const style = document.documentElement.style;

    if (!isValidHexColor(primary)) {
        BRAND_VARS.forEach((v) => style.removeProperty(v));
        return;
    }

    const hex = expandHex(primary);
    style.setProperty('--brand-primary', hex);
    style.setProperty('--brand-primary-fg', contrastForeground(hex));
    style.setProperty('--brand-gradient-start', shadeHex(hex, -0.25));
    style.setProperty('--brand-gradient-mid', shadeHex(hex, 0.08));
    style.setProperty('--brand-gradient-end', shadeHex(hex, -0.15));
    style.setProperty('--color-primary', hex);
}
