/**
 * Fail CI if a production dependency declares a disallowed license.
 * Policy: MIT / Apache-2.0 / BSD / ISC / OFL-1.1 (+ MIT-0, 0BSD, Zlib, CC0, Unlicense, BlueOak).
 * SPDX "A OR B": allowed if any alternative is allowed.
 * SPDX "A AND B": allowed only if every part is allowed.
 *
 * Exceptions: repo-root scripts/license-allowlist.json (named packages only).
 *
 * Usage: bun scripts/check-licenses.mjs
 *        bun frontend/scripts/check-licenses.mjs --cwd backend
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const args = process.argv.slice(2);
const cwdIdx = args.indexOf('--cwd');
const root = path.resolve(cwdIdx >= 0 ? args[cwdIdx + 1] : process.cwd());
const pkgPath = path.join(root, 'package.json');
if (!existsSync(pkgPath)) {
    console.error('No package.json in', root);
    process.exit(2);
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '../..');
const allowPath = path.join(repoRoot, 'scripts/license-allowlist.json');
const policy = JSON.parse(readFileSync(allowPath, 'utf8'));
const ALLOW = new Set(policy.allowTokens.map((t) => t.toUpperCase()));
const EXCEPTIONS = new Map(
    (policy.exceptions || []).map((e) => [e.name, e]),
);

function tokenizeSpdx(raw) {
    if (raw == null) return { op: 'missing', tokens: [] };
    if (typeof raw === 'object' && raw.type) return tokenizeSpdx(raw.type);
    const s = String(raw).trim();
    if (/ OR /i.test(s)) {
        return {
            op: 'or',
            tokens: s.replace(/^\(|\)$/g, '').split(/\s+OR\s+/i).map((t) => t.trim()),
        };
    }
    if (/ AND /i.test(s)) {
        return {
            op: 'and',
            tokens: s.replace(/^\(|\)$/g, '').split(/\s+AND\s+/i).map((t) => t.trim()),
        };
    }
    return { op: 'single', tokens: [s.replace(/^\(|\)$/g, '').trim()] };
}

function tokenAllowed(token) {
    return ALLOW.has(token.toUpperCase());
}

function licenseAllowed(raw) {
    const { op, tokens } = tokenizeSpdx(raw);
    if (op === 'missing' || !tokens.length) return false;
    if (op === 'or') return tokens.some(tokenAllowed);
    if (op === 'and') return tokens.every(tokenAllowed);
    return tokenAllowed(tokens[0]);
}

function collectProdNames(pkg) {
    return new Set([
        ...Object.keys(pkg.dependencies || {}),
        ...Object.keys(pkg.optionalDependencies || {}),
        ...Object.keys(pkg.peerDependencies || {}),
    ]);
}

function findInstalled(name) {
    const nm = path.join(root, 'node_modules');
    const out = [];
    function walk(dir, depth) {
        if (!existsSync(dir) || depth > 8) return;
        const direct = path.join(dir, ...name.split('/'));
        if (existsSync(path.join(direct, 'package.json'))) out.push(direct);
        for (const ent of readdirSync(dir)) {
            if (ent === '.bin') continue;
            const p = path.join(dir, ent);
            let st;
            try {
                st = statSync(p);
            } catch {
                continue;
            }
            if (!st.isDirectory()) continue;
            if (ent.startsWith('@')) walk(p, depth + 1);
            else {
                const nested = path.join(p, 'node_modules');
                if (existsSync(nested)) walk(nested, depth + 1);
            }
        }
    }
    walk(nm, 0);
    return [...new Set(out)];
}

const rootPkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const queue = [...collectProdNames(rootPkg)];
const seen = new Set();
const failures = [];
const usedExceptions = [];
const ok = [];

while (queue.length) {
    const name = queue.shift();
    if (seen.has(name)) continue;
    seen.add(name);
    const installs = findInstalled(name);
    if (!installs.length) continue;
    for (const dir of installs) {
        const p = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
        const ex = EXCEPTIONS.get(p.name);
        if (ex) {
            usedExceptions.push(`${p.name}@${p.version}: exception — ${ex.reason}`);
        } else if (!licenseAllowed(p.license)) {
            failures.push(`${p.name}@${p.version}: license=${JSON.stringify(p.license)}`);
        } else {
            ok.push(`${p.name}@${p.version}`);
        }
        for (const dep of Object.keys(p.dependencies || {})) {
            if (!seen.has(dep)) queue.push(dep);
        }
    }
}

console.log(`License check (${rootPkg.name}) — ok=${ok.length} exceptions=${usedExceptions.length}`);
for (const e of usedExceptions) console.log('  EX', e);
if (failures.length) {
    console.error('DISALLOWED (add exception only with documented reason):');
    for (const f of failures) console.error('  ', f);
    process.exit(1);
}
console.log('OK — production licenses match allowlist (+ documented exceptions).');
