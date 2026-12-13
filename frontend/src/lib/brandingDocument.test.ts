import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { applyBrandCssVariables, applyDocumentFavicon, contrastForeground, isValidHexColor } from './brandingDocument';

describe('applyDocumentFavicon', () => {
    beforeEach(() => {
        document.head.innerHTML = `
            <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
            <link rel="icon" type="image/png" sizes="96x96" href="/favicon-96x96.png" />
            <link rel="shortcut icon" href="/favicon.ico" type="image/x-icon" />
        `;
    });

    afterEach(() => {
        document.head.innerHTML = '';
    });

    it('replaces built-in icons with custom same-origin favicon', () => {
        applyDocumentFavicon('/api/uploads/system/favicon-123.png');

        expect(document.querySelector('link[href="/favicon.svg"]')).toBeNull();
        const custom = document.querySelectorAll('link[data-nexoshare-favicon]');
        expect(custom.length).toBe(2);
        expect(custom[0]?.getAttribute('href')).toContain('/api/uploads/system/favicon-123.png');
        expect(custom[0]?.getAttribute('type')).toBe('image/png');
    });

    it('restores defaults when url is cleared', () => {
        applyDocumentFavicon('/api/uploads/system/favicon-123.png');
        applyDocumentFavicon('');

        expect(document.querySelector('link[href="/favicon.svg"]')).not.toBeNull();
        expect(document.querySelectorAll('link[data-nexoshare-favicon]').length).toBe(0);
    });
});

describe('contrastForeground', () => {
    it('returns white on dark colors and black on light colors', () => {
        expect(contrastForeground('#000000')).toBe('#ffffff');
        expect(contrastForeground('#0f766e')).toBe('#ffffff');
        expect(contrastForeground('#0d9488')).toBe('#000000');
        expect(contrastForeground('#ffffff')).toBe('#000000');
        expect(contrastForeground('#fde047')).toBe('#000000');
        expect(contrastForeground('#fff')).toBe('#000000');
    });

    it('falls back to white for invalid input', () => {
        expect(contrastForeground('nope')).toBe('#ffffff');
    });
});

describe('isValidHexColor', () => {
    it('accepts #RGB and #RRGGBB only', () => {
        expect(isValidHexColor('#abc')).toBe(true);
        expect(isValidHexColor('#AABBCC')).toBe(true);
        expect(isValidHexColor('abc')).toBe(false);
        expect(isValidHexColor('#abcd')).toBe(false);
        expect(isValidHexColor('red; background:url(x)')).toBe(false);
        expect(isValidHexColor(null)).toBe(false);
    });
});

describe('applyBrandCssVariables', () => {
    afterEach(() => {
        document.documentElement.removeAttribute('style');
    });

    it('sets brand variables for a valid hex and clears them otherwise', () => {
        applyBrandCssVariables('#fde');
        const style = document.documentElement.style;
        expect(style.getPropertyValue('--brand-primary')).toBe('#ffddee');
        expect(style.getPropertyValue('--color-primary')).toBe('#ffddee');
        expect(style.getPropertyValue('--brand-primary-fg')).toBe('#000000');

        applyBrandCssVariables('not-a-color');
        expect(style.getPropertyValue('--brand-primary')).toBe('');
        expect(style.getPropertyValue('--color-primary')).toBe('');
    });
});