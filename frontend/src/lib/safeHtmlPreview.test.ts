import { describe, expect, it } from 'vitest';
import { buildSandboxedHtmlDoc, sanitizeCssText } from './safeHtmlPreview';
import { getPreviewKind } from './previewFileType';

describe('safeHtmlPreview', () => {
    it('routes .html and .htm to html preview while keeping svg/xml/php restricted', () => {
        expect(getPreviewKind('index.html')).toBe('html');
        expect(getPreviewKind('page.HTM')).toBe('html');
        expect(getPreviewKind('vector.svg')).toBe('restricted');
        expect(getPreviewKind('feed.xml')).toBe('restricted');
        expect(getPreviewKind('shell.php')).toBe('restricted');
    });

    it('strips scripts, event handlers, iframes, forms, and javascript URLs', () => {
        const dirty = `
            <script>alert("xss")</script>
            <iframe src="https://evil.test"></iframe>
            <form action="https://evil.test"><input name="pw"/></form>
            <img src="x" onerror="alert(1)" />
            <a href="javascript:alert(2)" onclick="alert(3)">Click</a>
            <h1>Hello Nexo</h1>
        `;
        const doc = buildSandboxedHtmlDoc(dirty);
        expect(doc).toContain("default-src 'none'");
        expect(doc).toContain('Hello Nexo');
        expect(doc.toLowerCase()).not.toContain('<script');
        expect(doc.toLowerCase()).not.toContain('<iframe');
        expect(doc.toLowerCase()).not.toContain('<form');
        expect(doc.toLowerCase()).not.toContain('onerror');
        expect(doc.toLowerCase()).not.toContain('onclick');
        expect(doc.toLowerCase()).not.toContain('javascript:');
    });

    it('blocks external image & CSS network requests while allowing safe inline styles and data images', () => {
        const dirty = `
            <style>@import url("https://evil.test/a.css"); body { background: url("https://evil.test/track.png"); color: #222; }</style>
            <img src="https://evil.test/pixel.png" alt="tracker" />
            <img src="data:image/png;base64,iVBORw0KGgo=" alt="inline" />
        `;
        const doc = buildSandboxedHtmlDoc(dirty);
        expect(doc).not.toContain('https://evil.test');
        expect(doc).toContain('color: #222');
        expect(doc).toContain('data:image/png;base64,iVBORw0KGgo=');
    });

    it('sanitizeCssText strips @import and external url()', () => {
        const out = sanitizeCssText('@import "https://a.test/x.css"; .a { background: url(https://a.test/p.png); color: red; }');
        expect(out).not.toContain('@import');
        expect(out).not.toContain('https://a.test');
        expect(out).toContain('color: red');
    });

    it('prevents <style> tag breakout via @import / expression splicing', () => {
        const payload =
            '<style><@import x;/style><@import x;meta http-equiv="refresh" content="0;url=https://evil.test"></style>';
        const doc = buildSandboxedHtmlDoc(payload);
        expect(doc.toLowerCase()).not.toContain('<meta http-equiv="refresh"');
        expect(doc.toLowerCase()).not.toContain('</style><meta');
    });

    it('strips external link hrefs and non-hex CSS backslash escapes', () => {
        const payload =
            '<a href="https://evil.test/track">External</a><a href="#section">Local</a><style>body{background:u\\rl("data:image/svg+xml,PHN2Zz4=")}</style>';
        const doc = buildSandboxedHtmlDoc(payload);
        expect(doc).not.toContain('https://evil.test');
        expect(doc).toContain('href="#section"');
        expect(doc).not.toContain('data:image/svg+xml');
    });
});
