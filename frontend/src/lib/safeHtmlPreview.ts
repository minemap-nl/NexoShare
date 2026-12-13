import DOMPurify from 'dompurify';

const SANDBOX_CSP =
    "default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;";

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpe?g|gif|webp|bmp|avif);base64,[a-z0-9+/=\s]+$/i;

/**
 * Strips CSS constructs that could trigger outbound network requests (tracking pixels, external fonts, @import)
 * or legacy IE expressions while keeping harmless visual styles intact.
 * Always replaces blocked constructs with a non-empty comment and neutralizes `<` so post-sanitization text
 * can never splice a `</style>` closing tag when serialized inside `<style>…</style>`.
 */
export function sanitizeCssText(rawCss: string): string {
    return rawCss
        // Strip CSS line-continuations and hex/non-hex backslash escapes (e.g. `\75 rl`, `u\rl`, `@\import`).
        .replace(/\\\r?\n/g, '')
        .replace(/\\[0-9a-f]{1,6}\s?/gi, ' ')
        .replace(/\\([^\r\n])/g, '$1')
        .replace(/@import\b[^;\n}]*(?:;|$)/gi, '/* blocked */')
        .replace(/expression\s*\([^)]*\)/gi, '/* blocked */')
        .replace(/(?:image-set|-webkit-image-set)\s*\([^)]*\)/gi, 'none')
        .replace(/\burl\s*\(\s*(['"]?)(.*?)\1\s*\)/gi, (_match, _quote, inner: string) => {
            const trimmed = inner.trim();
            if (SAFE_DATA_IMAGE_RE.test(trimmed)) {
                const compact = trimmed.replace(/\s+/g, '');
                return `url("${compact}")`;
            }
            return 'none';
        })
        // Prevent any `<` inside rawtext <style> from breaking out as </style> or injecting tags.
        .replace(/</g, '\\3c ');
}

/**
 * Sanitizes untrusted HTML for display inside a zero-privilege `<iframe sandbox="">`.
 * Defense-in-depth:
 *  1. DOMPurify strips scripts, iframes, forms, objects, event handlers, and unsafe URLs.
 *  2. External network URLs (images, srcset, CSS url()/@import) are stripped to prevent IP/tracking leaks.
 *  3. Output is wrapped with a strict `<meta http-equiv="Content-Security-Policy">` (`default-src 'none'`).
 */
export function buildSandboxedHtmlDoc(rawHtml: string): string {
    const cleanBody = DOMPurify.sanitize(rawHtml, {
        WHOLE_DOCUMENT: false,
        FORCE_BODY: true,
        ADD_TAGS: ['style'],
        FORBID_TAGS: [
            'script',
            'iframe',
            'frame',
            'frameset',
            'object',
            'embed',
            'applet',
            'form',
            'base',
            'meta',
            'link',
            'audio',
            'video',
            'source',
            'track',
            'svg',
            'math',
        ],
        FORBID_ATTR: [
            'srcdoc',
            'formaction',
            'xlink:href',
            'ping',
            'background',
            'poster',
            'srcset',
        ],
        ALLOW_DATA_ATTR: false,
    });

    // Extract and sanitize any <style> blocks + strip external img/a network hazards via DOMParser when available.
    let finalBody = cleanBody;
    if (typeof DOMParser !== 'undefined') {
        const doc = new DOMParser().parseFromString(`<!doctype html><html><body><div>${cleanBody}</div></body></html>`, 'text/html');
        const root = doc.body.firstElementChild || doc.body;
        root.querySelectorAll('style').forEach((styleEl) => {
            styleEl.textContent = sanitizeCssText(styleEl.textContent || '');
        });
        root.querySelectorAll('[style]').forEach((el) => {
            const s = el.getAttribute('style');
            if (s) el.setAttribute('style', sanitizeCssText(s));
        });
        root.querySelectorAll('img').forEach((img) => {
            const src = (img.getAttribute('src') || '').trim();
            if (!SAFE_DATA_IMAGE_RE.test(src)) {
                img.removeAttribute('src');
                if (!img.getAttribute('alt')) img.setAttribute('alt', '[external image blocked]');
            }
        });
        // Keep only in-document hash anchors; strip external hrefs so clicks cannot navigate the iframe off srcdoc/CSP.
        root.querySelectorAll('a[href], area[href]').forEach((el) => {
            const href = (el.getAttribute('href') || '').trim();
            if (!href.startsWith('#')) {
                el.removeAttribute('href');
            }
        });
        finalBody = root.innerHTML;
    } else {
        finalBody = cleanBody.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_m, css) => {
            return `<style>${sanitizeCssText(css)}</style>`;
        });
    }

    return [
        '<!doctype html>',
        '<html lang="en">',
        '<head>',
        '<meta charset="utf-8">',
        `<meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP}">`,
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        '<style>html,body{margin:0;padding:16px;font-family:system-ui,-apple-system,sans-serif;background:#ffffff;color:#111827;line-height:1.5;word-wrap:break-word;}img{max-width:100%;height:auto;}pre,code{overflow-x:auto;}</style>',
        '</head>',
        `<body>${finalBody}</body>`,
        '</html>',
    ].join('');
}
