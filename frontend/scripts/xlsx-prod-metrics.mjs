/**
 * Production-build XLSX chunk sizes + cold/warm first-paint & peak heap on 100k rows.
 * Usage: bun scripts/xlsx-prod-metrics.mjs
 * Expects vite preview on E2E_BASE_URL (default http://127.0.0.1:4173) with VITE_PREVIEW_SPIKE=1 build
 * OR serves metrics via ExcelPreview on a data URL page — uses spike helpers when present.
 */
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const BASE = process.env.E2E_BASE_URL || 'http://127.0.0.1:4173';
const DIST = path.resolve(import.meta.dirname, '../dist/assets');
const FIXTURE = path.resolve(import.meta.dirname, '../public/spike-fixtures/large-100k.xlsx');
const OUT = path.resolve(import.meta.dirname, '../../docs/preview-xlsx-prod-metrics.json');

function gzipSize(buf) {
    return zlib.gzipSync(buf).length;
}

function listChunks() {
    const files = fs.readdirSync(DIST);
    const pick = (re) => files.filter((f) => re.test(f));
    const rows = [];
    for (const name of [
        ...pick(/^preview-silurus-.*\.js$/),
        ...pick(/^preview-xlsx-.*\.js$/),
        ...pick(/xlsx_parser_bg-.*\.wasm$/),
        ...pick(/docx_parser_bg-.*\.wasm$/),
        ...pick(/xlsx-source-worker-.*\.mjs$/),
    ]) {
        const raw = fs.readFileSync(path.join(DIST, name));
        rows.push({
            name,
            bytes: raw.length,
            gzip: gzipSize(raw),
        });
    }
    return rows;
}

async function main() {
    const chunks = listChunks();
    if (!fs.existsSync(FIXTURE)) {
        console.warn('missing large-100k fixture — run scripts/gen-xlsx-spike-fixtures.mjs');
    }

    const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'chrome' });
    const page = await browser.newPage();
    await page.goto(`${BASE}/dev/preview-spike-xlsx`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.getByRole('heading', { name: 'XLSX preview spike' }).waitFor({ timeout: 30_000 });
    await page.waitForFunction(() => !!window.__nexoXlsxSpike, null, { timeout: 30_000 });

    const b64 = fs.existsSync(FIXTURE) ? fs.readFileSync(FIXTURE).toString('base64') : null;
    const measure = async (label) => {
        if (!b64) return { label, error: 'no-fixture' };
        return page.evaluate(async ({ b64, label }) => {
            const host = document.querySelector('[data-testid=spike-xlsx-host]');
            const mod = window.__nexoXlsxSpike;
            const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
            const bytes = bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength);
            const heap = () =>
                performance.memory ? performance.memory.usedJSHeapSize / 1048576 : undefined;
            const before = heap();
            const t0 = performance.now();
            let peak = before ?? 0;
            const timer = setInterval(() => {
                const h = heap();
                if (h != null && h > peak) peak = h;
            }, 50);
            try {
                const controls = await mod.mountSilurusXlsx(host, bytes, { heapCapMb: 1024 });
                const firstPaintMs = Math.round(performance.now() - t0);
                await new Promise((r) => setTimeout(r, 400));
                const after = heap();
                if (after != null && after > peak) peak = after;
                controls.destroy();
                clearInterval(timer);
                return {
                    label,
                    ok: true,
                    firstPaintMs,
                    heapBeforeMb: before,
                    heapAfterMb: after,
                    peakHeapMb: peak,
                };
            } catch (e) {
                clearInterval(timer);
                return { label, ok: false, error: e instanceof Error ? e.message : String(e) };
            }
        }, { b64, label });
    };

    const cold = await measure('cold');
    // Warm: second mount without reload
    const warm = await measure('warm');

    const report = {
        at: new Date().toISOString(),
        base: BASE,
        chunks,
        large100k: { cold, warm, fixtureBytes: fs.existsSync(FIXTURE) ? fs.statSync(FIXTURE).size : null },
    };
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await browser.close();
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
