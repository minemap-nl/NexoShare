#!/usr/bin/env bun
/**
 * Measure real Vite build chunk sizes for preview engines (not upstream README guesses).
 * Run after `bun run build` in frontend/.
 */
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dirArg = process.argv.includes('--dir')
    ? process.argv[process.argv.indexOf('--dir') + 1]
    : 'dist/assets';
const assetsDir = path.isAbsolute(dirArg) ? dirArg : path.join(__dirname, '..', dirArg);

const INTERESTING = [
    { label: 'silurus', match: /preview-silurus|silurus|docx_parser|ooxml|render-worker|docx-source/i },
    { label: 'docx-preview', match: /preview-docx-preview|docx-preview|docxPreview/i },
    { label: 'mammoth', match: /preview-mammoth|mammoth/i },
    { label: 'wasm', match: /\.wasm$/i },
];

function kb(n) {
    return `${(n / 1024).toFixed(1)} KB`;
}

function mb(n) {
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

const files = await readdir(assetsDir).catch(() => null);
if (!files) {
    console.error(`No assets at ${assetsDir} — run bun run build first.`);
    process.exit(1);
}

const rows = [];
for (const name of files) {
    const full = path.join(assetsDir, name);
    const s = await stat(full);
    rows.push({ name, size: s.size });
}
rows.sort((a, b) => b.size - a.size);

console.log('=== All assets (largest first) ===');
for (const r of rows.slice(0, 40)) {
    console.log(`${mb(r.size).padStart(8)}  ${kb(r.size).padStart(10)}  ${r.name}`);
}

console.log('\n=== Preview-related groups ===');
for (const group of INTERESTING) {
    const hits = rows.filter((r) => group.match.test(r.name));
    const total = hits.reduce((n, r) => n + r.size, 0);
    console.log(`\n[${group.label}] total ${mb(total)} (${hits.length} files)`);
    for (const h of hits) {
        console.log(`  ${kb(h.size).padStart(10)}  ${h.name}`);
    }
    if (hits.length === 0) console.log('  (none matched — check manualChunks names)');
}
