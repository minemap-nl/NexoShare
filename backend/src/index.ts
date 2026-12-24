import express, { Request, Response, RequestHandler, NextFunction } from 'express';
import { Pool, type PoolClient } from 'pg';
import compression from 'compression';


import jwt from 'jsonwebtoken';
import multer from 'multer';
import cors from 'cors';
import nodemailer from 'nodemailer';
import { ZipArchive } from 'archiver';
import crypto from 'crypto';
import { promises as fs, type Dirent } from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import axios from 'axios';
import { z } from 'zod';
import cron from 'node-cron';
import NodeClam from 'clamscan';
import speakeasy from 'speakeasy';
import QRCode from 'qrcode';
import {
    generateRegistrationOptions,
    verifyRegistrationResponse,
    generateAuthenticationOptions,
    verifyAuthenticationResponse
} from '@simplewebauthn/server';
import validator from 'validator';
import rateLimit from 'express-rate-limit';
import { isPathUnderDir, isResolvedPathInsideDir, safeUploadBaseName } from './lib/uploadPathPolicy';
import { buildDemoForceBlockedExtensions } from './lib/blockedExtensions';
import {
    isClamavScanEnforced as isClamavScanEnforcedForConfig,
    scanPathWithClamav,
    SCAN_MESSAGES_FINALIZE,
    SCAN_MESSAGES_REVERSE,
    SCAN_MESSAGES_STAGED,
} from './lib/clamScan';
import {
    assertUploadFileNamesAllowed,
    checkExtension,
    getBlockedFilenameReason,
    getUploadBlocklist,
} from './lib/uploadValidation';
import { buildContentSecurityPolicy, parseExtraConnectOriginsFromEnv, sanitizeFrameAncestors } from './lib/cspPolicy';
import {
    extractOidcGroups,
    resolveSsoAdminFromGroups,
    userMatchesSsoAdminGroups,
} from './lib/ssoGroups';
import { buildEmailHtml, resolveEmailLogoSrc, EMAIL_MESSAGE_BOX_STYLE } from './lib/emailTemplate';
import {
    cleanupOrphanedShareZips,
    computeManifest,
    getShareZipsDir,
    invalidatePrezip,
    schedulePrezip,
    tryStreamPrezip,
    type PrezipType,
} from './lib/sharePrezip';
import { evaluateShareOwnership } from './lib/shareOwnership';
import {
    PREZIP_DEBOUNCE_MS,
    cancelScheduledZipRebuild,
    markShareZipStale,
    scheduleDebouncedZipRebuild,
} from './lib/zipInvalidation';
import { isBlindDropShare, denyBlindDropPublic } from './lib/blindDrop';
import { assertLiveOrDraft, resolveCapabilityPatch } from './lib/shareMutationPolicy';
import { runDataMigration } from './lib/schemaMigrations';
import { resolveShareId as resolveShareIdWith, resolveReverseShareId, type Queryable } from './lib/shareResolve';
import { REVERSE_TO_SHARES_MIGRATION_ID, migrateReverseSharesToShares } from './lib/reverseMigration';
import { processPendingDeletions } from './lib/pendingDeletions';
import {
    splitPathSegments,
    resolveVirtualFilePath,
    sanitizeZipEntryPath,
    uniqueZipEntryName,
    buildFolderPath,
    type FolderRow,
} from './lib/shareFolders';
import { enqueuePaths } from './lib/pendingDeletions';
import { extractShareToken, issueShareToken, verifyShareToken } from './lib/shareTokens';
import { canAccessUploadStatus } from './lib/uploadStatusAccess';
import { isBlockedWebhookIp, looksLikeIpLiteral, parseWebhookAllowlist } from './lib/webhookSecurity';
import {
    computeExtendedExpiry,
    hashExtendToken,
    issueExtendToken,
    verifyExtendToken,
} from './lib/extendTokens';
import {
    dispatchShareNotification,
    recordFirstDownload,
    recordFirstView,
    type NotifyDeps,
} from './lib/shareNotifications';
import { initUploadPostProcess, requeueStaleScans, setUploadScanCompleteHandler } from './lib/uploadPostProcess';
import { createMediaPostProcessor, processImageMedia } from './lib/mediaPostProcess';
import {
    generateThumbnailWithMeta,
    getAllThumbnailPaths,
    getThumbnailPath,
    isThumbnailableFile,
    parseThumbnailSize,
} from './lib/thumbnails';
import {
    getInlineContentType,
    isRangeStreamableMime,
    resolveEffectiveViewMode,
} from './lib/mediaPolicy';
import { createTusServer, isTusRequestUrl, tusMiddleware } from './lib/tusUpload';
/** Local mirrors of @nexoshare/shared — keeps tsc rootDir inside backend/. */
type ScanStatus = 'pending' | 'scanning' | 'clean' | 'infected' | 'failed';
type UploadStatusResponse = { status: ScanStatus };

/** Express v5 types req.params values as `string | string[]`. */
function getParam(value: string | string[]): string {
    return Array.isArray(value) ? (value[0] ?? '') : value;
}
import {
    isValidSlug,
    slugInvalidReason,
    normalizeSlugInput,
    generateReadableSlug,
    SLUG_MAX_LENGTH,
    SLUG_REASON_MESSAGES,
} from './lib/readableSlug';
import {
    DEFAULT_ADMIN_PRESETS,
    DEFAULT_SHARE_DEFAULTS,
    ShareDefaultsPolicySchema,
    SharePresetsListSchema,
    normalizeAdminPresets,
    normalizeShareDefaults,
    normalizeUserPresets,
    resolveEffectiveSharePolicy,
} from './lib/sharePresets';

/** Directories under UPLOAD_DIR that are not share folders. */
const UPLOAD_SYSTEM_DIRS = new Set(['temp', 'system', 'guest_uploads', 'share_zips']);
/** Per-share subdirectory for generated thumbnails (never served statically). */
const SHARE_THUMBS_DIRNAME = 'thumbs';

/** Valid bcrypt hash used only to equalize login timing when the user does not exist. */
let loginTimingDummyHashPromise: Promise<string> | null = null;
const getLoginTimingDummyHash = () => {
    if (!loginTimingDummyHashPromise) {
        loginTimingDummyHashPromise = Bun.password.hash(
            `timing-pad-${crypto.randomBytes(32).toString('hex')}`
        );
    }
    return loginTimingDummyHashPromise;
};

const getSessionCookieOptions = (config: { secureCookies?: boolean; appUrl?: string }, maxAge: number) => {
    const isProduction = process.env.NODE_ENV === 'production';
    const forceSecure = !!(config.secureCookies || (config.appUrl && String(config.appUrl).startsWith('https://')));
    return {
        httpOnly: true as const,
        secure: isProduction || forceSecure,
        sameSite: (isProduction ? 'strict' : 'lax') as 'strict' | 'lax',
        maxAge,
        path: '/',
    };
};

dotenv.config();

/** When true (set DEMO_MODE=true in env), aggressive data TTL, no outbound mail, and restricted account routes. */
const DEMO_MODE = process.env.DEMO_MODE === 'true';
const DEMO_PUBLIC_URL = process.env.DEMO_APP_URL || 'https://demo.nexoshare.nl';
const DEMO_RETENTION_MINUTES = Math.max(1, Math.min(120, parseInt(String(process.env.DEMO_DATA_RETENTION_MINUTES || '2'), 10) || 2));

/**
 * Demo: per-share / per-upload cap equals ClamAV scan cap (nothing larger can be scanned — no bypass).
 * Set DEMO_MAX_FILE_MB (1–512), default 25 to match typical clamd StreamMaxLength.
 */
const DEMO_MAX_FILE_MB = Math.max(1, Math.min(512, parseInt(String(process.env.DEMO_MAX_FILE_MB || '25'), 10) || 25));

/** Demo: max local user rows (default 2: e.g. seed login + wizard-created admin). Set DEMO_MAX_USERS=1 for a single seeded account only. */
const DEMO_MAX_USERS = Math.max(1, parseInt(String(process.env.DEMO_MAX_USERS || '2'), 10) || 2);

/** ClamAV socket timeout — keep demo well under typical reverse-proxy idle limits (often 30–60s). */
const CLAMAV_TIMEOUT_MS = DEMO_MODE
    ? Math.max(5000, Math.min(25000, parseInt(String(process.env.CLAMAV_TIMEOUT_MS || '15000'), 10) || 15000))
    : Math.max(10000, Math.min(120000, parseInt(String(process.env.CLAMAV_TIMEOUT_MS || '60000'), 10) || 60000));


/** Extensions always blocked in demo (executables + loose archives; not Office Open XML). */
const DEMO_FORCE_BLOCKED_EXTENSIONS: readonly string[] = buildDemoForceBlockedExtensions();

/** Fail-closed ClamAV for API hints: true when internal or reverse scanning is enforced. */
const isClamavScanEnforcedForApi = (config: { clamavMustScan?: boolean; clamavScanInternalShares?: boolean }) =>
    isClamavScanEnforcedForConfig(config, DEMO_MODE, 'reverse')
    || isClamavScanEnforcedForConfig(config, DEMO_MODE, 'internal');

// Validation Schemas
const reverseShareSchema = z.object({
    name: z.string().max(255).optional(),
    maxSize: z.number().positive().max(1000000000000),
    expirationVal: z.number().nonnegative().optional(),
    expirationUnit: z.string().optional(),
    password: z.string().max(255).optional(),
    notify: z.boolean(),
    notifyExpiry: z.boolean().optional(),
    sendEmailTo: z.string().max(2000).optional().or(z.literal('')),
    message: z.string().max(5000).optional(),
    thankYouMessage: z.string().max(1000).optional(),
    customSlug: z.string().max(SLUG_MAX_LENGTH).optional(),
    presetId: z.string().max(64).optional(),
});

const shareCreateSchema = z.object({
    name: z.string().max(255).optional(),
    password: z.string().max(255).optional(),
    expiration: z.string().regex(/^\d+$/, 'Expiration must be a number').optional(),
    recipients: z.string().max(2000).optional(),
    message: z.string().max(5000).optional(),
    customSlug: z.string().max(SLUG_MAX_LENGTH).optional()
});

const userCreateSchema = z.object({
    email: z.string().email('Invalid email address').max(255),
    password: z.string().min(8, 'Password must be at least 8 characters').max(128),
    name: z.string().min(1, 'Name is required').max(255),
    is_admin: z.boolean()
});

// --- Helper: Bepaal de publieke URL ---
const getBaseUrl = (config: any, req?: Request): string => {
    // Vertrouw NOOIT de Origin header voor het genereren van emails/links.
    // 1. Gebruik altijd de geconfigureerde URL indien beschikbaar.
    if (config.appUrl && config.appUrl.trim() !== '') {
        return config.appUrl.replace(/\/$/, '');
    }

    // 2. Fallback: Gebruik de Host header (veiliger dan Origin, mits achter een goede proxy).
    // We gebruiken req.protocol en req.get('host') wat standaard Express gedrag is.
    if (req) {
        const protocol = req.protocol;
        const host = req.get('host');
        return `${protocol}://${host}`;
    }

    return 'http://localhost:3000'; // Veilige fallback als alles faalt
};

// --- Types ---
interface JWTPayload { id: number; email: string; isAdmin: boolean; }
interface AuthRequest extends Request { user?: JWTPayload; uploadId?: string; }

// --- Config Defaults ---
const app = express();
app.disable('x-powered-by'); // Security: Hide Express
const PORT = parseInt(process.env.PORT || '3001');
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || './uploads');
const TEMP_DIR = path.join(UPLOAD_DIR, 'temp');
const SYSTEM_DIR = path.join(UPLOAD_DIR, 'system'); // Veilige map voor systeem assets
const SHARE_ZIPS_DIR = getShareZipsDir(UPLOAD_DIR);

// Zorg dat mappen bestaan
fs.mkdir(TEMP_DIR, { recursive: true }).catch(() => { });
fs.mkdir(SYSTEM_DIR, { recursive: true }).catch(() => { });
fs.mkdir(SHARE_ZIPS_DIR, { recursive: true }).catch(() => { });
function requireJwtSecret(): string {
    const secret = process.env.JWT_SECRET;
    if (!secret || secret === 'dev-secret-change-me') {
        console.error('❌ CRITICAL: JWT_SECRET must be set in environment variables!');
        console.error('Generate one with: node -e "console.log(require(\'crypto\').randomBytes(64).toString(\'hex\'))"');
        process.exit(1);
    }
    return secret;
}
const JWT_SECRET: string = requireJwtSecret();

fs.mkdir(TEMP_DIR, { recursive: true }).catch(() => { });

const pool = new Pool({
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432'),
    database: process.env.DB_NAME || 'Nexo Share',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD,
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    // Verhoogd voor grote upload operaties (chunk merge kan lang duren bij 6GB+ bestanden)
    query_timeout: 300000,     // 5 minuten
    statement_timeout: 300000, // 5 minuten
    ssl: process.env.DB_SSL === 'true' ? {
        // Default verifies certs; set DB_SSL_REJECT_UNAUTHORIZED=false only for trusted private CAs.
        rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false'
    } : false
});

if (process.env.DB_SSL === 'true' && process.env.DB_SSL_REJECT_UNAUTHORIZED === 'false') {
    console.warn('⚠️ DB_SSL_REJECT_UNAUTHORIZED=false: PostgreSQL TLS certificate is not verified (MITM risk).');
}

// Error handling voor database pool
pool.on('error', (err) => {
    console.error('⚠️ Onverwachte database pool error:', err);
});

// Unset → default host "clamav". Explicit empty string → ClamAV disabled (no connect attempt).
const CLAMAV_HOST =
    process.env.CLAMAV_HOST === undefined ? 'clamav' : String(process.env.CLAMAV_HOST).trim();
const CLAMAV_PORT = parseInt(process.env.CLAMAV_PORT || '3310');
const CLAMAV_CONFIGURED = CLAMAV_HOST.length > 0;

// --- CENTRAL DOMAIN CONFIGURATION ---
// "Keep it simple and logical" - 1 variabele (APP_URL) stuurt de defaults aan.
const APP_URL = process.env.APP_URL || 'http://localhost:3000';
// Haal de hostname (domein) uit de URL (bijv. 'share.mijnwebsite.nl')
let APP_DOMAIN = 'localhost';
try { APP_DOMAIN = new URL(APP_URL).hostname; } catch (e) { console.warn('Invalid APP_URL, fallback to localhost'); }

// WebAuthn Configuration
const RP_NAME = 'Nexo Share';
// RP_ID is het domein waarop passkeys geldig zijn (geen poort/protocol)
const RP_ID = process.env.RP_ID || APP_DOMAIN;
// ORIGIN is de volledige URL waarvandaan het verzoek komt (voor verificatie)
// Fallback naar web-port 3000 voor dev, maar in prod is dit vaak gelijk aan APP_URL
const ORIGIN = process.env.ORIGIN || 'http://localhost:3000';

let clamscanInstance: any = null;

if (!CLAMAV_CONFIGURED) {
    console.warn('⚠️ ClamAV disabled (CLAMAV_HOST is empty).');
    console.warn('   Reverse-share uploads stay fail-closed and will be refused without a scanner.');
} else {
    new NodeClam()
        .init({
            removeInfected: true,
            quarantineInfected: false,
            debugMode: false,
            clamdscan: {
                host: CLAMAV_HOST,
                port: CLAMAV_PORT,
                timeout: CLAMAV_TIMEOUT_MS,
                active: true,
            },
            preference: 'clamdscan',
        })
        .then((instance: any) => {
            clamscanInstance = instance;
            console.log(`✅ ClamAV is active and connected (timeout ${CLAMAV_TIMEOUT_MS}ms).`);
        })
        .catch((err: any) => {
            console.warn("⚠️ ClamAV is not found or can't connect:", err.message);
            console.warn('   Virusscanning is turned off until ClamAV is reachable.');
            console.warn('   Reverse-share uploads are refused while scanning is enforced and offline.');
        });
}

const isPrivateIP = (host: string | any) => {
    if (!host || typeof host !== 'string') return true;
    let h = host.trim().toLowerCase();
    // Bracketed IPv6 literals: [::1], [::ffff:127.0.0.1]
    if (h.startsWith('[') && h.includes(']')) {
        const end = h.indexOf(']');
        h = h.slice(1, end);
    }
    // Strip :port for IPv4 host:port (not IPv6 — those use [addr]:port)
    if (h.includes('.') && h.includes(':') && !h.includes('::')) {
        h = h.split(':')[0]!;
    }

    // Reject non-standard IPv4 (leading-zero octets can bypass naive string checks)
    const ipv4Match = /^(\d{1,3})(?:\.(\d{1,3})){3}$/.exec(h);
    if (ipv4Match) {
        const octets = h.split('.');
        for (const o of octets) {
            if (o.length > 1 && o.startsWith('0')) return true;
            const n = Number(o);
            if (!Number.isInteger(n) || n < 0 || n > 255) return true;
        }
        h = octets.map((o) => String(Number(o))).join('.');
    } else if (!/^[a-zA-Z0-9.:-]+$/.test(h)) {
        return true;
    }

    // 1. Blokkeer Cloud Metadata Services (Kritiek voor AWS/Azure/GCP)
    if (h === '169.254.169.254') return true;
    if (h.startsWith('fe80:')) return true;
    if (h.includes('fd00:ec2')) return true;

    // 2. Localhost & Standaard Private Ranges
    if (h === 'localhost') return true;
    if (h === '0.0.0.0') return true;
    if (h === '::1') return true; // IPv6 localhost
    if (h === '::') return true;

    // IPv4 Private Ranges
    if (h.startsWith('127.')) return true;
    if (h.startsWith('10.')) return true;
    if (h.startsWith('192.168.')) return true;
    if (h.startsWith('169.254.')) return true; // Link-local IPv4

    // Class B (172.16.0.0 - 172.31.255.255)
    if (h.startsWith('172.')) {
        const parts = h.split('.');
        if (parts.length > 1) {
            const second = parseInt(parts[1], 10);
            if (second >= 16 && second <= 31) return true;
        }
    }

    // IPv4-mapped IPv6 (::ffff:127.0.0.1 / ::ffff:10.0.0.1)
    const v4MappedDotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(h);
    if (v4MappedDotted) return isPrivateIP(v4MappedDotted[1]);

    // IPv4-mapped IPv6 hex form (::ffff:7f00:1)
    const v4MappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(h);
    if (v4MappedHex) {
        const hi = parseInt(v4MappedHex[1], 16);
        const lo = parseInt(v4MappedHex[2], 16);
        if (Number.isFinite(hi) && Number.isFinite(lo)) {
            const dotted = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
            return isPrivateIP(dotted);
        }
        return true;
    }

    // IPv6 Private Ranges (Unique Local Address)
    if (h.startsWith('fc') || h.startsWith('fd')) return true;

    return false;
};

// --- Cronjob (Idee 1) ---
// Draait elk uur op minuut 0 om verlopen shares op te ruimen
cron.schedule('0 * * * *', async () => {
    console.log('🧹 Start automatische opruiming...');
    const client = await pool.connect();
    try {
        // 1. Zoek verlopen shares
        // Unified reverse shares (allow_recipient_uploads) are excluded: they only stop accepting uploads.
        const res = await client.query(`SELECT id FROM shares WHERE expires_at IS NOT NULL AND expires_at < NOW() AND COALESCE(allow_recipient_uploads, FALSE) = FALSE`);

        for (const row of res.rows) {
            const sharePath = path.join(UPLOAD_DIR, row.id);
            cancelScheduledZipRebuild(row.id);
            await invalidatePrezip(pool, SHARE_ZIPS_DIR, 'share', row.id);
            // Verwijder fysieke map
            await fs.rm(sharePath, { recursive: true, force: true }).catch(() => { });
            console.log(`Expired share deleted from disk: ${row.id}`);
        }

        // 2. Verwijder uit database (Cascade verwijdert ook de file-records)
        await client.query(`DELETE FROM shares WHERE expires_at IS NOT NULL AND expires_at < NOW() AND COALESCE(allow_recipient_uploads, FALSE) = FALSE`);

        // 3. Reverse shares (legacy table and unified shares with allow_recipient_uploads) are explicitly NOT deleted by cron so they only stop accepting uploads.


        // 4. Cleanup sso tokens
        await pool.query('DELETE FROM sso_tokens WHERE expires_at < NOW()');

        // 5. Cleanup oude audit logs (ouder dan 1 jaar bewaren is meestal genoeg)
        await pool.query("DELETE FROM audit_logs WHERE created_at < NOW() - INTERVAL '1 year'");

        // 6. Cleanup Orphaned Files (Disk vs DB sync)
        await cleanupOrphanedFolders();
        await cleanupOrphanedGuestFiles();
        await cleanupOrphanedShareFiles();
        await cleanupOrphanedShareZips(pool, SHARE_ZIPS_DIR);

        // 7. Verwerk uitgestelde bestandsverwijderingen
        try {
            const removed = await processPendingDeletions(pool, safeUnlink);
            if (removed > 0) console.log(`🗑️ ${removed} pending file deletion(s) processed.`);
        } catch (pendingErr: any) {
            console.warn(`⚠️ Pending deletions warning: ${pendingErr.message}`);
        }

        // 8. Stale async scans (pending/scanning) + abandoned TUS partial uploads
        try {
            const requeued = await requeueStaleScans(pool);
            if (requeued > 0) console.log(`🔁 Re-queued ${requeued} stale upload scan(s).`);
        } catch (requeueErr: any) {
            console.warn(`⚠️ Stale scan requeue warning: ${requeueErr.message}`);
        }
        try {
            const expired = await tusServer.cleanUpExpiredUploads();
            if (expired > 0) console.log(`🗑️ ${expired} expired TUS upload(s) removed.`);
        } catch (tusErr: any) {
            console.warn(`⚠️ TUS expiry cleanup warning: ${tusErr.message}`);
        }

        console.log('✅ Opruiming voltooid.');
    } catch (e) {
        console.error('❌ Fout bij opruiming:', e);
    } finally {
        client.release();
    }
});

/** Soft-expiry: notify owners ~24h before expires_at (once per cycle via expiration_notified_at). */
cron.schedule('*/15 * * * *', async () => {
    try {
        await processSoftExpiryNotifications();
    } catch (e: any) {
        console.error('❌ Soft-expiry cron failed:', e?.message || e);
    }
});

const cleanupOrphanedFolders = async () => {
    console.log('🧹 Start controle op wees-mappen...');
    try {
        // 1. Haal alle mapnamen op uit de uploads folder
        const dirents = await fs.readdir(UPLOAD_DIR, { withFileTypes: true });
        const folders = dirents
            .filter(dirent => dirent.isDirectory() && !UPLOAD_SYSTEM_DIRS.has(dirent.name))
            .map(dirent => dirent.name);

        if (folders.length === 0) return;

        // 2. Haal alle actieve share ID's op uit de database
        const dbResult = await pool.query('SELECT id FROM shares');
        const activeIds = new Set(dbResult.rows.map(row => row.id));

        // 3. Vergelijk en verwijder mappen die niet in de DB staan
        for (const folderId of folders) {
            // Check of het een geldig ID formaat is (om systeemmappen te sparen)
            // Aanname: ID's zijn hex strings of slugs. Pas regex aan indien nodig.
            if (!activeIds.has(folderId)) {
                console.log(`🗑️ Wees-map gevonden en verwijderd: ${folderId}`);
                await fs.rm(path.join(UPLOAD_DIR, folderId), { recursive: true, force: true });
            }
        }
    } catch (e) {
        console.error('❌ Fout bij orphan cleanup:', e);
    }
};

// Voeg deze functie toe bij de andere helpers (bijv. onder cleanupOrphanedFolders)
const cleanupOrphanedGuestFiles = async () => {
    console.log('🧹 Start checking for orphan files in guest_uploads...');
    const guestDir = path.join(UPLOAD_DIR, 'guest_uploads');
    try {
        // Check of map bestaat
        await fs.access(guestDir);

        const filesOnDisk = await fs.readdir(guestDir);
        if (filesOnDisk.length === 0) return;

        // Haal alle bekende paden op uit de DB die in guest_uploads staan
        // We zoeken op storage_path die 'guest_uploads' bevatten
        const dbResult = await pool.query("SELECT storage_path FROM files WHERE storage_path LIKE '%guest_uploads%'");

        // Maak een Set van bestandsnamen (alleen de bestandsnaam, niet het hele pad)
        const knownFiles = new Set(dbResult.rows.map(row => path.basename(row.storage_path)));

        let cleaned = 0;
        for (const file of filesOnDisk) {
            // Als bestand op schijf staat, maar NIET in de DB
            if (!knownFiles.has(file)) {
                const filePath = path.join(guestDir, file);
                try {
                    const stats = await fs.stat(filePath);
                    // Check leeftijd (1 uur) om race conditions te voorkomen
                    if (Date.now() - stats.mtimeMs > 3600000) {
                        await fs.unlink(filePath).catch(() => { });
                        cleaned++;
                    }
                } catch (e) { }
            }
        }
        if (cleaned > 0) console.log(`🗑️ ${cleaned} orphaned guest files removed.`);
    } catch (e) {
        // Map bestaat misschien niet of andere error, geen ramp
    }
};

const cleanupOrphanedShareFiles = async () => {
    // Deze functie scant actieve share mappen op bestanden die niet in de DB staan
    console.log('🧹 Start checking for orphan files in shares...');
    try {
        const shareDirs = (await fs.readdir(UPLOAD_DIR, { withFileTypes: true }))
            .filter(dirent => dirent.isDirectory() && !UPLOAD_SYSTEM_DIRS.has(dirent.name))
            .map(dirent => dirent.name);

        for (const shareId of shareDirs) {
            const dirPath = path.join(UPLOAD_DIR, shareId);
            const filesOnDisk = await fs.readdir(dirPath);
            if (filesOnDisk.length === 0) continue;

            // Haal bekende bestanden voor deze share op uit DB
            const dbRes = await pool.query('SELECT id, storage_path FROM files WHERE share_id = $1', [shareId]);
            const knownFiles = new Set(dbRes.rows.map(row => path.basename(row.storage_path)));
            const knownIds = new Set(dbRes.rows.map(row => String(row.id)));

            for (const file of filesOnDisk) {
                if (file === SHARE_THUMBS_DIRNAME) {
                    // Ruim wees-thumbnails op (verwijderde bestanden of verlaten .tmp bestanden)
                    const thumbsDir = path.join(dirPath, SHARE_THUMBS_DIRNAME);
                    try {
                        const thumbEntries = await fs.readdir(thumbsDir);
                        for (const thumbFile of thumbEntries) {
                            const match = /^(\d+)(?:\.lg)?\.webp$/.exec(thumbFile);
                            const isKnownThumb = match && knownIds.has(match[1]);
                            if (!isKnownThumb) {
                                const thumbPath = path.join(thumbsDir, thumbFile);
                                try {
                                    const stats = await fs.stat(thumbPath);
                                    if (Date.now() - stats.mtimeMs > 3600000) {
                                        await fs.unlink(thumbPath).catch(() => { });
                                        console.log(`🗑️ Wees-thumbnail verwijderd uit share ${shareId}: ${thumbFile}`);
                                    }
                                } catch { }
                            }
                        }
                    } catch { }
                    continue;
                }
                if (!knownFiles.has(file)) {
                    const filePath = path.join(dirPath, file);
                    try {
                        const stats = await fs.stat(filePath);
                        // Alleen verwijderen als ouder dan 1 uur (zodat we geen actieve uploads killen)
                        if (Date.now() - stats.mtimeMs > 3600000) {
                            await fs.unlink(filePath).catch(() => { });
                            console.log(`🗑️ Wees-bestand verwijderd uit share ${shareId}: ${file}`);
                        }
                    } catch (e) { }
                }
            }
        }
    } catch (e) {
        console.error('Fout bij share file cleanup:', e);
    }
};

/** Verwijdert alleen platte bestanden ouder dan maxAge ms; onder TEMP_DIR/chunks/ recursief (legacy hash-kopieën). */
const cleanupStaleTempFiles = async (dir: string, now: number, maxAge: number, recurseChunks: boolean): Promise<number> => {
    let removed = 0;
    let entries: Dirent[];
    try {
        entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
        return 0;
    }
    for (const ent of entries) {
        const filePath = path.join(dir, ent.name);
        try {
            if (ent.isDirectory()) {
                if (recurseChunks && ent.name === 'chunks') {
                    removed += await cleanupStaleTempFiles(filePath, now, maxAge, false);
                }
                continue;
            }
            const stats = await fs.stat(filePath);
            if (now - stats.mtimeMs > maxAge) {
                await fs.unlink(filePath);
                removed++;
            }
        } catch {
            /* weg of locked */
        }
    }
    return removed;
};

// Cleanup tijdelijke bestanden: Elke 15 Minutes draaien
cron.schedule('*/15 * * * *', async () => {
    console.log('🧹 Start cleaning up temporary files...');
    try {
        const now = Date.now();
        const maxAge = 30 * 60 * 1000;
        const deletedCount = await cleanupStaleTempFiles(TEMP_DIR, now, maxAge, true);
        console.log(`✅ Temp cleanup finished. ${deletedCount} files removed.`);
    } catch (e) {
        console.error('❌ Fout bij temp cleanup:', e);
    }
});

// Proxy trust voor Secure Cookies & Rate Limiting achter Synology/Nginx
app.set('trust proxy', 1);

// CORS Configuration
// We staan standaard de APP_URL toe, plus localhost voor dev.
const ALLOWED_ORIGINS = [APP_URL, ...(process.env.ALLOWED_ORIGINS || '').split(',')].map(o => o.trim()).filter(Boolean);

app.use(cors({
    origin: (origin, callback) => {
        // Allow requests with no origin (mobile apps, Postman, etc.)
        if (!origin) return callback(null, true);

        if (ALLOWED_ORIGINS.includes(origin)) {
            callback(null, true);
        } else {
            console.warn(`CORS blocked origin: ${origin}`);
            callback(new Error('Not allowed by CORS'));
        }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'HEAD', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
        'Content-Type', 'Authorization', 'X-Chunk-Size', 'X-Preview-Stream', 'Accept',
        // TUS + scoped share tokens
        'X-Share-Token', 'Tus-Resumable', 'Upload-Length', 'Upload-Offset', 'Upload-Metadata',
        'Upload-Defer-Length', 'Upload-Concat', 'X-HTTP-Method-Override',
    ],
    exposedHeaders: ['Location', 'Upload-Offset', 'Upload-Length', 'Tus-Resumable', 'Tus-Version', 'Tus-Extension', 'Tus-Max-Size', 'X-NexoShare-File-Id'],
}));
// --- SECURITY HEADERS MIDDLEWARE ---
app.use(async (req, res, next) => {
    // 1. HSTS (HTTP Strict Transport Security)
    const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    if (process.env.NODE_ENV === 'production' && isSecure) {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    // Embed route (/embed, /embed/:id) is the ONLY surface that may be framed by third-party sites.
    // X-Frame-Options: DENY would block every framing attempt, so it is omitted there and
    // framing is governed solely by CSP frame-ancestors (config.embedFrameAncestors, or env
    // EMBED_FRAME_ANCESTORS; space/comma-separated origins, `*`, or 'self'. Empty/unset => `*`
    // so practical embeds work out of the box; admins can restrict to specific origins).
    // Everything else (app, API, downloads) stays un-frameable.
    const isEmbedRoute = req.path === '/embed' || req.path.startsWith('/embed/');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (!isEmbedRoute) {
        res.setHeader('X-Frame-Options', 'DENY');
    }

    try {
        const config = await getConfig();
        res.setHeader(
            'Content-Security-Policy',
            buildContentSecurityPolicy({
                brandingUrls: [config.logoUrl, config.faviconUrl, config.ssoLogoutUrl],
                oidcIssuer: config.ssoEnabled ? config.oidcIssuer : undefined,
                extraConnectOrigins: parseExtraConnectOriginsFromEnv(process.env.CSP_EXTRA_CONNECT_ORIGINS),
                frameAncestors: isEmbedRoute
                    ? sanitizeFrameAncestors(config.embedFrameAncestors ?? process.env.EMBED_FRAME_ANCESTORS)
                    : "'none'",
            })
        );
    } catch {
        res.setHeader(
            'Content-Security-Policy',
            buildContentSecurityPolicy({
                extraConnectOrigins: parseExtraConnectOriginsFromEnv(process.env.CSP_EXTRA_CONNECT_ORIGINS),
                frameAncestors: isEmbedRoute ? sanitizeFrameAncestors(process.env.EMBED_FRAME_ANCESTORS) : "'none'",
            })
        );
    }

    next();
});

// --- TUS resumable uploads (Fase 2 foundation) ---
// MUST be mounted BEFORE express.json(): tus reads the raw request stream (PATCH bodies are
// application/offset+octet-stream) and must never be touched by a body parser.
// Auth/binding hooks live in lib/tusUpload.ts. All file bytes go through TUS; finalize uses tusComplete.
const TUS_DIR = path.join(TEMP_DIR, 'tus');
fs.mkdir(TUS_DIR, { recursive: true }).catch(() => { });
// Real post-processor: ClamAV (recipient uploads fail-closed; owner uploads follow config) → EXIF strip → thumbnail.
// Lazy references (clamscanInstance, getConfig, ...) are resolved at call time, after startup.
initUploadPostProcess(
    pool,
    createMediaPostProcessor({
        pool,
        uploadDir: UPLOAD_DIR,
        scan: async ({ filePath, displayName, fileSizeBytes, recipient }) => {
            const config = await getConfig();
            await scanPathWithClamav({
                filePath,
                displayName,
                fileSizeBytes,
                config,
                demoMode: DEMO_MODE,
                scanContext: recipient ? 'reverse' : 'internal',
                clamscanInstance,
                unlink: safeUnlink,
                messages: recipient ? SCAN_MESSAGES_REVERSE : SCAN_MESSAGES_FINALIZE,
                scanTimeoutMs: CLAMAV_TIMEOUT_MS,
            });
        },
    })
);
/** Late-bound: wired after onShareFilesChanged / logAudit / notify helpers exist. */
const tusShareCommitHooks: {
    onShareFileCommitted?: (info: { shareId: string; fileId: string; isRecipient: boolean }) => void | Promise<void>;
} = {};
const tusServer = createTusServer({
    pool,
    jwtSecret: JWT_SECRET,
    uploadDir: UPLOAD_DIR,
    tusDir: TUS_DIR,
    allowedOrigins: ALLOWED_ORIGINS,
    getMaxUploadBytes: async () => {
        const config = await getConfig();
        return getBytes(config.maxSizeVal || 10, config.maxSizeUnit || 'GB');
    },
    sanitizeFilename: (name) => sanitizeFilename(name),
    getUploadBlocklist: async (audience) => {
        const config = await getConfig();
        return getUploadBlocklist(config, audience);
    },
    expirationPeriodMs: DEMO_MODE ? DEMO_RETENTION_MINUTES * 60 * 1000 : 24 * 60 * 60 * 1000,
    enforceOwnerShareQuota: DEMO_MODE,
    onShareFileCommitted: (info) => tusShareCommitHooks.onShareFileCommitted?.(info),
});
// Mount TUS after rate-limiting on /api/uploads/tus paths.
let tusUploadRateLimiter: ((req: Request, res: Response, next: NextFunction) => void) | null = null;
app.use((req, res, next) => {
    if (tusUploadRateLimiter && isTusRequestUrl(req.url)) {
        return tusUploadRateLimiter(req, res, next);
    }
    return next();
});
app.use(tusMiddleware(tusServer));

app.use(express.json({ limit: '2mb' }));
// Publiek internet: JSON-body limiet tegen grote JSON-DoS; CORS staat requests zonder Origin toe (o.a. mobile/native tools).
// Overweeg voor strikt alleen-web: origin null/undefined weigeren, en trust proxy alleen als je reverse proxy correct configureert.

// --- Security: Simple In-Memory Rate Limiter ---
const createRateLimiter = (windowMs: number, max: number, message: string) => {
    const requests = new Map<string, number[]>();

    // Cleanup met beter interval management
    const cleanupInterval = setInterval(() => {
        const now = Date.now();
        const cutoff = now - windowMs;

        for (const [ip, timestamps] of requests.entries()) {
            const valid = timestamps.filter(t => t > cutoff);
            if (valid.length === 0) {
                requests.delete(ip);
            } else {
                requests.set(ip, valid);
            }
        }
    }, Math.min(windowMs, 60000)); // Max 1 minuut interval voor efficiency

    // Cleanup bij process shutdown
    process.on('SIGTERM', () => clearInterval(cleanupInterval));
    process.on('SIGINT', () => clearInterval(cleanupInterval)); // Cleanup interval gelijk aan window

    return (req: Request, res: Response, next: NextFunction) => {
        // Skip rate limiting for HEAD requests (used for PDF preview)
        if (req.method === 'HEAD') return next();
        
        const ip = getClientIP(req);
        const now = Date.now();

        let timestamps = requests.get(ip) || [];
        timestamps = timestamps.filter(t => t > now - windowMs);

        if (timestamps.length >= max) {
            return res.status(429).json({ error: message });
        }

        timestamps.push(now);
        requests.set(ip, timestamps);
        next();
    };
};

// Initialiseer limiters
const loginLimiter = createRateLimiter(15 * 60 * 1000, 5, "Too many login attempts. Please try again in 15 minutes.");
const passwordResetLimiter = createRateLimiter(60 * 60 * 1000, 3, "Too many reset requests. Please try again in 1 hour.");
// Verhoogd naar 10.000 om grote bestanden (veel chunks) toe te staan. 10.000 chunks * 50MB = 500GB max per uur.
const uploadLimiter = createRateLimiter(60 * 60 * 1000, 10000, "Upload request limit reached for this IP.");
tusUploadRateLimiter = uploadLimiter;
const downloadLimiter = createRateLimiter(60 * 60 * 1000, 100, "Too many downloads. Please try again later.");
// Dedicated generous limiter for gallery thumbnails so large photo galleries never exhaust download quota.
const thumbnailLimiter = createRateLimiter(60 * 1000, 600, "Too many thumbnail requests. Please try again shortly.");

// --- Utility Functions ---

// Simple Async Queue om CPU spikes door ZIPs te voorkomen
class AsyncQueue {
    private running = 0;
    private queue: Array<(value: unknown) => void> = [];
    constructor(private maxConcurrent: number) { }

    async wait(): Promise<void> {
        if (this.running >= this.maxConcurrent) {
            await new Promise(resolve => this.queue.push(resolve));
        }
        this.running++;
    }

    release(): void {
        this.running--;
        if (this.queue.length > 0) {
            const next = this.queue.shift();
            if (next) next(null);
        }
    }
}
// Maximaal 2 gelijktijdige zips genereren
const zipQueue = new AsyncQueue(10);

const sanitizeFilename = (name: string) => {
    if (!name) return 'unnamed_file';

    // 1. Neutralize directory traversal attempts
    let safe = name.replace(/\.\./g, '__');

    // 2. Remove leading slashes to force relative paths
    safe = safe.replace(/^\/+/, '');

    // 3. Prevent reserved names (Windows) - check the first segment
    const firstSegment = safe.split('/')[0].split('.')[0];
    if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(firstSegment)) {
        safe = '_' + safe;
    }

    // 4. Allow standard chars + forward slash (/)
    return safe.replace(/[^a-zA-Z0-9._\-\s\(\)\/]/g, '_');
};

const formatBytes = (bytes: number, decimals = 2) => {
    if (!bytes || bytes === 0) return '0 Bytes';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
};

const getTimeInMs = (val: number, unit: string) => {
    const u = (typeof unit === 'string') ? unit.toLowerCase() : 'days';
    const map: any = {
        'minute': 60000, 'minutes': 60000,
        'hour': 3600000, 'hours': 3600000,
        'day': 86400000, 'days': 86400000,
        'week': 604800000, 'weeks': 604800000,
        'month': 2592000000, 'months': 2592000000,
        'year': 31536000000, 'years': 31536000000
    };
    return val * (map[u] || 86400000);
};

const getBytes = (val: number, unit: string) => {
    const k = 1024;
    const map: any = { 'B': 1, 'KB': k, 'KiB': 1024, 'MB': k * k, 'MiB': 1024 * 1024, 'GB': k * k * k, 'GiB': 1024 * 1024 * 1024, 'TB': k * k * k * k, 'TiB': 1024 * 1024 * 1024 * 1024 };
    return val * (map[unit] || k * k * k);
};

/** Hard limits and risky flags for public demo (called from getConfig and PUT /config). */
function applyDemoSecurityPolicy(config: any): void {
    if (!DEMO_MODE) return;
    config.maxScanSizeVal = DEMO_MAX_FILE_MB;
    config.maxScanSizeUnit = 'MB';
    config.maxSizeVal = DEMO_MAX_FILE_MB;
    config.maxSizeUnit = 'MB';
    config.reverseDefaultMaxSizeVal = DEMO_MAX_FILE_MB;
    config.reverseDefaultMaxSizeUnit = 'MB';
    config.clamavMustScan = true;
    config.clamavScanInternalShares = true;
    config.ssoEnabled = false;
    config.ssoAutoRedirect = false;
    config.smtpAllowLocal = false;
    config.allowPasswordReset = false;
    config.allowPasskeys = false;
    config.allowNeverExpire = false;
    config.require2FA = false;
    config.featureWebhooks = false;
    config.allowUserPresets = false;
    const mergeBlocked = (existing: string[] | undefined) => {
        const merged = new Set<string>();
        for (const ext of DEMO_FORCE_BLOCKED_EXTENSIONS) merged.add(ext);
        for (const ext of existing || []) {
            if (typeof ext === 'string' && ext.length > 0) merged.add(ext.toLowerCase());
        }
        return Array.from(merged);
    };
    config.blockedExtensionsUser = mergeBlocked(config.blockedExtensionsUser);
    config.blockedExtensionsGuest = mergeBlocked(config.blockedExtensionsGuest);
    // Keep shareDefaults and sharePresets aligned with demo TTL & file caps (even when unconfigured in DB).
    const baseDefaults = normalizeShareDefaults(config.shareDefaults, config);
    config.shareDefaults = {
        ...baseDefaults,
        values: {
            ...baseDefaults.values,
            expirationVal: DEMO_RETENTION_MINUTES,
            expirationUnit: 'Minutes',
            reverseMaxSizeVal: DEMO_MAX_FILE_MB,
            reverseMaxSizeUnit: 'MB',
        },
    };
    const basePresets = Array.isArray(config.sharePresets) ? config.sharePresets : DEFAULT_ADMIN_PRESETS;
    config.sharePresets = basePresets.map((p: any) =>
        p && typeof p === 'object' && p.values
            ? {
                  ...p,
                  values: {
                      ...p.values,
                      expirationVal: DEMO_RETENTION_MINUTES,
                      expirationUnit: 'Minutes',
                      reverseMaxSizeVal: DEMO_MAX_FILE_MB,
                      reverseMaxSizeUnit: 'MB',
                  },
              }
            : p
    );
}

// --- Security Helpers ---

/** Validates positive 32-bit PostgreSQL SERIAL/INT4 IDs (prevents PG 22003/22P02 500s). */
const isValidPgInt4Id = (raw: unknown): boolean => {
    const s = String(raw ?? '').trim();
    if (!/^\d{1,10}$/.test(s)) return false;
    const n = Number(s);
    return Number.isSafeInteger(n) && n >= 1 && n <= 2147483647;
};

// Safe Unlink: Prevents deleting files outside allowed directories
const safeUnlink = async (filePath: string) => {
    try {
        const resolved = path.resolve(filePath);
        const allowUpload = path.resolve(UPLOAD_DIR);
        const allowTemp = path.resolve(TEMP_DIR);

        if (!isResolvedPathInsideDir(allowUpload, resolved) && !isResolvedPathInsideDir(allowTemp, resolved)) {
            console.error(`Blocked unsafe unlink: ${resolved}`);
            return;
        }
        await fs.unlink(resolved).catch(() => { });
    } catch (e) {
        // Ignore errors if file doesn't exist or other issues
    }
};

/** Declared total bytes for this upload session (POST /shares/init). */
const uploadSessionBudget = new Map<string, number>();
/** Timestamp (ms) when the upload session was initialized — used for stale-session eviction. */
const uploadSessionCreatedAt = new Map<string, number>();
/** Cumulative raw bytes received in chunk POST bodies for this share. */
const uploadSessionBytesUsed = new Map<string, number>();
/**
 * Chunk keys (`shareId:fileId:chunkIndex`) already counted toward session budget.
 * Prevents double-counting when a proxy returns 502/504 after the server already
 * accepted the chunk and the client retries the same chunk.
 */
const uploadSessionCountedChunks = new Map<string, Set<string>>();

const chunkBudgetKey = (fileId: string, chunkIndex: number) => `${fileId}:${chunkIndex}`;

const clearUploadSessionKeys = (shareId: string) => {
    uploadSessionBudget.delete(shareId);
    uploadSessionCreatedAt.delete(shareId);
    uploadSessionBytesUsed.delete(shareId);
    uploadSessionCountedChunks.delete(shareId);
};

const evictStaleUploadSessions = (maxAgeMs: number) => {
    const cutoff = Date.now() - maxAgeMs;
    for (const [sid, ts] of uploadSessionCreatedAt.entries()) {
        if (ts < cutoff) clearUploadSessionKeys(sid);
    }
};

/** Verwijdert tijdelijke `shareId_*_*.part` bestanden in TEMP_DIR. */
const unlinkTempPartFilesForShare = async (shareId: string) => {
    try {
        const dir = await fs.readdir(TEMP_DIR);
        const prefix = `${shareId}_`;
        for (const name of dir) {
            if (name.startsWith(prefix) && name.endsWith('.part')) {
                await safeUnlink(path.join(TEMP_DIR, name));
            }
        }
    } catch { /* noop */ }
};

/** Verwijdert tijdelijke `rev_<reverseShareId>_*.part` bestanden in TEMP_DIR. */
const unlinkTempPartFilesForReverseShare = async (reverseShareId: string) => {
    try {
        const dir = await fs.readdir(TEMP_DIR);
        const prefix = `rev_${reverseShareId}_`;
        for (const name of dir) {
            if (name.startsWith(prefix) && name.endsWith('.part')) {
                await safeUnlink(path.join(TEMP_DIR, name));
            }
        }
    } catch { /* noop */ }
};

/** Share chunked uploads use TEMP_DIR part files `<shareId>_...part` (not `rev_...`). */
const getShareIdsWithOpenPartFiles = async (): Promise<Set<string>> => {
    const ids = new Set<string>();
    try {
        const dir = await fs.readdir(TEMP_DIR);
        for (const name of dir) {
            if (!name.endsWith('.part') || name.startsWith('rev_')) continue;
            const idx = name.indexOf('_');
            if (idx > 0) ids.add(name.slice(0, idx));
        }
    } catch { /* noop */ }
    return ids;
};

/** Reverse guest chunked uploads use TEMP_DIR files named `rev_<reverseShareId>_...part`. */
const getReverseShareIdsWithOpenGuestParts = async (): Promise<Set<string>> => {
    const ids = new Set<string>();
    try {
        const dir = await fs.readdir(TEMP_DIR);
        for (const name of dir) {
            if (!name.startsWith('rev_') || !name.endsWith('.part')) continue;
            const rest = name.slice(4);
            const id = rest.split('_')[0];
            if (id) ids.add(id);
        }
    } catch { /* noop */ }
    return ids;
};

if (DEMO_MODE) {
    cron.schedule('*/5 * * * *', async () => {
        // Evict stale init sessions so an unfinalized share cannot permanently evade demo cleanup.
        evictStaleUploadSessions(DEMO_RETENTION_MINUTES * 60 * 1000);
        const activeShareSessions = new Set<string>([
            ...uploadSessionBudget.keys(),
            ...uploadSessionBytesUsed.keys(),
            ...uploadSessionCountedChunks.keys(),
            ...(await getShareIdsWithOpenPartFiles())
        ]);
        const reverseWithParts = await getReverseShareIdsWithOpenGuestParts();
        console.log(`[DEMO] Cleanup: removing data older than ${DEMO_RETENTION_MINUTES} minutes (skipping active upload sessions)...`);
        const client = await pool.connect();
        try {
            const res = await client.query(
                `SELECT id FROM shares WHERE created_at < NOW() - ($1::text || ' minutes')::INTERVAL`,
                [String(DEMO_RETENTION_MINUTES)]
            );
            const resReverse = await client.query(
                `SELECT id FROM reverse_shares WHERE created_at < NOW() - ($1::text || ' minutes')::INTERVAL`,
                [String(DEMO_RETENTION_MINUTES)]
            );

            const deleteFolder = async (id: string) => {
                const sharePath = path.join(UPLOAD_DIR, id);
                await fs.rm(sharePath, { recursive: true, force: true }).catch(() => { });
            };

            const deletingShareIds: string[] = [];
            for (const row of res.rows) {
                // Unified reverse shares keep guest parts under `rev_<id>_` (not in activeShareSessions).
                if (activeShareSessions.has(row.id) || reverseWithParts.has(row.id)) continue;
                deletingShareIds.push(row.id);
                cancelScheduledZipRebuild(row.id);
                await invalidatePrezip(pool, SHARE_ZIPS_DIR, 'share', row.id).catch(() => { });
                await deleteFolder(row.id);
            }
            if (deletingShareIds.length > 0) {
                const extraFiles = await client.query(
                    `SELECT storage_path FROM files WHERE share_id = ANY($1::text[]) AND storage_path IS NOT NULL`,
                    [deletingShareIds]
                );
                for (const ef of extraFiles.rows) {
                    if (ef.storage_path) await safeUnlink(ef.storage_path);
                }
            }
            for (const row of resReverse.rows) {
                if (reverseWithParts.has(row.id)) continue;
                await invalidatePrezip(pool, SHARE_ZIPS_DIR, 'reverse', row.id).catch(() => { });
                await deleteFolder(row.id);
            }

            const skipShareIds = Array.from(new Set([...activeShareSessions, ...reverseWithParts]));
            const skipReverseIds = Array.from(reverseWithParts);
            await client.query(
                `DELETE FROM shares WHERE created_at < NOW() - ($1::text || ' minutes')::INTERVAL AND NOT (id = ANY($2::text[]))`,
                [String(DEMO_RETENTION_MINUTES), skipShareIds]
            );
            await client.query(
                `DELETE FROM reverse_shares WHERE created_at < NOW() - ($1::text || ' minutes')::INTERVAL AND NOT (id = ANY($2::text[]))`,
                [String(DEMO_RETENTION_MINUTES), skipReverseIds]
            );

            const guestRes = await client.query(
                `SELECT id, storage_path FROM files 
                 WHERE created_at < NOW() - ($1::text || ' minutes')::INTERVAL 
                 AND share_id IS NULL AND reverse_share_id IS NULL`,
                [String(DEMO_RETENTION_MINUTES)]
            );
            for (const f of guestRes.rows) {
                await fs.unlink(f.storage_path).catch(() => { });
                await client.query('DELETE FROM files WHERE id = $1', [f.id]);
            }

            await pool.query(
                "DELETE FROM sso_tokens WHERE created_at < NOW() - ($1::text || ' minutes')::INTERVAL",
                [String(DEMO_RETENTION_MINUTES)]
            );
            await pool.query(
                "DELETE FROM dashboard_collections WHERE created_at < NOW() - ($1::text || ' minutes')::INTERVAL",
                [String(DEMO_RETENTION_MINUTES)]
            ).catch(() => { });
            await pool.query(
                "DELETE FROM contacts WHERE created_at < NOW() - ($1::text || ' minutes')::INTERVAL",
                [String(DEMO_RETENTION_MINUTES)]
            ).catch(() => { });
            await pool.query(
                "DELETE FROM audit_logs WHERE created_at < NOW() - ($1::text || ' minutes')::INTERVAL",
                [String(DEMO_RETENTION_MINUTES)]
            ).catch(() => { });
            await processPendingDeletions(pool, (p) => safeUnlink(p)).catch(() => { });
            await tusServer.cleanUpExpiredUploads().catch(() => { });

            console.log('[DEMO] Cleanup finished.');
        } catch (e) {
            console.error('[DEMO] Cleanup error:', e);
        } finally {
            client.release();
        }
    });
}

// --- Global Cache Variables ---
let configCache: any = null;
let configCacheTime = 0;

function invalidateConfigCache() {
    configCache = null;
    configCacheTime = 0;
}

async function getConfig() {
    // Return cache als deze jonger is dan 10 Seconds (10000ms)
    if (configCache && Date.now() - configCacheTime < 10000) {
        return configCache;
    }

    try {
        const res = await pool.query('SELECT data, setup_completed FROM config WHERE id = 1');

        const defaults = {
            appName: 'Nexo Share',
            appUrl: APP_URL, // Gebruikt nu de ENV variabele als default (indien DB leeg is)
            sessionVal: 7, sessionUnit: 'Days',
            secureCookies: false,
            shareIdLength: 12,
            maxSizeVal: 10, maxSizeUnit: 'GB',
            defaultExpirationVal: 1, defaultExpirationUnit: 'Weeks',
            maxExpirationVal: 0, maxExpirationUnit: 'Months',
            zipLevel: 5, zipNoMedia: true,
            blockedExtensionsUser: [],
            blockedExtensionsGuest: ['.exe', '.bat', '.cmd', '.sh', '.ps1', '.vbs', '.php', '.php3', '.php4', '.phtml', '.pl', '.py', '.cgi', '.jsp', '.asp', '.aspx', '.jar', '.msi', '.com', '.scr', '.hta', '.app', '.dmg', '.pkg'],
            smtpSecure: true, smtpStartTls: false,
            smtpAllowLocal: false,
            ssoAutoRedirect: false,
            ssoLogoutUrl: '',
            faviconUrl: '',
            require2FA: false,
            allowPasskeys: true,
            allowPasswordReset: true,
            maxScanSizeVal: 25, maxScanSizeUnit: 'MB',  // ClamAV default StreamMaxLength
            clamavScanInternalShares: false,
            ssoAdminGroups: [] as string[],
            appLocale: process.env.APP_LOCALE || 'en-GB',
            serverTimezone: process.env.TZ || 'UTC',
            // Fase 6 feature toggles (admin ConfigTabs)
            featureLiveShares: true,
            featureReverseEmbed: true,
            featureReadableSlugs: true,
            featureWebhooks: true,
            featurePresets: true,
            allowUserPresets: false,
            allowNeverExpire: true,
            reverseDefaultMaxSizeVal: 1,
            reverseDefaultMaxSizeUnit: 'GB',
            shareDefaults: DEFAULT_SHARE_DEFAULTS,
            sharePresets: DEFAULT_ADMIN_PRESETS,
        };

        let finalConfig: any = defaults;

        // Check if DB has data
        if (res && res.rows && res.rows.length > 0) {
            const rawData = res.rows[0].data || {};
            finalConfig = {
                ...defaults,
                ...rawData,
                setupCompleted: res.rows[0].setup_completed || false
            };
            finalConfig.shareDefaults = normalizeShareDefaults(rawData.shareDefaults, finalConfig);
            finalConfig.sharePresets = normalizeAdminPresets(rawData.sharePresets);
            finalConfig.featurePresets = rawData.featurePresets !== false;
            finalConfig.allowUserPresets = rawData.allowUserPresets === true;
        }

        if (DEMO_MODE) {
            let demoUserCount = 0;
            try {
                const ur = await pool.query('SELECT COUNT(*)::int AS c FROM users');
                demoUserCount = ur.rows[0]?.c ?? 0;
            } catch {
                demoUserCount = 0;
            }
            finalConfig = {
                ...finalConfig,
                appName: finalConfig.appName || 'Nexo Share Demo',
                appUrl: DEMO_PUBLIC_URL,
                sessionVal: 1,
                sessionUnit: 'Hours',
                secureCookies: true,
                // Keep share expiry aligned with hard cleanup TTL so demos can upload → download reliably.
                defaultExpirationVal: DEMO_RETENTION_MINUTES,
                defaultExpirationUnit: 'Minutes',
                maxExpirationVal: DEMO_RETENTION_MINUTES,
                maxExpirationUnit: 'Minutes',
                /**
                 * No users: force incomplete setup. With users: follow DB `setup_completed` so a seeded
                 * placeholder (e.g. admin@nexoshare.nl) can still run the wizard while setup_completed is false.
                 */
                setupCompleted: demoUserCount === 0 ? false : !!finalConfig.setupCompleted,
                smtpHost: '',
                smtpPort: 0,
                smtpUser: '',
                smtpPass: '',
                demoMode: true,
                demoDataRetentionMinutes: DEMO_RETENTION_MINUTES
            };
            applyDemoSecurityPolicy(finalConfig);
        }

        // Update Cache
        configCache = finalConfig;
        configCacheTime = Date.now();

        return finalConfig;
    } catch (e) {
        console.error("GetConfig Error:", e);
        throw e;
    }
}

const generateSecureId = async () => {
    const config = await getConfig();
    const len = Math.max(8, parseInt(config.shareIdLength) || 12);
    return crypto.randomBytes(Math.ceil(len / 2)).toString('hex').slice(0, len);
};

/**
 * Called after every file/folder mutation (the caller already removed the on-disk zip via invalidatePrezip).
 * Marks the cached zip stale and schedules ONE debounced rebuild. Blind-drop (allow_recipient_uploads) shares
 * and legacy reverse shares are never prezipped: markShareZipStale reports `skipped` and nothing is scheduled.
 */
const triggerPrezip = async (type: PrezipType, id: string) => {
    if (type === 'reverse') return; // legacy reverse never prezips
    const marked = await markShareZipStale(pool, id);
    if (marked.skipped) return;
    scheduleDebouncedZipRebuild(
        id,
        async (shareId) => {
            // Re-check at fire time: the share may have been deleted or switched to blind drop meanwhile.
            const row = await pool.query('SELECT allow_recipient_uploads FROM shares WHERE id = $1', [shareId]);
            if (row.rows.length === 0 || row.rows[0].allow_recipient_uploads === true) return;
            const cfg = await getConfig();
            schedulePrezip(pool, SHARE_ZIPS_DIR, 'share', shareId, {
                zipLevel: cfg.zipLevel,
                zipNoMedia: cfg.zipNoMedia,
            });
        },
        PREZIP_DEBOUNCE_MS
    );
};

/** True when the request carries a valid session JWT (Authorization bearer or `token` cookie) of the share owner. */
function requesterOwnsShare(req: any, cookies: Record<string, string>, shareUserId: unknown): boolean {
    if (shareUserId == null) return false;
    const authToken = cookies.token || req.headers?.['authorization']?.split(' ')[1];
    if (!authToken) return false;
    try {
        const user = jwt.verify(authToken, JWT_SECRET) as any;
        return user?.id != null && String(user.id) === String(shareUserId);
    } catch {
        return false;
    }
}

/** Immediate on-disk zip removal + stale marking + debounced rebuild (forward shares only). */
const onShareFilesChanged = async (id: string) => {
    await invalidatePrezip(pool, SHARE_ZIPS_DIR, 'share', id);
    await triggerPrezip('share', id);
};

/** TUS onUploadFinish → ZIP debounce + live audit. Recipient notify waits for a clean scan. */
tusShareCommitHooks.onShareFileCommitted = async ({ shareId, fileId, isRecipient }) => {
    void onShareFilesChanged(shareId).catch((e) => console.error('Zip invalidation failed:', e));
    try {
        const shareRes = await pool.query(
            `SELECT id, name, user_id, is_live, allow_recipient_uploads
             FROM shares WHERE id = $1`,
            [shareId]
        );
        const share = shareRes.rows[0];
        if (!share) return;

        if (!isRecipient && share.is_live === true) {
            await logAudit(share.user_id, 'share.live.file_added', 'share', shareId, {} as Request, {
                fileId,
                via: 'tus',
            });
        }
    } catch (e) {
        console.error('TUS share commit side-effects failed:', e);
    }
};

/** Rebuild prezip and notify owners only after ClamAV accepts a file (not for infected/failed). */
setUploadScanCompleteHandler(async ({ fileId, status, shareId, isRecipient }) => {
    if (status !== 'clean' || !shareId) return;
    if (!isRecipient) {
        void onShareFilesChanged(shareId).catch((e) =>
            console.error('Prezip refresh after clean scan failed:', e)
        );
        return;
    }
    try {
        const shareRes = await pool.query(
            `SELECT id, name, user_id, allow_recipient_uploads, webhook_url,
                    notify_first_view, notify_first_download,
                    COALESCE(notify_recipient_upload, notify_email, FALSE) AS notify_recipient_upload,
                    notify_expiry, notify_email
             FROM shares WHERE id = $1`,
            [shareId]
        );
        const share = shareRes.rows[0];
        if (!share) return;
        if (share.notify_email && !share.notify_recipient_upload) {
            share.notify_recipient_upload = true;
        }
        await dispatchShareNotification(makeNotifyDeps(), share, 'recipient_upload', {
            fileCount: 1,
            detailHtml: `<p>There is a new file uploaded via your public link <strong>${String(share.name || '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')}</strong>.</p>`,
        });
    } catch (e) {
        console.error('Recipient-upload notify after clean scan failed:', e);
    }
});

/**
 * Classic (non-TUS) finalize: files are ClamAV-scanned inline and inserted as 'clean', so they never
 * pass through the async post-processor. Strip EXIF (awaited, so no un-stripped copy is downloadable)
 * and generate thumbnails (fire-and-forget; the thumbnail route also generates lazily).
 */
async function postProcessClassicShareMedia(shareId: string, stripExif: boolean): Promise<void> {
    const res = await pool.query(`SELECT id, storage_path, original_name, mime_type FROM files WHERE share_id = $1 ORDER BY id`, [shareId]);
    const media = (res.rows as any[]).filter((r) => r.storage_path && isThumbnailableFile(r.mime_type, r.original_name));
    if (stripExif) {
        for (const r of media) {
            await processImageMedia(
                pool,
                UPLOAD_DIR,
                { id: r.id, shareId, storagePath: r.storage_path, mimeType: r.mime_type, originalName: r.original_name },
                { stripExif: true, thumbnail: false }
            );
        }
    }
    void (async () => {
        for (const r of media) {
            const thumb = await generateThumbnailWithMeta(r.storage_path, getThumbnailPath(UPLOAD_DIR, shareId, r.id)).catch(() => ({ ok: false as const }));
            if (thumb.ok) {
                await pool.query(
                    `UPDATE files SET media_width = COALESCE(media_width, $1), media_height = COALESCE(media_height, $2) WHERE id = $3`,
                    [thumb.width, thumb.height, r.id]
                ).catch(() => { });
            }
        }
    })();
}

async function computeShareEffectiveViewMode(shareId: string, viewMode: string | null | undefined) {
    if (viewMode === 'list' || viewMode === 'gallery') return viewMode;
    const r = await pool.query(`SELECT mime_type FROM files WHERE share_id = $1`, [shareId]);
    return resolveEffectiveViewMode(viewMode, r.rows);
}

/** Public/owner file list with virtual path reconstructed from share_folders. */
async function listShareFilesForClient(shareId: string) {
    const filesRes = await pool.query(
        `SELECT id, original_name, size, mime_type, folder_id, scan_status, media_width, media_height
         FROM files WHERE share_id = $1
         AND (scan_status IS NULL OR scan_status = 'clean')
         ORDER BY id`,
        [shareId]
    );
    let folders: FolderRow[] = [];
    try {
        folders = (await pool.query(
            'SELECT id, parent_folder_id, name FROM share_folders WHERE share_id = $1',
            [shareId]
        )).rows;
    } catch { /* pre-migration */ }

    return filesRes.rows.map((f: any) => {
        const virtualPath = resolveVirtualFilePath(folders, f.folder_id, f.original_name);
        return {
            id: f.id,
            original_name: virtualPath,
            size: f.size,
            mime_type: f.mime_type,
            folder_id: f.folder_id ?? null,
            width: f.media_width ?? null,
            height: f.media_height ?? null,
        };
    });
}

const escapeHtml = (unsafe: string | any) => {
    if (!unsafe || typeof unsafe !== 'string') return "";
    return unsafe.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
};

const sanitizeEmailHeader = (input: string): string => {
    if (!input) return "";
    // Verwijder newlines, carriage returns en null bytes (Email Header Injection preventie)
    return input.replace(/[\r\n\0]/g, '').substring(0, 200);
};

const cleanUrl = (url: string) => url ? url.replace(/\/$/, '') : '';

// Safe IP extraction helper
const getClientIP = (req: Request): string => {
    if (req.app.get('trust proxy')) {
        const forwarded = req.headers['x-forwarded-for'];
        if (typeof forwarded === 'string') {
            return forwarded.split(',')[0].trim();
        }
        if (Array.isArray(forwarded)) {
            return forwarded[0];
        }
    }
    return req.ip || 'unknown';
};

const isValidAppUrl = (url: string): boolean => {
    if (!url) return false;
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
};

const isValidId = (id: string): boolean => {
    if (!id || typeof id !== 'string') return false;
    // Allow only alphanumeric chars and hyphens/underscores, max length 64
    return /^[a-zA-Z0-9_\-]+$/.test(id) && id.length <= SLUG_MAX_LENGTH;
};

const isValidEmail = (email: string): boolean => {
    return validator.isEmail(email, {
        allow_utf8_local_part: false,
        require_tld: true
    });
};

const validateAndSplitEmails = (emailString: string | any): string[] => {
    if (!emailString || typeof emailString !== 'string') return [];
    const emails = emailString.split(',').map(e => e.trim()).filter(e => e.length > 0);
    return emails.filter(email => {
        if (!isValidEmail(email)) {
            console.warn(`Invalid email filtered: ${email}`);
            return false;
        }
        return true;
    });
};

// Generate readable backup codes (6 groups of 4 characters)
const generateBackupCodes = (): string[] => {
    const codes = [];
    for (let i = 0; i < 8; i++) {
        const code = crypto.randomBytes(3).toString('hex').toUpperCase().match(/.{1,4}/g)?.join('-') || '';
        codes.push(code);
    }
    return codes;
};

// Encrypt sensitive data (for TOTP secrets and backup codes)
const encryptData = (data: string): string => {
    const algorithm = 'aes-256-gcm';
    // FIX: Use random salt for each encryption
    const salt = crypto.randomBytes(16);
    const key = crypto.scryptSync(JWT_SECRET, salt, 32);
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv(algorithm, key, iv);

    let encrypted = cipher.update(data, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    const authTag = cipher.getAuthTag().toString('hex');

    // Format: salt:iv:authTag:encrypted
    return `${salt.toString('hex')}:${iv.toString('hex')}:${authTag}:${encrypted}`;
};

const decryptData = (encryptedData: string): string => {
    const algorithm = 'aes-256-gcm';
    const parts = encryptedData.split(':');

    let salt, ivHex, authTagHex, encrypted;

    if (parts.length === 4) {
        // New format: salt:iv:authTag:encrypted
        [salt, ivHex, authTagHex, encrypted] = parts;
        salt = Buffer.from(salt, 'hex');
    } else {
        throw new Error('Invalid encrypted data format');
    }

    const key = crypto.scryptSync(JWT_SECRET, salt, 32);

    const decipher = crypto.createDecipheriv(algorithm, key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));

    let decrypted = decipher.update(encrypted, 'hex', 'utf8');
    decrypted += decipher.final('utf8');

    return decrypted;
};

const isStrongPassword = (password: string): { valid: boolean; error?: string } => {
    if (!password || typeof password !== 'string') {
        return { valid: false, error: 'Password is required' };
    }
    if (password.length > 128) {
        return { valid: false, error: 'Password cannot exceed 128 characters' };
    }
    if (password.length < 8) {
        return { valid: false, error: 'Password must be at least 8 characters' };
    }
    if (!/[a-z]/.test(password)) {
        return { valid: false, error: 'Password must contain at least one lowercase letter' };
    }
    if (!/[A-Z]/.test(password)) {
        return { valid: false, error: 'Password must contain at least one uppercase letter' };
    }
    if (!/[0-9]/.test(password)) {
        return { valid: false, error: 'Password must contain at least one number' };
    }
    return { valid: true };
};

/**
 * Shared SMTP transport options. Explicit timeouts avoid flaky "Greeting never received" / ETIMEDOUT
 * on slower networks and align behaviour across Nodemailer major versions.
 */
function createSmtpTransportOptions(opts: {
    host: string;
    port: number;
    secure: boolean;
    auth: { user: string; pass: string };
}) {
    return {
        host: opts.host,
        port: opts.port,
        secure: opts.secure,
        auth: opts.auth,
        tls: {
            // Set SMTP_TLS_REJECT_UNAUTHORIZED=false only for trusted internal relays with private CAs.
            rejectUnauthorized: process.env.SMTP_TLS_REJECT_UNAUTHORIZED !== 'false',
        },
        connectionTimeout: 25_000,
        greetingTimeout: 20_000,
        socketTimeout: 60_000,
    };
}

function humanizeSmtpError(err: unknown): string {
    const e = err as { message?: string; code?: string };
    const msg = String(e?.message || err || '').toLowerCase();
    const code = String(e?.code || '');
    if (msg.includes('greeting never received') || code === 'ETIMEDOUT' || msg.includes('timeout') || msg.includes('econnrefused')) {
        return (
            'Could not complete the SMTP connection (timeout or no server greeting). Check host and port, firewall/VPN, ' +
            'and that TLS matches the port (common: port 465 with TLS on, or port 587 with TLS off for STARTTLS).'
        );
    }
    if (msg.includes('invalid login') || msg.includes('authentication failed') || msg.includes('535')) {
        return 'SMTP authentication failed. Check username and password.';
    }
    return typeof e?.message === 'string' && e.message.length > 0 ? e.message : 'Could not send email';
}

/** Returns true only when mail was actually handed to SMTP (not skipped: no SMTP, invalid address). */
async function sendEmail(to: string, subject: string, rawMessage: string, ctaLink?: string, ctaText?: string): Promise<boolean> {
    if (DEMO_MODE) {
        console.log(`[DEMO] Email not sent — To: ${to}, Subject: ${subject}`);
        return false;
    }
    const config = await getConfig();
    if (!config.smtpHost) return false;
    if (!isValidEmail(to)) {
        console.error(`Blocked email send to invalid address: ${to}`);
        return false;
    }

    const safeSubject = sanitizeEmailHeader(subject);

    try {
        const transporter = nodemailer.createTransport(
            createSmtpTransportOptions({
                host: config.smtpHost,
                port: parseInt(String(config.smtpPort), 10) || 465,
                secure: !!config.smtpSecure,
                auth: { user: config.smtpUser, pass: config.smtpPass },
            })
        );

        const appName = config.appName || 'Nexo Share';
        const safeHeaderAppName = sanitizeEmailHeader(appName);
        const baseUrl = getBaseUrl(config);
        const logoSrc = resolveEmailLogoSrc(config.logoUrl, baseUrl);

        const html = buildEmailHtml({
            appName,
            subject: safeSubject,
            bodyHtml: rawMessage,
            ctaLink,
            ctaText,
            logoSrc,
        });

        // Gebruik smtpFrom als die is ingesteld, anders smtpUser
        const fromEmail = config.smtpFrom || config.smtpUser;
        const fromHeader = fromEmail.includes('<') ? fromEmail : `"${safeHeaderAppName}" <${fromEmail}>`;
        await transporter.sendMail({ from: fromHeader, to, subject: safeSubject, html });
        return true;
    } catch (e: any) {
        // Log the SPECIFIC error to the server console so you can see it
        console.error("❌ SMTP SEND ERROR:", e.message);
        throw e; // Rethrow so the 500 triggers (but now you know why)
    }
}

function makeNotifyDeps(req?: Request): NotifyDeps {
    return {
        pool,
        sendEmail,
        demoMode: DEMO_MODE,
        logAudit: async (userId, action, resourceType, resourceId, r, details) => {
            await logAudit(userId, action, resourceType, resourceId, (r as Request) || (req as Request) || ({} as Request), details);
        },
        getBaseUrl: (r) => {
            // Use cached config.appUrl (or APP_URL env) first so Host header cannot spoof links.
            const cfg = configCache || (APP_URL ? { appUrl: APP_URL } : {});
            return getBaseUrl(cfg, (r as Request) || req);
        },
        req,
    };
}

async function processSoftExpiryNotifications(): Promise<void> {
    if (DEMO_MODE) return;
    const rows = await pool.query(
        `SELECT id, name, user_id, expires_at, webhook_url, notify_expiry, notify_first_view,
                notify_first_download, notify_recipient_upload
         FROM shares
         WHERE expires_at IS NOT NULL
           AND expires_at > NOW()
           AND expires_at <= NOW() + INTERVAL '24 hours'
           AND expiration_notified_at IS NULL
           AND COALESCE(notify_expiry, TRUE) = TRUE`
    );
    if (rows.rows.length === 0) return;

    const config = await getConfig();
    const baseUrl = getBaseUrl(config);
    const deps: NotifyDeps = {
        ...makeNotifyDeps(),
        getBaseUrl: () => baseUrl,
    };

    for (const share of rows.rows) {
        try {
            const issued = issueExtendToken();
            // Claim atomically by setting expiration_notified_at now so concurrent ticks never overwrite the token.
            const claim = await pool.query(
                `UPDATE shares
                 SET extend_token_hash = $1,
                     extend_token_expires_at = $2,
                     expiration_notified_at = NOW()
                 WHERE id = $3 AND expiration_notified_at IS NULL
                 RETURNING id`,
                [issued.tokenHash, issued.expiresAt, share.id]
            );
            if (claim.rows.length === 0) continue;

            const extendUrl = `${baseUrl}/extend/${issued.token}`;
            const when = share.expires_at ? new Date(share.expires_at).toUTCString() : 'soon';
            await dispatchShareNotification(deps, share, 'expiry_soon', {
                extendUrl,
                detailHtml: `<p>Your share <strong>${String(share.name || 'Share')
                    .replace(/&/g, '&amp;')
                    .replace(/</g, '&lt;')
                    .replace(/>/g, '&gt;')}</strong> expires on <strong>${when}</strong>.</p>
                    <p>Use the button below to extend it by 7 days. This link will not extend the share until you confirm.</p>`,
            });
            console.log(`⏳ Soft-expiry notice sent for share ${share.id}`);
        } catch (e: any) {
            console.error(`Soft-expiry notice failed for ${share.id}:`, e?.message || e);
        }
    }
}

// --- Audit Logging ---
const logAudit = async (
    userId: number | null,
    action: string,
    resourceType: string,
    resourceId: string,
    req: Request,
    details?: any
) => {
    try {
        await pool.query(
            `INSERT INTO audit_logs (user_id, action, resource_type, resource_id, ip_address, user_agent, details) 
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [userId, action, resourceType, resourceId, getClientIP(req), req.headers['user-agent'], details ? JSON.stringify(details) : null]
        );
    } catch (e) {
        console.error('Audit log error:', e);
    }
};

// --- Middleware ---

// Helper om cookies te parsen zonder externe library
const parseCookies = (request: Request) => {
    const list: any = {};
    const cookieHeader = request.headers.cookie;
    if (!cookieHeader) return list;
    cookieHeader.split(';').forEach(function (cookie) {
        let [name, ...rest] = cookie.split('=');
        name = name?.trim();
        if (!name) return;
        const value = rest.join('=').trim();
        if (!value) return;
        list[name] = decodeURIComponent(value);
    });
    return list;
};

const authenticateToken: RequestHandler = (req, res, next) => {
    // Probeer token uit HttpOnly cookie te halen, fallback naar header (voor API calls)
    const cookies = parseCookies(req);
    const token = cookies.token || req.headers['authorization']?.split(' ')[1];

    if (!token) { res.status(401).json({ error: 'Access denied' }); return; }

    jwt.verify(token, JWT_SECRET, (err: any, decoded: any) => {
        // 401 (not 403): invalid/expired session should trigger client logout; 403 is for insufficient privileges.
        if (err) { res.status(401).json({ error: 'Invalid token' }); return; }
        // Reject share-scoped / legacy JWTs that lack a numeric user id (session shape only).
        const id = decoded?.id;
        if (typeof id !== 'number' || !Number.isFinite(id)) {
            res.status(401).json({ error: 'Invalid token' });
            return;
        }
        (req as AuthRequest).user = decoded as JWTPayload;
        next();
    });
};

const requireAdmin: RequestHandler = (req, res, next) => {
    const authReq = req as AuthRequest;
    if (!authReq.user?.isAdmin) return res.status(403).json({ error: 'Admin required' });
    next();
};

const attachUploadByteMonitor = (
    req: import('express').Request,
    res: import('express').Response,
    maxBytes: number,
    maxSizeVal: number,
    maxSizeUnit: string
) => {
    let received = 0;
    const onData = (chunk: Buffer) => {
        received += chunk.length;
        if (received > maxBytes) {
            req.off('data', onData);
            req.unpipe();
            if (!res.headersSent) {
                res.status(413).json({ error: `Upload exceeded limit of ${maxSizeVal} ${maxSizeUnit}` });
            }
            req.destroy();
        }
    };
    req.on('data', onData);
    const onEnd = () => req.off('data', onData);
    res.on('finish', onEnd);
    res.on('close', onEnd);
    req.on('end', onEnd);
};

/**
 * Enforce max upload size via Content-Length + byte monitor.
 * Avoid pause→await→next without resume: that hangs multipart bodies behind
 * reverse proxies and surfaces as HTTP 504 (common on demo/guest uploads).
 */
const checkUploadLimits: RequestHandler = (req, res, next) => {
    const apply = (config: { maxSizeVal?: number; maxSizeUnit?: string }) => {
        const maxSizeVal = config.maxSizeVal || 10;
        const maxSizeUnit = config.maxSizeUnit || 'GB';
        const maxBytes = getBytes(maxSizeVal, maxSizeUnit);
        const contentLength = parseInt(req.headers['content-length'] || '0', 10);

        if (Number.isFinite(contentLength) && contentLength > maxBytes) {
            return res.status(413).json({ error: `File too large. Maximum ${maxSizeVal} ${maxSizeUnit}` });
        }

        attachUploadByteMonitor(req, res, maxBytes, maxSizeVal, maxSizeUnit);
        next();
    };

    // Warm cache: fully synchronous — no stream pause, no proxy idle timeout.
    if (configCache && Date.now() - configCacheTime < 10000) {
        return apply(configCache);
    }

    // Cold cache: pause only for the brief config fetch, then resume before multer.
    req.pause();
    getConfig()
        .then((config) => {
            const maxSizeVal = config.maxSizeVal || 10;
            const maxSizeUnit = config.maxSizeUnit || 'GB';
            const maxBytes = getBytes(maxSizeVal, maxSizeUnit);
            const contentLength = parseInt(req.headers['content-length'] || '0', 10);

            if (Number.isFinite(contentLength) && contentLength > maxBytes) {
                req.resume();
                return res.status(413).json({ error: `File too large. Maximum ${maxSizeVal} ${maxSizeUnit}` });
            }

            attachUploadByteMonitor(req, res, maxBytes, maxSizeVal, maxSizeUnit);
            req.resume();
            next();
        })
        .catch((err) => {
            req.resume();
            next(err);
        });
};

// isValidSlug / RESERVED_SLUGS live in ./lib/readableSlug (max length 64).

/** True when the slug is already used by a share, a legacy reverse share or a share id alias. */
const isSlugTaken = async (slug: string): Promise<boolean> => {
    const r = await pool.query(
        `SELECT 1 FROM shares WHERE id = $1
         UNION ALL SELECT 1 FROM reverse_shares WHERE id = $1
         UNION ALL SELECT 1 FROM share_id_aliases WHERE alias_id = $1
         LIMIT 1`,
        [slug]
    );
    return r.rows.length > 0;
};

/** Canonical share id from `shares` or `share_id_aliases` (null when unknown). */
async function resolveShareId(id: string): Promise<string | null> {
    return resolveShareIdWith(pool, id);
}

/**
 * Target of the public reverse (guest upload) API.
 * - `share`: unified share with allow_recipient_uploads (canonical id, alias resolved)
 * - `legacy`: row still in `reverse_shares` (migration not applied yet)
 * `row` is normalised: id, user_id, name, password_hash, expires_at, max_size, notify_email, thank_you_message.
 */
type ReverseTarget = { kind: 'share' | 'legacy'; id: string; row: any };

async function loadReverseTarget(db: Queryable, publicId: string): Promise<ReverseTarget | null> {
    const canonical = await resolveReverseShareId(db, publicId);
    if (canonical) {
        const r = await db.query(
            `SELECT id, user_id, name, message, password_hash, expires_at, recipient_max_total AS max_size,
                    recipient_max_file_size, notify_email, thank_you_message
             FROM shares WHERE id = $1 AND allow_recipient_uploads = TRUE`,
            [canonical]
        );
        if (r.rows.length > 0) return { kind: 'share', id: canonical, row: r.rows[0] };
    }
    const legacy = await db.query(
        `SELECT id, user_id, name, password_hash, expires_at, max_size, notify_email, thank_you_message
         FROM reverse_shares WHERE id = $1`,
        [publicId]
    );
    if (legacy.rows.length > 0) return { kind: 'legacy', id: String(legacy.rows[0].id), row: legacy.rows[0] };
    return null;
}

/** Bytes already received from recipients for a reverse target (rejected scans excluded). */
async function getReverseTargetUsage(db: Queryable, target: ReverseTarget): Promise<number> {
    const r = target.kind === 'share'
        ? await db.query(
            `SELECT COALESCE(SUM(size), 0) AS used FROM files
             WHERE share_id = $1 AND uploaded_by_recipient = TRUE
               AND COALESCE(scan_status, 'clean') NOT IN ('infected', 'failed')`,
            [target.id]
        )
        : await db.query(
            `SELECT COALESCE(SUM(size), 0) AS used FROM files
             WHERE reverse_share_id = $1
               AND COALESCE(scan_status, 'clean') NOT IN ('infected', 'failed')`,
            [target.id]
        );
    return parseInt(String(r.rows[0]?.used ?? 0), 10) || 0;
}

/** Prezip bucket for a reverse target (unified shares live in `shares`). */
const reversePrezipType = (target: ReverseTarget): PrezipType => (target.kind === 'share' ? 'share' : 'reverse');

/** Owner-scoped file lookup across unified shares and legacy reverse_shares (clean only). */
const OWNER_REVERSE_FILE_SQL = `
    SELECT f.storage_path, f.original_name FROM files f
    JOIN shares s ON f.share_id = s.id
    WHERE f.id = $1 AND s.user_id = $2 AND s.allow_recipient_uploads = TRUE
      AND (f.scan_status IS NULL OR f.scan_status = 'clean')
    UNION ALL
    SELECT f.storage_path, f.original_name FROM files f
    JOIN reverse_shares r ON f.reverse_share_id = r.id
    WHERE f.id = $1 AND r.user_id = $2
      AND (f.scan_status IS NULL OR f.scan_status = 'clean')`;

const handleUploadId: RequestHandler = async (req, res, next) => {
    const authReq = req as AuthRequest;

    // Bij multer uploads is body al geparsed, maar we moeten wel checken of het bestaat
    const customSlug = authReq.body?.customSlug;

    if (customSlug && typeof customSlug === 'string' && customSlug.trim() !== '') {
        const slug = customSlug.trim();
        if (!isValidSlug(slug)) {
            return res.status(400).json({ error: 'Link may only contain letters, numbers and hyphens.' });
        }

        // Check of slug al bestaat, TENZIJ we een bestaande share updaten
        const currentId = authReq.params.id ? getParam(authReq.params.id) : '';
        if (!currentId || currentId !== slug) {
            if (await isSlugTaken(slug)) {
                return res.status(409).json({ error: 'Link is already in use.' });
            }
        }
        authReq.uploadId = slug;
    } else if (authReq.params.id) {
        const paramId = getParam(authReq.params.id);
        if (!isValidSlug(paramId)) {
            return res.status(400).json({ error: 'Invalid ID' });
        }
        authReq.uploadId = paramId;
    } else {
        authReq.uploadId = await generateSecureId();
    }
    next();
};

// --- Virusscanner Helper ---
const scanFiles = async (files: Express.Multer.File[]) => {
    const config = await getConfig();
    for (const file of files) {
        await scanPathWithClamav({
            filePath: file.path,
            displayName: file.originalname,
            fileSizeBytes: file.size,
            config,
            demoMode: DEMO_MODE,
            scanContext: 'internal',
            clamscanInstance,
            unlink: safeUnlink,
            scanTimeoutMs: CLAMAV_TIMEOUT_MS,
        });
    }
};

const generateUploadId: RequestHandler = async (req, res, next) => {
    (req as AuthRequest).uploadId = await generateSecureId();
    next();
};

const storage = multer.diskStorage({
    destination: async (req, file, cb) => {
        const authReq = req as AuthRequest;
        const id = authReq.uploadId || await generateSecureId();
        authReq.uploadId = id;
        const safeId = path.basename(id);
        const dir = path.join(UPLOAD_DIR, safeId);
        try {
            await fs.mkdir(dir, { recursive: true });
            cb(null, dir);
        } catch (e: any) {
            cb(e, dir);
        }
    },
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname);
        cb(null, crypto.randomBytes(8).toString('hex') + ext);
    }
});
const MAIN_UPLOAD_FILE_LIMIT = DEMO_MODE ? getBytes(DEMO_MAX_FILE_MB, 'MB') : 1024 * 1024 * 1024 * 1024;
const upload = multer({
    storage,
    limits: { fileSize: MAIN_UPLOAD_FILE_LIMIT },
    fileFilter: (req, file, cb) => {
        getConfig()
            .then((config) => {
                const blocklist = getUploadBlocklist(config, 'user');
                if (blocklist.length > 0 && !checkExtension(file.originalname, blocklist)) {
                    return cb(new Error('This file type is not allowed per configuration.'));
                }
                cb(null, true);
            })
            .catch((err) => cb(err));
    },
});

// --- SYSTEM UPLOAD CONFIG ---
const systemStorage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, SYSTEM_DIR),
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname);
        const name = file.fieldname === 'logo' ? 'logo' : 'favicon';
        // Timestamp toevoegen om caching te voorkomen bij updates
        cb(null, `${name}-${Date.now()}${ext}`);
    }
});

const uploadSystem = multer({
    storage: systemStorage,
    limits: { fileSize: 50 * 1024 * 1024 }, // Max 50MB
    fileFilter: (req, file, cb) => {
        const allowedMimeTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/svg+xml', 'image/x-icon', 'image/vnd.microsoft.icon'];
        // SECURITY Check ook de extensie, niet alleen het mime-type
        const ext = path.extname(file.originalname).toLowerCase();
        const allowedExts = ['.png', '.jpg', '.jpeg', '.gif', '.svg', '.ico'];

        if (allowedMimeTypes.includes(file.mimetype) && allowedExts.includes(ext)) {
            cb(null, true);
        } else {
            cb(new Error('Only images (PNG, JPG, GIF, SVG, ICO) are allowed'));
        }
    }
});

// --- API Router Definition ---
const apiRouter = express.Router();

// --- ROUTES ---

// UPLOAD STATUS POLL (blind-drop safe)
// Returns ONLY `{ status }`. Never leaks name/path/size/listings. Any failure is a uniform 403.
apiRouter.get('/uploads/:fileId/status', uploadLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const deny = () => res.status(403).json({ error: 'Forbidden' });

    const token = verifyShareToken(extractShareToken(req.headers), JWT_SECRET);
    if (!token || token.scope !== 'upload') return deny();

    const fileId = getParam(req.params.fileId);
    if (!/^\d{1,10}$/.test(fileId)) return deny();
    const fileIdNum = Number(fileId);
    if (!Number.isSafeInteger(fileIdNum) || fileIdNum < 1 || fileIdNum > 2147483647) return deny();

    try {
        const result = await pool.query(
            `SELECT share_id, scan_status, uploaded_by_recipient, upload_token_jti FROM files WHERE id = $1`,
            [fileId]
        );
        const row = result.rows[0];
        if (!row || !canAccessUploadStatus(token, fileId, row)) return deny();

        const body: UploadStatusResponse = { status: (row.scan_status || 'clean') as ScanStatus };
        return res.json(body);
    } catch (e) {
        console.error('Upload status error:', e);
        return res.status(500).json({ error: 'Server error' });
    }
});

// AUTH - LOGIN (Met Rate Limiter & Generic Error)
apiRouter.post('/auth/login', loginLimiter, async (req, res) => {
    try {
        const { email, password } = req.body;
        const result = await pool.query('SELECT * FROM users WHERE email = $1', [email]);

        const genericError = 'Invalid account or password';

        // Timing Attack Preventie
        // Als user niet bestaat, doen we TOCH een compare tegen een dummy hash
        // zodat de responstijd altijd ongeveer gelijk is.
        if (result.rows.length === 0) {
            await Bun.password.verify(password, await getLoginTimingDummyHash());
            return res.status(401).json({ error: genericError });
        }

        const user = result.rows[0];
        const valid = await Bun.password.verify(password, result.rows[0].password_hash);
        if (!valid) return res.status(401).json({ error: genericError });

        // Check if 2FA is enabled for this user
        if (user.totp_enabled) {
            return res.json({ requires2FA: true, email: user.email });
        }

        const config = await getConfig();

        // Check if 2FA is required but not set up (only for non-SSO users)
        if (config.require2FA && !user.totp_enabled) {
            const token = jwt.sign({ id: user.id, email: user.email, isAdmin: user.is_admin }, JWT_SECRET, { expiresIn: '15m' });

            // Cookie needed so follow-up '/auth/2fa/setup' is authorized
            res.cookie('token', token, getSessionCookieOptions(config, 15 * 60 * 1000));

            return res.json({
                requiresSetup2FA: true,
                user: { id: user.id, email: user.email, name: user.name, is_admin: user.is_admin }
            });
        }

        const token = jwt.sign({ id: user.id, email: user.email, isAdmin: user.is_admin }, JWT_SECRET, { expiresIn: getTimeInMs(config.sessionVal, config.sessionUnit) / 1000 });
        await logAudit(user.id, 'login', 'user', user.id.toString(), req);

        res.cookie('token', token, getSessionCookieOptions(config, getTimeInMs(config.sessionVal, config.sessionUnit)));

        // Stuur user info terug, maar GEEN token in de body (zodat frontend het niet in localStorage zet)
        res.json({ success: true, user: { id: user.id, email: user.email, name: user.name, is_admin: user.is_admin } });
    } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// index.ts
apiRouter.post('/auth/logout', async (req, res) => {
    try {
        // 1. Haal de actuele config op, zodat we weten of secureCookies aan of uit staat
        const config = await getConfig();

        // 2. Clear de cookie met EXACT dezelfde instellingen als bij het inloggen
        const cookieOpts = getSessionCookieOptions(config, 0);
        res.clearCookie('token', {
            httpOnly: cookieOpts.httpOnly,
            secure: cookieOpts.secure,
            sameSite: cookieOpts.sameSite,
            path: cookieOpts.path,
        });

        res.json({ success: true });
    } catch (e) {
        console.error('Logout error:', e);
        res.status(500).json({ error: 'Uitloggen failed' });
    }
});

// 2FA - Verify TOTP during login
apiRouter.post('/auth/verify-2fa', loginLimiter, async (req, res) => {
    try {
        const { email, password, code } = req.body;

        const result = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
        if (result.rows.length === 0) return res.status(401).json({ error: 'Invalid credentials' });

        const user = result.rows[0];
        const validPassword = await Bun.password.verify(password, user.password_hash);
        if (!validPassword) return res.status(401).json({ error: 'Invalid credentials' });

        if (!user.totp_enabled) return res.status(400).json({ error: '2FA not enabled' });

        const secret = decryptData(user.totp_secret);

        // Check TOTP code
        const validToken = speakeasy.totp.verify({
            secret,
            encoding: 'base32',
            token: code,
            window: 2
        });

        if (!validToken) {
            // Check backup codes
            if (user.backup_codes) {
                const backupCodes = JSON.parse(decryptData(user.backup_codes));
                const hashedCode = crypto.createHash('sha256').update(code).digest('hex');
                const codeIndex = backupCodes.findIndex((c: string) => c === hashedCode);

                if (codeIndex === -1) {
                    return res.status(401).json({ error: 'Invalid code' });
                }

                // Remove used backup code
                backupCodes.splice(codeIndex, 1);
                const encryptedCodes = encryptData(JSON.stringify(backupCodes));
                await pool.query('UPDATE users SET backup_codes = $1 WHERE id = $2', [encryptedCodes, user.id]);
            } else {
                return res.status(401).json({ error: 'Invalid code' });
            }
        }

        const config = await getConfig();
        const token = jwt.sign(
            { id: user.id, email: user.email, isAdmin: user.is_admin },
            JWT_SECRET,
            { expiresIn: getTimeInMs(config.sessionVal, config.sessionUnit) / 1000 }
        );

        await logAudit(user.id, 'login_2fa', 'user', user.id.toString(), req);

        res.cookie('token', token, getSessionCookieOptions(config, getTimeInMs(config.sessionVal, config.sessionUnit)));

        res.json({ success: true, user: { id: user.id, email: user.email, name: user.name, is_admin: user.is_admin } });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Server error' });
    }
});

// 2FA - Setup (Generate Secret & QR)
apiRouter.post('/auth/2fa/setup', authenticateToken, async (req, res) => {
    try {
        const authReq = req as AuthRequest;
        const config = await getConfig();

        const secret = speakeasy.generateSecret({
            name: `${config.appName || 'Nexo Share'} (${authReq.user!.email})`,
            length: 32
        });

        const qrCode = await QRCode.toDataURL(secret.otpauth_url!);

        res.json({
            secret: secret.base32,
            qrCode,
            manualEntry: secret.base32
        });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Setup failed' });
    }
});

// 2FA - Enable (Verify and Save)
apiRouter.post('/auth/2fa/enable', authenticateToken, async (req, res) => {
    if (DEMO_MODE) return res.status(403).json({ error: 'Demo mode: 2FA setup is disabled.' });
    try {
        const authReq = req as AuthRequest;
        const { secret, code } = req.body;

        const verified = speakeasy.totp.verify({
            secret,
            encoding: 'base32',
            token: code,
            window: 2
        });

        if (!verified) {
            return res.status(400).json({ error: 'Invalid code, try again' });
        }

        // Generate backup codes
        const backupCodes = generateBackupCodes();
        const hashedCodes = backupCodes.map(code =>
            crypto.createHash('sha256').update(code).digest('hex')
        );

        const encryptedSecret = encryptData(secret);
        const encryptedBackups = encryptData(JSON.stringify(hashedCodes));

        await pool.query(
            'UPDATE users SET totp_secret = $1, totp_enabled = TRUE, backup_codes = $2 WHERE id = $3',
            [encryptedSecret, encryptedBackups, authReq.user!.id]
        );

        await logAudit(authReq.user!.id, '2fa_enabled', 'user', authReq.user!.id.toString(), req);

        res.json({ success: true, backupCodes });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Enable failed' });
    }
});

// 2FA - Disable
apiRouter.post('/auth/2fa/disable', authenticateToken, async (req, res) => {
    if (DEMO_MODE) return res.status(403).json({ error: 'Demo mode: 2FA changes are disabled.' });
    try {
        const authReq = req as AuthRequest;
        const { password } = req.body;

        const result = await pool.query('SELECT password_hash FROM users WHERE id = $1', [authReq.user!.id]);
        const valid = await Bun.password.verify(password, result.rows[0].password_hash);

        if (!valid) {
            return res.status(401).json({ error: 'Incorrect Password' });
        }

        await pool.query(
            'UPDATE users SET totp_secret = NULL, totp_enabled = FALSE, backup_codes = NULL WHERE id = $1',
            [authReq.user!.id]
        );

        await logAudit(authReq.user!.id, '2fa_disabled', 'user', authReq.user!.id.toString(), req);

        res.json({ success: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Disable failed' });
    }
});

// 2FA - Check Status
apiRouter.get('/auth/2fa/status', authenticateToken, async (req, res) => {
    try {
        const authReq = req as AuthRequest;
        const result = await pool.query(
            'SELECT totp_enabled, backup_codes FROM users WHERE id = $1',
            [authReq.user!.id]
        );

        let backupCodesRemaining = 0;
        if (result.rows[0].backup_codes) {
            const codes = JSON.parse(decryptData(result.rows[0].backup_codes));
            backupCodesRemaining = codes.length;
        }

        res.json({
            enabled: result.rows[0].totp_enabled,
            backupCodesRemaining
        });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Failed to retrieve status' });
    }
});

// 2FA - Admin Reset for User
apiRouter.post('/users/:id/2fa/reset', authenticateToken, requireAdmin, async (req, res) => {
    if (DEMO_MODE) return res.status(403).json({ error: 'Demo mode: 2FA reset is disabled.' });
    try {
        await pool.query(
            'UPDATE users SET totp_secret = NULL, totp_enabled = FALSE, backup_codes = NULL WHERE id = $1',
            [req.params.id]
        );

        const authReq = req as AuthRequest;
        await logAudit(authReq.user!.id, '2fa_admin_reset', 'user', getParam(req.params.id), req);

        res.json({ success: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Reset failed' });
    }
});

// PASSKEYS - Registration Options
apiRouter.post('/passkeys/register/options', authenticateToken, async (req, res) => {
    if (DEMO_MODE) return res.status(403).json({ error: 'Demo mode: registering passkeys is disabled.' });
    try {
        const authReq = req as AuthRequest;
        const user = await pool.query('SELECT * FROM users WHERE id = $1', [authReq.user!.id]);

        // HAAL DOMEIN UIT DATABASE CONFIG OF REQUEST HEADER
        const config = await getConfig();
        const baseUrl = getBaseUrl(config, req);
        const rpID = new URL(baseUrl).hostname; // Pakt alleen 'wetransfer.famretera.nl'

        const options = await generateRegistrationOptions({
            rpName: config.appName || 'Nexo Share',
            rpID: rpID, // Dynamisch!
            userID: new TextEncoder().encode(String(user.rows[0].id)),
            userName: user.rows[0].email,
            userDisplayName: user.rows[0].name,
            attestationType: 'none',
            authenticatorSelection: {
                residentKey: 'preferred',
                userVerification: 'preferred',
            },
        });

        req.app.locals[`challenge_${authReq.user!.id}`] = options.challenge;
        res.json(options);
    } catch (e) {
        console.error('Register Options Error:', e);
        res.status(500).json({ error: 'Options genereren failed' });
    }
});

// PASSKEYS - Verify Registration
apiRouter.post('/passkeys/register/verify', authenticateToken, async (req, res) => {
    if (DEMO_MODE) return res.status(403).json({ error: 'Demo mode: passkey setup is disabled.' });
    try {
        const authReq = req as AuthRequest;
        const { response, name } = req.body;

        // CONFIG OPHALEN
        const config = await getConfig();
        const baseUrl = getBaseUrl(config, req);
        const rpID = new URL(baseUrl).hostname;

        const expectedChallenge = req.app.locals[`challenge_${authReq.user!.id}`];

        const verification = await verifyRegistrationResponse({
            response: response as any,
            expectedChallenge,
            expectedOrigin: baseUrl, // Checkt: https://wetransfer.famretera.nl
            expectedRPID: rpID,      // Checkt: wetransfer.famretera.nl
            requireUserVerification: false,
        });

        if (verification.verified && verification.registrationInfo) {
            const { credential } = verification.registrationInfo;

            await pool.query(
                'INSERT INTO passkeys (user_id, credential_id, public_key, counter, name) VALUES ($1, $2, $3, $4, $5)',
                [
                    authReq.user!.id,
                    Buffer.from(credential.id, 'base64url').toString('base64'),
                    Buffer.from(credential.publicKey).toString('base64'),
                    credential.counter,
                    name || 'Unnamed Passkey'
                ]
            );

            delete req.app.locals[`challenge_${authReq.user!.id}`];
            await logAudit(authReq.user!.id, 'passkey_registered', 'user', authReq.user!.id.toString(), req);
            res.json({ success: true });
        } else {
            res.status(400).json({ error: 'Verification failed' });
        }
    } catch (e) {
        console.error('Register Verify Error:', e);
        res.status(500).json({ error: 'Registratie failed' });
    }
});

// PASSKEYS - List
apiRouter.get('/passkeys', authenticateToken, async (req, res) => {
    try {
        const authReq = req as AuthRequest;
        const result = await pool.query(
            'SELECT id, name, created_at FROM passkeys WHERE user_id = $1 ORDER BY created_at DESC',
            [authReq.user!.id]
        );
        res.json(result.rows);
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Retrieval failed' });
    }
});

// PASSKEYS - Delete
apiRouter.delete('/passkeys/:id', authenticateToken, async (req, res) => {
    if (DEMO_MODE) return res.status(403).json({ error: 'Demo mode: deleting passkeys is disabled.' });
    try {
        const authReq = req as AuthRequest;
        await pool.query(
            'DELETE FROM passkeys WHERE id = $1 AND user_id = $2',
            [req.params.id, authReq.user!.id]
        );

        await logAudit(authReq.user!.id, 'passkey_deleted', 'user', authReq.user!.id.toString(), req);

        res.json({ success: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Deletion failed' });
    }
});

// PASSKEYS - Authentication Options (Public)
apiRouter.post('/passkeys/auth/options', async (req, res) => {
    try {
        const config = await getConfig();
        const baseUrl = getBaseUrl(config, req);
        const rpID = new URL(baseUrl).hostname;

        const options = await generateAuthenticationOptions({
            rpID: rpID, // Dynamisch
            userVerification: 'preferred',
        });

        // Voorkom memory leak. Verwijder de challenge automatisch na 2 minuten.
        const challengeKey = `auth_challenge_${options.challenge}`;
        req.app.locals[challengeKey] = options.challenge;

        setTimeout(() => {
            if (req.app.locals[challengeKey]) delete req.app.locals[challengeKey];
        }, 120000); // 2 minuten

        res.json(options);
    } catch (e) {
        console.error('Auth Options Error:', e);
        res.status(500).json({ error: 'Options genereren failed' });
    }
});

// PASSKEYS - Verify Authentication (Public)
apiRouter.post('/passkeys/auth/verify', async (req, res) => {
    try {
        const { response, challenge } = req.body;
        const credentialID = Buffer.from(response.id, 'base64url').toString('base64');

        const passkeyResult = await pool.query(
            'SELECT p.*, u.id as user_id, u.email, u.name, u.is_admin FROM passkeys p JOIN users u ON p.user_id = u.id WHERE p.credential_id = $1',
            [credentialID]
        );

        if (passkeyResult.rows.length === 0) {
            return res.status(400).json({ error: 'Passkey not found' });
        }

        const passkey = passkeyResult.rows[0];
        const expectedChallenge = req.app.locals[`auth_challenge_${challenge}`];

        const config = await getConfig();
        const baseUrl = getBaseUrl(config, req);
        const rpID = new URL(baseUrl).hostname;

        const verification = await verifyAuthenticationResponse({
            response: response as any,
            expectedChallenge,
            expectedOrigin: baseUrl, // Dynamisch
            expectedRPID: rpID,      // Dynamisch
            requireUserVerification: false,
            credential: {
                id: Buffer.from(passkey.credential_id, 'base64').toString('base64url'),
                publicKey: Buffer.from(passkey.public_key, 'base64'),
                counter: parseInt(passkey.counter)
            }
        });

        if (verification.verified) {
            await pool.query(
                'UPDATE passkeys SET counter = $1 WHERE id = $2',
                [verification.authenticationInfo.newCounter, passkey.id]
            );

            const token = jwt.sign(
                { id: passkey.user_id, email: passkey.email, isAdmin: passkey.is_admin },
                JWT_SECRET,
                { expiresIn: getTimeInMs(config.sessionVal, config.sessionUnit) / 1000 }
            );

            delete req.app.locals[`auth_challenge_${response.response.challenge}`];

            // COOKIE ZETTEN (Net als bij SSO en Login)
            res.cookie('token', token, getSessionCookieOptions(config, getTimeInMs(config.sessionVal, config.sessionUnit)));

            res.json({
                user: { id: passkey.user_id, email: passkey.email, name: passkey.name, is_admin: passkey.is_admin }
            });
        } else {
            res.status(400).json({ error: 'Verification failed' });
        }
    } catch (e) {
        console.error('Auth Verify Error:', e);
        res.status(500).json({ error: 'Authenticatie failed' });
    }
});

// PASSWORD RESET - Request
apiRouter.post('/auth/password-reset/request', passwordResetLimiter, async (req, res) => {
    try {
        const { email } = req.body;

        const config = await getConfig();
        if (!config.allowPasswordReset) {
            return res.status(403).json({ error: 'Password reset is disabled' });
        }

        if (!config.smtpHost) {
            return res.status(503).json({ error: 'Email is not configured' });
        }

        const userResult = await pool.query('SELECT id, name FROM users WHERE LOWER(email) = LOWER($1)', [email]);

        // Always return success to prevent email enumeration
        if (userResult.rows.length === 0) {
            // Voeg een nep-vertraging toe om timing attacks te voorkomen.
            // We simuleren de tijd die het kost om een token te genereren en email te sturen.
            await new Promise(resolve => setTimeout(resolve, Math.random() * 200 + 100)); // 100-300ms delay
            return res.json({ success: true });
        }

        const user = userResult.rows[0];
        const token = crypto.randomBytes(32).toString('hex');
        const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

        await pool.query(
            'INSERT INTO password_reset_tokens (user_id, token, expires_at) VALUES ($1, $2, $3)',
            [user.id, token, expiresAt]
        );

        // Geef 'req' mee aan de functie
        const baseUrl = getBaseUrl(config, req);
        if (!baseUrl) return res.status(500).json({ error: 'Server URL is not configured' });

        const resetUrl = `${baseUrl}/reset-password?token=${token}`;

        await sendEmail(
            email,
            'Reset Password',
            `<p>Hello ${escapeHtml(user.name)},</p>
             <p>You have requested a password reset. Click the button below to proceed.</p>
             <p>This link is valid for 1 hour.</p>`,
            resetUrl,
            'Reset Password'
        );

        res.json({ success: true });
    } catch (e: any) {
        console.error('Password reset request failed:', e);
        res.status(500).json({ error: e.message || 'Request failed' });
    }
});

// PASSWORD RESET - Verify Token
apiRouter.post('/auth/password-reset/verify', async (req, res) => {
    try {
        const { token } = req.body;

        const result = await pool.query(
            'SELECT user_id, expires_at, used FROM password_reset_tokens WHERE token = $1',
            [token]
        );

        if (result.rows.length === 0 || result.rows[0].used) {
            return res.status(400).json({ error: 'Invalid or expired token' });
        }

        if (new Date() > new Date(result.rows[0].expires_at)) {
            return res.status(400).json({ error: 'Token expired' });
        }

        res.json({ valid: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Verification failed' });
    }
});

// PASSWORD RESET - Complete
apiRouter.post('/auth/password-reset/complete', async (req, res) => {
    try {
        const { token, password } = req.body;

        const passwordCheck = isStrongPassword(password);
        if (!passwordCheck.valid) {
            return res.status(400).json({ error: passwordCheck.error });
        }

        const hash = await Bun.password.hash(password);

        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const claim = await client.query(
                `UPDATE password_reset_tokens
                 SET used = TRUE
                 WHERE token = $1 AND used = FALSE AND expires_at > NOW()
                 RETURNING user_id`,
                [token]
            );
            if (claim.rows.length === 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Invalid or expired token' });
            }
            await client.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, claim.rows[0].user_id]);
            await client.query('COMMIT');
        } catch (e) {
            try { await client.query('ROLLBACK'); } catch { /* noop */ }
            throw e;
        } finally {
            client.release();
        }

        res.json({ success: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Reset failed' });
    }
});

// Check if user needs 2FA setup (for forced 2FA)
apiRouter.get('/auth/check-2fa-requirement', authenticateToken, async (req, res) => {
    try {
        const authReq = req as AuthRequest;
        const config = await getConfig();

        if (!config.require2FA) {
            return res.json({ required: false });
        }

        const result = await pool.query(
            'SELECT totp_enabled FROM users WHERE id = $1',
            [authReq.user!.id]
        );

        res.json({ required: !result.rows[0].totp_enabled });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Check failed' });
    }
});

// --- Utility Route voor ID generatie (Idee: ID Feature) ---
apiRouter.get('/utils/generate-id', authenticateToken, async (req, res) => {
    // FIX: Safely parse 'length' query parameter (string) or default to 12
    let length = 12;

    // Use URLSearchParams to avoid prototype issues
    const url = new URL(req.url, `http://${req.headers.host}`);
    const lenParam = url.searchParams.get('length');

    if (lenParam) {
        const parsed = parseInt(lenParam, 10);
        if (!isNaN(parsed)) {
            length = parsed;
        }
    }

    const safeLength = Math.min(Math.max(length, 8), 64);

    if (url.searchParams.get('style') === 'readable') {
        const cfg = await getConfig();
        if (cfg.featureReadableSlugs === false) {
            return res.status(403).json({ error: 'Readable links are disabled by the administrator.' });
        }
        try {
            for (let attempt = 0; attempt < 10; attempt++) {
                const candidate = generateReadableSlug();
                if (isValidSlug(candidate) && !(await isSlugTaken(candidate))) {
                    return res.json({ id: candidate });
                }
            }
            return res.status(503).json({ error: 'Could not generate a free readable link. Try again.' });
        } catch (e) {
            console.error(e);
            return res.status(500).json({ error: 'Generation failed' });
        }
    }

    const id = crypto.randomBytes(Math.ceil(safeLength / 2)).toString('hex').slice(0, safeLength);
    res.json({ id });
});

// Slug availability check (shares + reverse_shares + reserved). Input is normalized first.
apiRouter.get('/utils/check-slug', authenticateToken, async (req, res) => {
    try {
        const raw = typeof req.query.slug === 'string' ? req.query.slug : '';
        const slug = normalizeSlugInput(raw);
        const invalid = slugInvalidReason(slug);
        if (invalid) {
            return res.json({ slug, available: false, valid: false, reason: SLUG_REASON_MESSAGES[invalid] });
        }
        if (await isSlugTaken(slug)) {
            return res.json({ slug, available: false, valid: true, reason: SLUG_REASON_MESSAGES.taken });
        }
        res.json({ slug, available: true, valid: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Check failed' });
    }
});
apiRouter.get('/utils/qr', authenticateToken, async (req, res) => {
    try {
        const url = req.query.url as string;
        if (!url) return res.status(400).send('URL required');

        // Genereer QR als Data URL
        const qr = await QRCode.toDataURL(url, {
            margin: 1,
            color: {
                dark: '#000000',  // Zwarte blokjes
                light: '#00000000' // Transparante achtergrond
            }
        });
        res.json({ qr });
    } catch (e) {
        console.error('QR Error:', e);
        res.status(500).json({ error: 'QR Generation failed' });
    }
});

// AUTH - SSO INIT (HTTP Redirect)
apiRouter.get('/auth/sso', async (req, res) => {
    try {
        const config = await getConfig();
        if (!config.ssoEnabled) return res.status(404).send('SSO not active');

        // Validate appUrl
        if (!isValidAppUrl(config.appUrl)) {
            console.error('[SSO] Invalid appUrl configured:', config.appUrl);
            return res.status(500).send('Invalid SSO configuration');
        }

        let issuerOrigin = '';
        try {
            const issuerUrl = new URL(config.oidcIssuer);
            // Verify protocol to prevent javascript: or other harmful protocols
            if (issuerUrl.protocol !== 'http:' && issuerUrl.protocol !== 'https:') {
                throw new Error('Invalid protocol');
            }
            issuerOrigin = issuerUrl.origin;
        } catch (e) {
            console.error('[SSO] Invalid Issuer URL:', config.oidcIssuer);
            return res.status(500).send('Invalid SSO Configuration: Issuer URL must be a valid HTTP(S) URL');
        }

        const redirectUri = `${cleanUrl(config.appUrl)}/api/auth/callback`;
        const params = new URLSearchParams({
            client_id: config.oidcClientId,
            redirect_uri: redirectUri,
            response_type: 'code',
            // `groups` is needed for Authentik / many IdPs to include group membership in userinfo
            scope: 'openid profile email groups',
        });

        const targetUrl = `${issuerOrigin}/application/o/authorize/?${params.toString()}`;

        // Zet een tijdelijke cookie om CSRF te voorkomen
        res.cookie('sso_init', '1', {
            httpOnly: true,
            maxAge: 300000,
            sameSite: 'lax',
            secure: getSessionCookieOptions(config, 300000).secure,
        });

        // Validate Target URL to prevent Open Redirect
        // Validate Target URL to prevent Open Redirect
        // Strictly allow only http/https protocols using validator
        // Validate Target URL to prevent Open Redirect (Zod Strict)
        // Validate Target URL to prevent Open Redirect (Strict Whitelist)
        const isSafeUrl = (url: string) => {
            try {
                const parsed = new URL(url);
                return parsed.protocol === 'http:' || parsed.protocol === 'https:';
            } catch {
                return false;
            }
        };

        // Open Redirect Protection: MUST start with the configured trusted issuer
        if (!targetUrl.startsWith(issuerOrigin)) {
            console.error('[SSO] Redirect Target does not match trusted Issuer:', targetUrl);
            return res.status(500).send('Invalid Redirect URL: Target origin mismatch');
        }

        res.redirect(targetUrl);
    } catch (e: any) {
        console.error('[SSO] Init error:', e.message);
        res.status(500).type('text/plain').send('SSO Error: ' + e.message);
    }
});

// AUTH - SSO CALLBACK
apiRouter.get('/auth/callback', async (req, res) => {
    try {
        const { code } = req.query;
        if (!code) return res.status(400).send('No code received');

        // Check of de sso_init cookie bestaat. Zo niet -> CSRF aanval of sessie verlopen.
        const cookies = parseCookies(req);
        if (!cookies.sso_init) {
            return res.status(400).send('Invalid SSO session (CSRF detected). Try again.');
        }
        res.clearCookie('sso_init'); // Cookie opruimen

        const config = await getConfig();
        if (DEMO_MODE || !config.ssoEnabled) {
            return res.status(404).send('SSO not active');
        }

        // Validate appUrl
        if (!isValidAppUrl(config.appUrl)) {
            console.error('[SSO] Invalid appUrl configured');
            return res.status(500).send('Invalid SSO configuration');
        }

        let issuerOrigin = '';
        try { issuerOrigin = new URL(config.oidcIssuer).origin; } catch (e) { }

        const redirectUri = `${cleanUrl(config.appUrl)}/api/auth/callback`;

        const tokenParams = new URLSearchParams({
            grant_type: 'authorization_code',
            code: code as string,
            redirect_uri: redirectUri,
            client_id: config.oidcClientId,
            client_secret: config.oidcSecret,
        });

        const tokenRes = await axios.post(`${issuerOrigin}/application/o/token/`, tokenParams, {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
        });

        const { access_token } = tokenRes.data;
        const userRes = await axios.get(`${issuerOrigin}/application/o/userinfo/`, {
            headers: { Authorization: `Bearer ${access_token}` }
        });

        const userData = userRes.data;
        const email = userData.email;

        if (!email) return res.status(400).send('No email received from provider');

        let userResult = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
        let user;

        const oidcGroups = extractOidcGroups(userData as Record<string, unknown>);
        const adminResolution = resolveSsoAdminFromGroups(
            userData as Record<string, unknown>,
            config.ssoAdminGroups
        );

        if (userResult.rows.length === 0) {
            const dummyHash = await Bun.password.hash(crypto.randomBytes(16).toString('hex'));
            // Groups configured + IdP returned groups → membership. Otherwise non-admin (never auto-admin via SSO).
            const isAdmin = adminResolution.mode === 'enforce' ? adminResolution.isAdmin : false;

            const insertRes = await pool.query(
                `INSERT INTO users (email, password_hash, name, is_admin, oidc_groups, oidc_groups_synced_at)
                 VALUES ($1, $2, $3, $4, $5::jsonb, NOW()) RETURNING *`,
                [
                    email,
                    dummyHash,
                    userData.name || userData.preferred_username || 'SSO User',
                    isAdmin,
                    JSON.stringify(oidcGroups),
                ]
            );
            user = insertRes.rows[0];
        } else {
            user = userResult.rows[0];
            await pool.query(
                `UPDATE users SET oidc_groups = $1::jsonb, oidc_groups_synced_at = NOW() WHERE id = $2`,
                [JSON.stringify(oidcGroups), user.id]
            );
            user.oidc_groups = oidcGroups;
            user.oidc_groups_synced_at = new Date();

            if (adminResolution.mode === 'enforce') {
                if (user.is_admin !== adminResolution.isAdmin) {
                    await pool.query('UPDATE users SET is_admin = $1 WHERE id = $2', [
                        adminResolution.isAdmin,
                        user.id,
                    ]);
                    user.is_admin = adminResolution.isAdmin;
                }
            } else if (adminResolution.mode === 'claim_missing') {
                console.warn(
                    `[SSO] Admin groups are configured but IdP returned no groups for ${email}; leaving is_admin=${user.is_admin} unchanged`
                );
            }
            // mode === 'skip': leave is_admin unchanged
        }
        console.log(`[SSO] Groups synced for ${email}: ${oidcGroups.length} group(s)`);

        const token = jwt.sign(
            { id: user.id, email: user.email, isAdmin: user.is_admin },
            JWT_SECRET,
            { expiresIn: getTimeInMs(config.sessionVal, config.sessionUnit) / 1000 }
        );

        // Store token securely in database with nonce
        const nonce = crypto.randomUUID();
        const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes

        // Encrypt JWT in database
        const encryptedToken = encryptData(token);
        await pool.query(
            'INSERT INTO sso_tokens (nonce, token, user_data, expires_at) VALUES ($1, $2, $3, $4)',
            [nonce, encryptedToken, JSON.stringify({ id: user.id, email: user.email, name: user.name, is_admin: user.is_admin }), expiresAt]
        );

        // Cleanup expired tokens
        await pool.query('DELETE FROM sso_tokens WHERE expires_at < NOW()');

        // Open Redirect Protection (Zod Strict)
        // Open Redirect Protection (Strict Whitelist)
        const loginUrl = `${cleanUrl(config.appUrl)}/login?nonce=${nonce}`;

        // Open Redirect Protection: MUST start with the configured trusted App URL
        const trustedAppOrigin = cleanUrl(config.appUrl);
        if (!loginUrl.startsWith(trustedAppOrigin)) {
            console.error('[SSO] Login URL does not match trusted App URL:', loginUrl);
            return res.status(500).send('Invalid App URL: Origin mismatch');
        }

        res.redirect(loginUrl);

    } catch (e: any) {
        // BETERE ERROR LOGGING
        console.error('❌ SSO CALLBACK ERROR:');
        if (e.response) {
            // Error kwam terug van de SSO provider (b.v. 400 Bad Request)
            console.error(`Status: ${e.response.status}`);
            console.error('Data:', JSON.stringify(e.response.data));
        } else if (e.request) {
            // Geen antwoord ontvangen (b.v. netwerk timeout / DNS fout)
            console.error('Geen antwoord van SSO provider. Check netwerk/DNS/Docker link.');
            console.error('Error details:', e.message);
        } else {
            // Code fout
            console.error('Code Error:', e.message);
        }
        res.status(500).type('text/plain').send(`Login failed: ${e.message}`);
    }
});

// SSO Token Exchange - Exchange nonce for JWT
apiRouter.post('/auth/sso-exchange', async (req, res) => {
    try {
        const { nonce } = req.body;

        if (!nonce || typeof nonce !== 'string') {
            return res.status(400).json({ error: 'Nonce required' });
        }

        // Atomische operatie (Check & Delete in één keer)
        const result = await pool.query(
            'DELETE FROM sso_tokens WHERE nonce = $1 RETURNING token, user_data, expires_at',
            [nonce]
        );

        if (result.rows.length === 0) {
            return res.status(401).json({ error: 'Invalid or expired nonce' });
        }

        let { token, user_data, expires_at } = result.rows[0];

        // Decrypt token
        try { token = decryptData(token); } catch (e) { return res.status(500).json({ error: 'Token decryption error' }); }

        // Check expiration
        if (new Date() > new Date(expires_at)) {
            return res.status(401).json({ error: 'Nonce expired' });
        }

        // COOKIE INSTELLEN
        const config = await getConfig();

        res.cookie('token', token, getSessionCookieOptions(config, getTimeInMs(config.sessionVal, config.sessionUnit)));

        res.json({ success: true, user: user_data });
    } catch (e: any) {
        console.error('[SSO Exchange Error]:', e.message);
        res.status(500).json({ error: 'Token uitwisseling failed' });
    }
});

// CONFIG OPHALEN
apiRouter.get('/config', async (req, res) => {
    try {
        const config = await getConfig();
        const authReq = req as AuthRequest;

        const publicConfig = {
            appName: config.appName,
            logoUrl: config.logoUrl,
            faviconUrl: config.faviconUrl,
            ssoEnabled: config.ssoEnabled,
            ssoAutoRedirect: config.ssoAutoRedirect,
            ssoLogoutUrl: config.ssoLogoutUrl,
            // Upload sizing (safe for guests/non-admin; used client-side for validation & chunking)
            maxSizeVal: config.maxSizeVal,
            maxSizeUnit: config.maxSizeUnit,
            chunkSizeVal: config.chunkSizeVal,
            chunkSizeUnit: config.chunkSizeUnit,
            shareIdLength: config.shareIdLength,
            defaultExpirationVal: config.defaultExpirationVal,
            defaultExpirationUnit: config.defaultExpirationUnit,
            maxExpirationVal: config.maxExpirationVal,
            maxExpirationUnit: config.maxExpirationUnit,
            allowNeverExpire: config.allowNeverExpire !== false,
            reverseDefaultMaxSizeVal: config.reverseDefaultMaxSizeVal ?? 1,
            reverseDefaultMaxSizeUnit: config.reverseDefaultMaxSizeUnit || 'GB',
            // Feature toggles (clients hide disabled capabilities)
            // Live is always-on for outbound shares; kept true for older clients that still read the flag.
            featureLiveShares: true,
            featureReverseEmbed: config.featureReverseEmbed !== false,
            featureReadableSlugs: config.featureReadableSlugs !== false,
            featureWebhooks: config.featureWebhooks !== false,
            featurePresets: config.featurePresets !== false,
            allowUserPresets: config.allowUserPresets === true,
            // Kill-switch: DISABLE_SILURUS_PREVIEW=1 (or NEXOSHARE_DISABLE_SILURUS_PREVIEW=1) → Office preview message+download, no rebuild.
            disableSilurusPreview:
                process.env.DISABLE_SILURUS_PREVIEW === '1' ||
                process.env.NEXOSHARE_DISABLE_SILURUS_PREVIEW === '1',
            // Voeg deze regels toe zodat de login pagina weet wat mag:
            allowPasskeys: config.allowPasskeys,
            allowPasswordReset: config.allowPasswordReset,
            smtpConfigured: !!config.smtpHost, // Stuurt true/false i.p.v. de server gegevens
            appLocale: config.appLocale || 'en-GB',
            demoMode: DEMO_MODE,
            ...(DEMO_MODE ? { demoDataRetentionMinutes: DEMO_RETENTION_MINUTES, demoMaxFileMb: DEMO_MAX_FILE_MB } : {})
        };

        const authConfig = {
            ...publicConfig,
            shareDefaults: normalizeShareDefaults(config.shareDefaults, config),
            sharePresets: normalizeAdminPresets(config.sharePresets),
            clamavEnabled: !!clamscanInstance,
            clamavMustScan: isClamavScanEnforcedForApi(config),
            clamavScanInternalShares: !!config.clamavScanInternalShares || DEMO_MODE,
        };

        const cookies = parseCookies(req);
        const token = cookies.token || (authReq.headers['authorization'] && authReq.headers['authorization'].split(' ')[1]);

        if (!token) return res.json(publicConfig);

        jwt.verify(token!, JWT_SECRET!, (err: any, decoded: any) => {
            if (err || !decoded || typeof decoded.id !== 'number' || !Number.isFinite(decoded.id)) {
                return res.json(publicConfig);
            }
            if (decoded.isAdmin) {
                // VEILIGHEIDS Maskeer geheimen voordat ze naar frontend gaan
                const safeConfig = {
                    ...config,
                    demoMode: DEMO_MODE,
                    smtpConfigured: !!config.smtpHost,
                    disableSilurusPreview: publicConfig.disableSilurusPreview,
                    clamavEnabled: !!clamscanInstance,
                    clamavMustScan: isClamavScanEnforcedForApi(config),
                    clamavScanInternalShares: !!config.clamavScanInternalShares || DEMO_MODE,
                    ...(DEMO_MODE ? { demoDataRetentionMinutes: DEMO_RETENTION_MINUTES, demoMaxFileMb: DEMO_MAX_FILE_MB } : {})
                };
                if (safeConfig.smtpPass) safeConfig.smtpPass = '********';
                if (safeConfig.oidcSecret) safeConfig.oidcSecret = '********';

                res.json(safeConfig);
            } else {
                res.json(authConfig);
            }
        });
    } catch (e) { res.status(500).json({ error: 'Config error' }); }
});

// SYSTEM BRANDING UPLOAD
// Checkt: Mag dit verzoek? (Ja als setup nog niet klaar is, anders alleen Admin)
const checkConfigPermission = async (req: Request, res: Response): Promise<boolean> => {
    const config = await getConfig();
    // Setup mode only while no users exist yet — once an admin exists, require admin auth even if setupCompleted is still false.
    if (!config.setupCompleted) {
        const ur = await pool.query('SELECT COUNT(*)::int AS c FROM users');
        if ((ur.rows[0]?.c || 0) === 0) return true;
    }

    // Normale mode: Check Admin Token
    const cookies = parseCookies(req);
    const token = cookies.token || req.headers['authorization']?.split(' ')[1];
    if (!token) { res.status(401).json({ error: 'Access denied' }); return false; }
    try {
        const decoded: any = jwt.verify(token, JWT_SECRET);
        if (!decoded.isAdmin) { res.status(403).json({ error: 'Admin required' }); return false; }
        (req as AuthRequest).user = decoded;
        return true;
    } catch (e) { res.status(401).json({ error: 'Invalid token' }); return false; }
};

// SYSTEM BRANDING UPLOAD
const requireBrandingUploadPermission = async (req: Request, res: Response, next: NextFunction) => {
    if (DEMO_MODE) return res.status(403).json({ error: 'Branding upload is disabled in demo mode.' });
    if (!await checkConfigPermission(req, res)) return;
    next();
};
apiRouter.post('/config/branding', requireBrandingUploadPermission, uploadSystem.fields([{ name: 'logo', maxCount: 1 }, { name: 'favicon', maxCount: 1 }]), async (req, res) => {
    try {
        const files = req.files as { [fieldname: string]: Express.Multer.File[] };
        const currentConfig = await getConfig();

        if (files.logo && files.logo[0]) currentConfig.logoUrl = `/api/uploads/system/${files.logo[0].filename}`;
        if (files.favicon && files.favicon[0]) currentConfig.faviconUrl = `/api/uploads/system/${files.favicon[0].filename}`;

        await pool.query('UPDATE config SET data = $1 WHERE id = 1', [currentConfig]);
        invalidateConfigCache();
        res.json({ success: true, logoUrl: currentConfig.logoUrl, faviconUrl: currentConfig.faviconUrl });
    } catch (e: any) {
        console.error('Branding upload error:', e);
        res.status(500).json({ error: e.message || 'Upload failed' });
    }
});

// CONFIG Save
apiRouter.put('/config', async (req, res) => {
    if (DEMO_MODE) return res.status(403).json({ error: 'Server settings are read-only in demo mode.' });
    if (!await checkConfigPermission(req, res)) return;
    const authReq = req as AuthRequest;
    const newConfig = authReq.body;

    // Security: Validate branding URLs to prevent XSS
    for (const field of ['logoUrl', 'faviconUrl'] as const) {
        const value = newConfig[field];
        if (value && typeof value === 'string') {
            const lower = value.toLowerCase().trim();
            if (lower.startsWith('javascript:') || lower.startsWith('vbscript:') || lower.startsWith('data:')) {
                return res.status(400).json({ error: `Invalid ${field}` });
            }
        }
    }

    try {
        const currentConfig = await getConfig();

        // MERGE: Start with current config to prevent data loss of missing fields
        const finalConfig = { ...currentConfig, ...newConfig };
        // Custom accent colours removed — keep the fixed default theme only.
        delete (finalConfig as any).brandPrimary;

        // Validate & normalize share defaults and presets when provided
        if (newConfig.shareDefaults !== undefined) {
            const parsedDefaults = ShareDefaultsPolicySchema.safeParse(newConfig.shareDefaults);
            if (!parsedDefaults.success) {
                return res.status(400).json({ error: parsedDefaults.error.issues[0]?.message || 'Invalid shareDefaults' });
            }
            finalConfig.shareDefaults = normalizeShareDefaults(parsedDefaults.data);
            // Keep legacy top-level expiry/reverse defaults in sync with shareDefaults
            if (finalConfig.shareDefaults.values.expirationVal !== undefined) {
                finalConfig.defaultExpirationVal = finalConfig.shareDefaults.values.expirationVal;
            }
            if (finalConfig.shareDefaults.values.expirationUnit !== undefined) {
                finalConfig.defaultExpirationUnit = finalConfig.shareDefaults.values.expirationUnit;
            }
            if (finalConfig.shareDefaults.values.reverseMaxSizeVal !== undefined) {
                finalConfig.reverseDefaultMaxSizeVal = finalConfig.shareDefaults.values.reverseMaxSizeVal;
            }
            if (finalConfig.shareDefaults.values.reverseMaxSizeUnit !== undefined) {
                finalConfig.reverseDefaultMaxSizeUnit = finalConfig.shareDefaults.values.reverseMaxSizeUnit;
            }
        } else if (
            newConfig.defaultExpirationVal !== undefined ||
            newConfig.defaultExpirationUnit !== undefined ||
            newConfig.reverseDefaultMaxSizeVal !== undefined ||
            newConfig.reverseDefaultMaxSizeUnit !== undefined
        ) {
            const synced = normalizeShareDefaults(finalConfig.shareDefaults, finalConfig);
            if (newConfig.defaultExpirationVal !== undefined) synced.values.expirationVal = Number(newConfig.defaultExpirationVal) || 0;
            if (newConfig.defaultExpirationUnit !== undefined) synced.values.expirationUnit = newConfig.defaultExpirationUnit;
            if (newConfig.reverseDefaultMaxSizeVal !== undefined) synced.values.reverseMaxSizeVal = Math.max(1, Number(newConfig.reverseDefaultMaxSizeVal) || 1);
            if (newConfig.reverseDefaultMaxSizeUnit !== undefined) synced.values.reverseMaxSizeUnit = newConfig.reverseDefaultMaxSizeUnit;
            finalConfig.shareDefaults = synced;
        }
        if (newConfig.sharePresets !== undefined) {
            const parsedPresets = SharePresetsListSchema.safeParse(newConfig.sharePresets);
            if (!parsedPresets.success) {
                return res.status(400).json({ error: parsedPresets.error.issues[0]?.message || 'Invalid sharePresets' });
            }
            finalConfig.sharePresets = parsedPresets.data;
        }
        finalConfig.featurePresets = finalConfig.featurePresets !== false;
        finalConfig.allowUserPresets = finalConfig.allowUserPresets === true;

        // Secrets Handling: Restore if empty/masked
        if (!newConfig.smtpPass || newConfig.smtpPass === '********') {
            finalConfig.smtpPass = currentConfig.smtpPass;
        } else {
            finalConfig.smtpPass = newConfig.smtpPass;
        }

        if (!newConfig.oidcSecret || newConfig.oidcSecret === '********') {
            finalConfig.oidcSecret = currentConfig.oidcSecret;
        } else {
            finalConfig.oidcSecret = newConfig.oidcSecret;
        }

        // Ensure critical booleans are preserved/updated correctly
        finalConfig.setup_completed = currentConfig.setupCompleted; // Never allow overwrite via API

        if (DEMO_MODE) {
            applyDemoSecurityPolicy(finalConfig);
        }

        await pool.query(
            `INSERT INTO config (id, data, setup_completed) VALUES (1, $1, $2) 
             ON CONFLICT (id) DO UPDATE SET data = $1`,
            [finalConfig, currentConfig.setupCompleted || false]
        );

        invalidateConfigCache();
        res.json({ success: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Could not save config' });
    }
});

// Markeer setup als voltooid
apiRouter.post('/config/setup-complete', async (req, res) => {
    if (!await checkConfigPermission(req, res)) return;
    try {
        await pool.query('UPDATE config SET setup_completed = TRUE WHERE id = 1');
        invalidateConfigCache();
        res.json({ success: true });
    } catch (e: any) {
        console.error('Setup complete error:', e);
        res.status(500).json({ error: 'Failed to update setup status' });
    }
});

// TEST EMAIL FUNCTIE
apiRouter.post('/config/test-email', async (req, res) => {
    if (DEMO_MODE) return res.status(403).json({ error: 'Test email is disabled in demo mode.' });
    if (!await checkConfigPermission(req, res)) return;
    try {
        const { smtpHost, smtpPort, smtpUser, smtpPass, smtpSecure, testEmail, smtpFrom, smtpAllowLocal } = req.body;
        if (!testEmail || typeof testEmail !== 'string') return res.status(400).json({ error: 'No test email address provided' });

        const smtpHostStr = typeof smtpHost === 'string' ? smtpHost : '';
        const smtpUserStr = typeof smtpUser === 'string' ? smtpUser : '';
        const smtpFromStr = typeof smtpFrom === 'string' ? smtpFrom : '';
        const smtpPortNum = typeof smtpPort === 'number' && Number.isFinite(smtpPort)
            ? smtpPort
            : parseInt(typeof smtpPort === 'string' ? smtpPort : '', 10);
        if (!Number.isFinite(smtpPortNum) || smtpPortNum < 1 || smtpPortNum > 65535) {
            return res.status(400).json({ error: 'Invalid SMTP port' });
        }

        if (!smtpAllowLocal && isPrivateIP(smtpHostStr)) {
            return res.status(403).json({ error: 'Internal/Local IPs are blocked. Enable "Allow Local IPs" in settings if this is intentional.' });
        }

        let finalPass = smtpPass;
        if (!finalPass || finalPass === '********') {
            const currentConfig = await getConfig();
            finalPass = currentConfig.smtpPass;
        }

        const transporter = nodemailer.createTransport(
            createSmtpTransportOptions({
                host: smtpHostStr,
                port: smtpPortNum,
                secure: !!smtpSecure,
                auth: { user: smtpUserStr, pass: finalPass },
            })
        );

        const config = await getConfig();
        const fromAddr = smtpFromStr || smtpUserStr;
        const appName = config.appName || 'Nexo Share';
        const testSubject = `Test Email from ${appName}`;
        const baseUrl = getBaseUrl(config);
        const logoSrc = resolveEmailLogoSrc(config.logoUrl, baseUrl);
        const html = buildEmailHtml({
            appName,
            subject: testSubject,
            bodyHtml: `<p style="margin: 0 0 12px 0; color: #475569;">Your SMTP settings are correct. This message uses the same template as other Nexo Share emails.</p>`,
            logoSrc,
        });
        await transporter.sendMail({
            from: fromAddr.includes('<') ? fromAddr : `"${appName}" <${fromAddr}>`,
            to: testEmail,
            subject: testSubject,
            html,
        });
        res.json({ success: true });
    } catch (e: any) {
        console.error('Test email error:', e);
        const clientMsg = humanizeSmtpError(e);
        const raw = String(e?.message || '');
        const isAuthFail = /535|authentication failed|invalid credentials|bad username or password|invalid login/i.test(raw);
        res.status(isAuthFail ? 401 : 502).json({ error: clientMsg });
    }
});

/** Test whether the current admin would keep admin rights under proposed SSO admin groups. */
apiRouter.post('/config/test-sso-admin-groups', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const authReq = req as AuthRequest;
        const draftGroups = Array.isArray(req.body?.ssoAdminGroups)
            ? req.body.ssoAdminGroups
            : typeof req.body?.ssoAdminGroups === 'string'
              ? req.body.ssoAdminGroups.split(/[\n,]+/)
              : [];

        const userRes = await pool.query(
            'SELECT oidc_groups, oidc_groups_synced_at, is_admin, email FROM users WHERE id = $1',
            [authReq.user!.id]
        );
        if (userRes.rows.length === 0) {
            return res.status(404).json({ error: 'User not found' });
        }

        const row = userRes.rows[0];
        const synced = !!row.oidc_groups_synced_at;
        let userGroups: string[] = [];
        const raw = row.oidc_groups;
        if (Array.isArray(raw)) {
            userGroups = raw.map((g: unknown) => String(g).trim()).filter(Boolean);
        } else if (typeof raw === 'string' && raw.trim()) {
            try {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) {
                    userGroups = parsed.map((g: unknown) => String(g).trim()).filter(Boolean);
                }
            } catch {
                userGroups = [];
            }
        }

        const result = userMatchesSsoAdminGroups(userGroups, draftGroups);

        if (!result.configured) {
            return res.json({
                configured: false,
                matches: true,
                wouldRemainAdmin: true,
                synced,
                needsResync: false,
                userGroups,
                matchedGroups: [],
                message:
                    'No admin groups entered — group policy is off. Existing admin flags are left unchanged on SSO login.',
            });
        }

        if (!synced) {
            return res.json({
                configured: true,
                matches: false,
                wouldRemainAdmin: false,
                synced: false,
                needsResync: true,
                userGroups: [],
                matchedGroups: [],
                message: 'SSO group data is not synced for this session yet.',
            });
        }

        if (userGroups.length === 0) {
            return res.json({
                configured: true,
                matches: false,
                wouldRemainAdmin: true,
                synced: true,
                needsResync: false,
                userGroups: [],
                matchedGroups: [],
                message:
                    'Your last SSO login returned no groups from the IdP. Admin flags stay unchanged when the groups claim is missing. Check the OIDC groups scope / claim mapping.',
            });
        }

        return res.json({
            configured: true,
            matches: result.matches,
            wouldRemainAdmin: result.matches,
            synced: true,
            needsResync: false,
            userGroups,
            matchedGroups: result.matchedGroups,
            message: result.matches
                ? `You match admin group(s): ${result.matchedGroups.join(', ')}. Safe to save — you keep admin on next SSO login.`
                : `None of the listed names appear in your IdP groups (${userGroups.join(', ') || 'none'}). OIDC cannot tell typo from a real group you are not in — both demote you. If you save, your next SSO login removes admin rights.`,
        });
    } catch (e: any) {
        console.error('test-sso-admin-groups error:', e);
        res.status(500).json({ error: e.message || 'Test failed' });
    }
});

// USERS
apiRouter.get('/users', authenticateToken, requireAdmin, async (req, res) => {
    const result = await pool.query('SELECT id, email, name, is_admin, created_at FROM users ORDER BY id ASC');
    res.json(result.rows);
});

apiRouter.post('/users', async (req, res) => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        // Serialize first-user creation so concurrent setup cannot create multiple admins.
        await client.query('LOCK TABLE users IN EXCLUSIVE MODE');

        const countCheck = await client.query('SELECT COUNT(*) FROM users');
        const userCount = parseInt(countCheck.rows[0].count);

        if (DEMO_MODE && userCount >= DEMO_MAX_USERS) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: `Demo mode: maximum ${DEMO_MAX_USERS} user account(s) allowed.` });
        }

        if (userCount > 0) {
            // Normal flow: Check Token & Admin rights manually since we removed middleware
            const cookies = parseCookies(req);
            const token = cookies.token || req.headers['authorization']?.split(' ')[1];
            if (!token) {
                await client.query('ROLLBACK');
                return res.status(401).json({ error: 'Access denied' });
            }
            try {
                const decoded: any = jwt.verify(token, JWT_SECRET);
                if (!decoded.isAdmin) {
                    await client.query('ROLLBACK');
                    return res.status(403).json({ error: 'Admin required' });
                }
                (req as AuthRequest).user = decoded;
            } catch (e) {
                await client.query('ROLLBACK');
                return res.status(401).json({ error: 'Invalid token' });
            }
        }

        const { email, password, name, is_admin } = req.body;

        // Validate email
        if (!isValidEmail(email)) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Invalid email address' });
        }

        // Validate password strength
        const passwordCheck = isStrongPassword(password);
        if (!passwordCheck.valid) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: passwordCheck.error });
        }

        const hash = await Bun.password.hash(password);
        const effectiveIsAdmin = userCount === 0 ? true : !!is_admin;
        const result = await client.query(
            'INSERT INTO users (email, password_hash, name, is_admin) VALUES ($1, $2, $3, $4) RETURNING id',
            [email, hash, name, effectiveIsAdmin]
        );
        await client.query('COMMIT');
        await logAudit((req as AuthRequest).user?.id ?? null, 'user_created', 'user', result.rows[0].id.toString(), req, {
            email,
            is_admin: effectiveIsAdmin
        });
        res.json({ success: true });
    } catch (e) {
        try { await client.query('ROLLBACK'); } catch { /* noop */ }
        console.error(e);
        res.status(500).json({ error: 'Could not create user' });
    } finally {
        client.release();
    }
});

// --- 1. EERST de specifieke routes (Profile & Me) ---

// USER - Get Own Profile
apiRouter.get('/users/me', authenticateToken, async (req, res) => {
    try {
        const authReq = req as AuthRequest;
        const result = await pool.query(
            'SELECT id, email, name, is_admin, totp_enabled, created_at FROM users WHERE id = $1',
            [authReq.user!.id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'User not found' });
        }

        res.json(result.rows[0]);
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Profile retrieval failed' });
    }
});

// USER - Update Own Profile
apiRouter.put('/users/profile', authenticateToken, async (req, res) => {
    if (DEMO_MODE) return res.status(403).json({ error: 'Demo mode: profile changes are disabled.' });
    const authReq = req as AuthRequest;
    const { email, password, name } = authReq.body;
    const myId = authReq.user!.id;

    // Validate email
    if (!isValidEmail(email)) {
        return res.status(400).json({ error: 'Invalid email address' });
    }

    let updates = [`name = $1`, `email = $2`];
    let values = [name, email];
    let i = 3;

    if (password && typeof password === 'string' && password.trim() !== "") {
        // Require Current Password
        const { currentPassword } = authReq.body;
        if (!currentPassword) return res.status(400).json({ error: 'Current password is required to change.' });

        const userRes = await pool.query('SELECT password_hash FROM users WHERE id = $1', [myId]);
        const valid = await Bun.password.verify(currentPassword, userRes.rows[0].password_hash);
        if (!valid) return res.status(401).json({ error: 'Current password is wrong' });

        // Validate password strength
        const passwordCheck = isStrongPassword(password);
        if (!passwordCheck.valid) {
            return res.status(400).json({ error: passwordCheck.error });
        }

        const hash = await Bun.password.hash(password);
        updates.push(`password_hash = $${i}`);
        values.push(hash);
        i++;
    }

    values.push(myId);

    try {
        // Nu klopt de nummering: $1, $2, ($3 Optional), en ID is de laatste
        await pool.query(`UPDATE users SET ${updates.join(', ')} WHERE id = $${i}`, values);

        // Ververs het JWT Cookie met de nieuwe gegevens
        const config = await getConfig();
        const userRes = await pool.query('SELECT id, email, name, is_admin FROM users WHERE id = $1', [myId]);
        const updatedUser = userRes.rows[0];

        const token = jwt.sign(
            { id: updatedUser.id, email: updatedUser.email, isAdmin: updatedUser.is_admin },
            JWT_SECRET,
            { expiresIn: getTimeInMs(config.sessionVal, config.sessionUnit) / 1000 }
        );

        res.cookie('token', token, getSessionCookieOptions(config, getTimeInMs(config.sessionVal, config.sessionUnit)));

        res.json({ success: true, user: updatedUser });
    } catch (e: any) {
        if (e.code === '23505') {
            return res.status(409).json({ error: 'This email address is already in use.' });
        }
        console.error(e);
        res.status(500).json({ error: 'Server error' });
    }
});

// USER - Delete Own Account
apiRouter.delete('/users/me/delete', authenticateToken, async (req, res) => {
    if (DEMO_MODE) return res.status(403).json({ error: 'Demo mode: account deletion is disabled.' });
    try {
        const authReq = req as AuthRequest;
        const { password } = req.body;

        // Verify password
        const result = await pool.query('SELECT password_hash FROM users WHERE id = $1', [authReq.user!.id]);
        const valid = await Bun.password.verify(password, result.rows[0].password_hash);

        if (!valid) {
            return res.status(401).json({ error: 'Incorrect Password' });
        }

        await logAudit(authReq.user!.id, 'self_delete', 'user', authReq.user!.id.toString(), req);
        await pool.query('DELETE FROM users WHERE id = $1', [authReq.user!.id]);

        res.json({ success: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Deletion failed' });
    }
});

// --- 2. DAARNA pas de generieke routes met :id (Admin Routes) ---

// ADMIN - Update User
apiRouter.put('/users/:id', authenticateToken, requireAdmin, async (req, res) => {
    if (DEMO_MODE) return res.status(403).json({ error: 'Demo mode: modifying users is disabled.' });
    const authReq = req as AuthRequest;
    const { email, password, name, is_admin } = authReq.body;
    const targetId = getParam(authReq.params.id);

    // Voorkom dat een admin zichzelf degradeert
    if (parseInt(targetId) === authReq.user!.id && is_admin === false) {
        return res.status(403).json({ error: 'You cannot remove your own admin privileges.' });
    }

    // Validate email
    if (!isValidEmail(email)) {
        return res.status(400).json({ error: 'Invalid email address' });
    }

    let updates = [`name = $1`, `email = $2`, `is_admin = $3`];
    let values = [name, email, is_admin];
    let i = 4;

    if (password && typeof password === 'string' && password.trim() !== "") {
        const passwordCheck = isStrongPassword(password);
        if (!passwordCheck.valid) {
            return res.status(400).json({ error: passwordCheck.error });
        }

        const hash = await Bun.password.hash(password);
        updates.push(`password_hash = $${i}`);
        values.push(hash);
        i++;
    }

    values.push(targetId);

    try {
        await pool.query(`UPDATE users SET ${updates.join(', ')} WHERE id = $${i}`, values);
        res.json({ success: true });
    } catch (e: any) {
        if (e.code === '23505') {
            return res.status(409).json({ error: 'This email address is already in use.' });
        }
        console.error(e);
        res.status(500).json({ error: 'Server error' });
    }
});

// ADMIN - Delete User
apiRouter.delete('/users/:id', authenticateToken, requireAdmin, async (req, res) => {
    if (DEMO_MODE) return res.status(403).json({ error: 'Demo mode: deleting users is disabled.' });
    const userId = getParam(req.params.id);
    const authReq = req as AuthRequest;

    // Prevent self-delete via admin panel
    if (authReq.user!.id === parseInt(userId)) {
        return res.status(403).json({ error: 'Use profile options to delete yourself.' });
    }

    try {
        // 1. Haal alle shares van deze gebruiker op
        const userShares = await pool.query('SELECT id FROM shares WHERE user_id = $1', [userId]);

        // 2. Verwijder fysieke mappen van deze shares
        for (const row of userShares.rows) {
            await fs.rm(path.join(UPLOAD_DIR, row.id), { recursive: true, force: true }).catch(() => { });
        }

        // 3. Verwijder gebruiker (Cascade zou shares/files uit DB moeten halen als FK goed staat, 
        // maar voor de zekerheid doen we shares expliciet als je schema geen cascade heeft)
        await pool.query('DELETE FROM shares WHERE user_id = $1', [userId]);
        await pool.query('DELETE FROM reverse_shares WHERE user_id = $1', [userId]); // Ook reverse shares!
        await pool.query('DELETE FROM users WHERE id = $1', [userId]);

        await logAudit(authReq.user!.id, 'user_deleted', 'user', userId, req);
        res.json({ success: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Server error while deleting user' });
    }
});

apiRouter.get('/contacts', authenticateToken, async (req, res) => {
    const authReq = req as AuthRequest;
    const result = await pool.query('SELECT * FROM contacts WHERE user_id = $1 ORDER BY email ASC', [authReq.user!.id]);
    res.json(result.rows);
});
apiRouter.delete('/contacts/:id', authenticateToken, async (req, res) => {
    const authReq = req as AuthRequest;
    await pool.query('DELETE FROM contacts WHERE id = $1 AND user_id = $2', [authReq.params.id, authReq.user!.id]);
    res.json({ success: true });
});

// USER PERSONAL PRESETS (only editable when admin enables featurePresets & allowUserPresets)
apiRouter.get('/users/me/presets', authenticateToken, async (req, res) => {
    const authReq = req as AuthRequest;
    try {
        const config = await getConfig();
        const r = await pool.query('SELECT presets FROM users WHERE id = $1', [authReq.user!.id]);
        const presets = normalizeUserPresets(r.rows[0]?.presets);
        res.json({
            presets,
            featurePresets: config.featurePresets !== false,
            allowUserPresets: config.allowUserPresets === true,
        });
    } catch (e: any) {
        console.error('Get user presets failed:', e);
        res.status(500).json({ error: 'Could not load presets' });
    }
});

apiRouter.put('/users/me/presets', authenticateToken, async (req, res) => {
    const authReq = req as AuthRequest;
    try {
        const config = await getConfig();
        if (DEMO_MODE) return res.status(403).json({ error: 'Disabled in demo mode.' });
        if (config.featurePresets === false || config.allowUserPresets !== true) {
            return res.status(403).json({ error: 'Personal presets are disabled by the administrator.' });
        }
        const parsed = SharePresetsListSchema.safeParse(req.body?.presets);
        if (!parsed.success) {
            return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid presets payload' });
        }
        const clean = normalizeUserPresets(parsed.data);
        await pool.query('UPDATE users SET presets = $1::jsonb WHERE id = $2', [JSON.stringify(clean), authReq.user!.id]);
        res.json({ success: true, presets: clean });
    } catch (e: any) {
        console.error('Save user presets failed:', e);
        res.status(500).json({ error: 'Could not save presets' });
    }
});

// CHUNKED UPLOAD ROUTES

// STAP 1: Initialiseer de upload (Metadata Save)
apiRouter.post('/shares/init', authenticateToken, uploadLimiter, handleUploadId, async (req, res) => {
    const client = await pool.connect();
    const authReq = req as AuthRequest;
    try {
        const { name, expirationVal, expirationUnit, recipients, message, password, maxDownloads, presetId } = authReq.body;
        const shareId = authReq.uploadId!;

        const config = await getConfig();
        const globalPolicy = normalizeShareDefaults(config.shareDefaults, config);
        const adminPresets = config.featurePresets !== false ? normalizeAdminPresets(config.sharePresets) : [];
        const activeAdminPreset = typeof presetId === 'string'
            ? adminPresets.find((p) => p.id === presetId && p.enabled !== false && p.kind === 'share') || null
            : null;
        const effectivePolicy = resolveEffectiveSharePolicy(globalPolicy, activeAdminPreset);

        if (effectivePolicy.locked.has('requirePassword') && effectivePolicy.values.requirePassword && (!password || !String(password).trim())) {
            return res.status(400).json({ error: 'A password is required for this share by policy.' });
        }
        const passwordHash = password ? await Bun.password.hash(password) : null;

        const maxShareBytes = getBytes(config.maxSizeVal || 10, config.maxSizeUnit || 'GB');
        const rawTotal = (authReq.body as any).totalUploadBytes;
        let totalUploadBytes: number;
        if (rawTotal === undefined || rawTotal === null || rawTotal === '') {
            totalUploadBytes = maxShareBytes; // legacy clients: geen sessie-totaal; server gebruikt max
        } else {
            totalUploadBytes = typeof rawTotal === 'number' && Number.isFinite(rawTotal)
                ? rawTotal
                : parseInt(String(rawTotal), 10);
            if (!Number.isFinite(totalUploadBytes) || totalUploadBytes < 0) {
                return res.status(400).json({ error: 'Invalid totalUploadBytes' });
            }
        }
        if (totalUploadBytes > maxShareBytes) {
            return res.status(413).json({ error: 'Total upload exceeds maximum share size.' });
        }

        const rawFileNames = (authReq.body as { fileNames?: unknown }).fileNames;
        if (rawFileNames !== undefined && rawFileNames !== null) {
            if (!Array.isArray(rawFileNames)) {
                return res.status(400).json({ error: 'fileNames must be an array of strings' });
            }
            try {
                assertUploadFileNamesAllowed(
                    rawFileNames.map((n) => String(n)),
                    config,
                    'user'
                );
            } catch (e: any) {
                return res.status(400).json({ error: e.message || 'File type not allowed' });
            }
        }

        let expiresAt = null;

        // 1. Resolve expiration (enforcing admin/preset lock when set)
        let unit = expirationUnit || effectivePolicy.values.expirationUnit || config.defaultExpirationUnit;
        let val: number;
        if (effectivePolicy.locked.has('expiration')) {
            val = Number(effectivePolicy.values.expirationVal ?? config.defaultExpirationVal ?? 1);
            unit = effectivePolicy.values.expirationUnit || config.defaultExpirationUnit || 'Weeks';
        } else if (expirationVal !== undefined && expirationVal !== null && expirationVal !== '') {
            val = parseInt(expirationVal);
            if (isNaN(val)) val = 0;
        } else {
            val = Number(effectivePolicy.values.expirationVal ?? config.defaultExpirationVal ?? 1);
        }

        // Check Max Expiration Limiet (als die is ingesteld op > 0)
        if (config.maxExpirationVal > 0) {
            if (val <= 0 && (DEMO_MODE || config.allowNeverExpire === false)) {
                val = config.maxExpirationVal;
                unit = config.maxExpirationUnit;
            } else if (val > 0) {
                const reqMs = getTimeInMs(val, unit);
                const maxMs = getTimeInMs(config.maxExpirationVal, config.maxExpirationUnit);
                if (reqMs > maxMs) {
                    val = config.maxExpirationVal;
                    unit = config.maxExpirationUnit;
                }
            }
        }

        // Als val > 0, bereken de datum. Zo niet (0), dan verloopt hij nooit.
        if (val > 0) {
            const candidate = new Date(Date.now() + getTimeInMs(val, unit));
            if (!Number.isFinite(candidate.getTime())) {
                return res.status(400).json({ error: 'Invalid expiration duration.' });
            }
            expiresAt = candidate;
        }

        try {
            const body = authReq.body as any;
            const bool = (v: unknown) => v === true || v === 'true';
            // Outbound shares are always mutable for the owner (is_live). Reverse/blind-drop stays non-live (mutex).
            let allowRecipientUploads = bool(body.allow_recipient_uploads);
            let isLive = !allowRecipientUploads;
            if (allowRecipientUploads && config.featureReverseEmbed === false) {
                return res.status(403).json({ error: 'Recipient upload / reverse shares are disabled by the administrator.' });
            }
            if (isLive && allowRecipientUploads) {
                return res.status(400).json({ error: 'A share cannot be both live and accept recipient uploads.' });
            }
            if (expiresAt === null && (DEMO_MODE || config.allowNeverExpire === false)) {
                return res.status(400).json({ error: 'Never-expire shares are disabled. Set an expiry.' });
            }
            const stripExif = effectivePolicy.locked.has('strip_exif')
                ? effectivePolicy.values.strip_exif === true
                : bool(body.strip_exif);
            const rawViewMode = effectivePolicy.locked.has('view_mode')
                ? (effectivePolicy.values.view_mode || 'auto')
                : (typeof body.view_mode === 'string' ? body.view_mode : (effectivePolicy.values.view_mode || 'auto'));
            const viewMode = ['auto', 'list', 'gallery'].includes(rawViewMode) ? rawViewMode : 'auto';
            const finalMaxDownloads = effectivePolicy.locked.has('maxDownloads')
                ? (effectivePolicy.values.maxDownloads && effectivePolicy.values.maxDownloads > 0 ? effectivePolicy.values.maxDownloads : null)
                : (maxDownloads && Number(maxDownloads) > 0 ? Number(maxDownloads) : null);
            const finalMessage = effectivePolicy.locked.has('message')
                ? (effectivePolicy.values.message || null)
                : (message || null);
            let webhookUrl =
                typeof body.webhook_url === 'string' && body.webhook_url.trim()
                    ? body.webhook_url.trim().slice(0, 2048)
                    : null;
            if (webhookUrl && (DEMO_MODE || config.featureWebhooks === false)) {
                return res.status(403).json({ error: DEMO_MODE ? 'Webhooks are disabled in demo mode.' : 'Webhooks are disabled by the administrator.' });
            }
            if (webhookUrl) {
                try {
                    const u = new URL(webhookUrl);
                    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
                        return res.status(400).json({ error: 'Webhook URL must be http or https' });
                    }
                    if (u.username || u.password) {
                        return res.status(400).json({ error: 'Webhook URL must not include credentials' });
                    }
                    // Early reject obvious loopback/private hosts unless allowlisted (full anti-rebinding runs at dispatch).
                    const allow = parseWebhookAllowlist(process.env.WEBHOOK_ALLOWLIST);
                    const hostLower = u.hostname.toLowerCase();
                    const hostAllowlisted = allow.length > 0 && allow.includes(hostLower);
                    if (allow.length > 0 && !hostAllowlisted) {
                        return res.status(400).json({ error: 'Webhook host is not in WEBHOOK_ALLOWLIST' });
                    }
                    if (
                        !hostAllowlisted &&
                        (hostLower === 'localhost' || hostLower.endsWith('.localhost') || looksLikeIpLiteral(hostLower)) &&
                        isBlockedWebhookIp(hostLower)
                    ) {
                        return res.status(400).json({ error: 'Webhook target points to a private or blocked address' });
                    }
                } catch {
                    return res.status(400).json({ error: 'Invalid webhook URL' });
                }
            }
            const demoRecipientCap = DEMO_MODE ? getBytes(DEMO_MAX_FILE_MB, 'MB') : null;
            const recipientMaxTotal = allowRecipientUploads
                ? (demoRecipientCap ?? getBytes(config.reverseDefaultMaxSizeVal || config.maxSizeVal || 10, config.reverseDefaultMaxSizeUnit || config.maxSizeUnit || 'GB'))
                : null;
            const recipientMaxFileSize = allowRecipientUploads && demoRecipientCap ? demoRecipientCap : null;
            const notifyFirstView = effectivePolicy.locked.has('notify_first_view')
                ? effectivePolicy.values.notify_first_view === true
                : bool(body.notify_first_view);
            const notifyFirstDownload = effectivePolicy.locked.has('notify_first_download')
                ? effectivePolicy.values.notify_first_download === true
                : bool(body.notify_first_download);
            const notifyRecipientUpload = effectivePolicy.locked.has('notify_recipient_upload')
                ? effectivePolicy.values.notify_recipient_upload === true
                : bool(body.notify_recipient_upload);
            const notifyExpiry = effectivePolicy.locked.has('notify_expiry')
                ? effectivePolicy.values.notify_expiry !== false
                : (body.notify_expiry === false || body.notify_expiry === 'false' ? false : true);

            await client.query(
                `INSERT INTO shares (
                    id, user_id, name, password_hash, expires_at, recipients, message, max_downloads,
                    is_live, allow_recipient_uploads, strip_exif, view_mode, webhook_url,
                    notify_first_view, notify_first_download, notify_recipient_upload, notify_expiry,
                    notify_email, zip_status, recipient_max_total, recipient_max_file_size
                 ) VALUES (
                    $1,$2,$3,$4,$5,$6,$7,$8,
                    $9,$10,$11,$12,$13,
                    $14,$15,$16,$17,
                    $18,$19,$20,$21
                 )`,
                [
                    shareId, authReq.user!.id, name || 'Share', passwordHash, expiresAt, recipients, finalMessage, finalMaxDownloads,
                    isLive, allowRecipientUploads, stripExif, viewMode, webhookUrl,
                    notifyFirstView, notifyFirstDownload, notifyRecipientUpload, notifyExpiry,
                    notifyRecipientUpload, 'none', recipientMaxTotal, recipientMaxFileSize,
                ]
            );
        } catch (err: any) {
            // Check voor Postgres Unique Violation error code (23505)
            if (err.code === '23505') {
                return res.status(409).json({ error: 'This ID/Link is already in use. Please try another.' });
            }
            throw err;
        }

        // Maak alvast de map aan
        const shareDir = path.join(UPLOAD_DIR, shareId);
        await fs.mkdir(shareDir, { recursive: true });

        evictStaleUploadSessions(DEMO_MODE ? DEMO_RETENTION_MINUTES * 60 * 1000 : 6 * 60 * 60 * 1000);
        clearUploadSessionKeys(shareId);
        uploadSessionBudget.set(shareId, totalUploadBytes);
        uploadSessionCreatedAt.set(shareId, Date.now());
        uploadSessionBytesUsed.set(shareId, 0);

        res.json({ success: true, shareId });
    } catch (e: any) {
        console.error('Init failed:', e);
        res.status(500).json({ error: e.message || 'Initialization failed' });
    } finally {
        client.release();
    }
});

// Legacy chunk multer storage removed (TUS-only uploads).

apiRouter.post('/shares/:id/chunk', authenticateToken, uploadLimiter, (_req, res) => {
  res.status(410).json({ error: 'Legacy upload endpoint removed; use TUS /api/uploads/tus' });
});

// STAP 3: Finalize (Verplaatsen, Scannen, Database, Email)
apiRouter.post('/shares/:id/finalize', authenticateToken, uploadLimiter, async (req, res) => {
    const id = getParam(req.params.id);
    const authReq = req as AuthRequest;

    // Security: Validate ID format
    if (!isValidId(id)) return res.status(400).json({ error: 'Invalid Share ID format' });

    const { files, tusComplete } = req.body;
    const ownerRes = await pool.query('SELECT user_id FROM shares WHERE id = $1', [id]);
    const ownership = evaluateShareOwnership(ownerRes.rows[0], authReq.user!.id);
    if (!ownership.ok) return res.status(ownership.status).json({ error: ownership.error });

    // TUS path: files already inserted by onUploadFinish — only notify + prezip.
    if (tusComplete === true) {
        const config = await getConfig();
        const countRes = await pool.query(
            `SELECT COUNT(*)::int AS c FROM files
             WHERE share_id = $1 AND COALESCE(scan_status, 'clean') NOT IN ('infected', 'failed')`,
            [id]
        );
        const fileCount = countRes.rows[0]?.c || 0;
        if (fileCount === 0) {
            clearUploadSessionKeys(id);
            await pool.query('DELETE FROM shares WHERE id = $1 AND user_id = $2', [id, authReq.user!.id]);
            await fs.rm(path.join(UPLOAD_DIR, String(id)), { recursive: true, force: true }).catch(() => { });
            return res.json({ success: true, empty: true, shareUrl: null });
        }

        const shareRes = await pool.query('SELECT * FROM shares WHERE id = $1', [id]);
        const share = shareRes.rows[0];
        let recipientsNotified = false;
        if (share?.recipients) {
            try {
                const list = validateAndSplitEmails(share.recipients);
                const baseUrl = getBaseUrl(config, req);
                const url = `${baseUrl}/s/${id}`;
                for (const email of list) {
                    if (!DEMO_MODE) {
                        await pool.query(`INSERT INTO contacts (user_id, email) VALUES ($1, $2) ON CONFLICT (user_id, email) DO NOTHING`, [authReq.user!.id, email]);
                    }
                    const sent = await sendEmail(email, 'Files received',
                        `<p><strong>${escapeHtml(authReq.user!.email)}</strong> shared files with you.</p>
                        <div class="message-box" style="${EMAIL_MESSAGE_BOX_STYLE}">
                        ${share.message ? escapeHtml(share.message).replace(/\n/g, '<br>') : 'No message was added.'}
                        </div>`, url, 'Download Files');
                    if (sent) recipientsNotified = true;
                }
            } catch (mailErr) { console.error('Email failed:', mailErr); }
        }

        clearUploadSessionKeys(id);
        await logAudit(authReq.user!.id, 'share_created', 'share', id, req, { fileCount, via: 'tus' });
        // Per-file share.live.file_added + ZIP debounce already ran in TUS onUploadFinish.
        void onShareFilesChanged(id).catch((e) => console.error('Zip invalidation failed:', e));
        return res.json({
            success: true,
            shareUrl: `${config.appUrl || 'http://localhost:5173'}/s/${id}`,
            recipientsNotified,
            effectiveViewMode: await computeShareEffectiveViewMode(id, share?.view_mode),
            tusComplete: true,
        });
    }

    // Empty cancel still supported without classic chunk merge.
    if (Array.isArray(files) && files.length === 0) {
        clearUploadSessionKeys(id);
        await pool.query('DELETE FROM shares WHERE id = $1 AND user_id = $2', [id, authReq.user!.id]);
        return res.json({ success: true, empty: true, shareUrl: null });
    }
    return res.status(410).json({ error: 'Legacy finalize removed; use TUS then { tusComplete: true }' });
});

const verifyShareOwnershipForPut = async (req: Request, res: Response, next: NextFunction) => {
    const authReq = req as AuthRequest;
    const currentId = String(authReq.params.id || '');
    if (!isValidId(currentId)) return res.status(400).json({ error: 'Invalid Share ID format' });
    try {
        const ownerRes = await pool.query('SELECT user_id, is_live, allow_recipient_uploads FROM shares WHERE id = $1', [currentId]);
        const ownership = evaluateShareOwnership(ownerRes.rows[0], authReq.user!.id);
        if (!ownership.ok) return res.status(ownership.status).json({ error: ownership.error });
        authReq.uploadId = currentId;
        next();
    } catch (e) {
        console.error('Share ownership check error:', e);
        return res.status(500).json({ error: 'Server error' });
    }
};

apiRouter.put('/shares/:id', authenticateToken, uploadLimiter, verifyShareOwnershipForPut, checkUploadLimits, upload.array('files'), handleUploadId, async (req, res) => {
    const client = await pool.connect();
    const authReq = req as AuthRequest;
    const unlinkUploaded = async () => {
        if (authReq.files && Array.isArray(authReq.files)) {
            for (const f of authReq.files as Express.Multer.File[]) {
                await safeUnlink(f.path);
            }
        }
    };
    let committed = false;
    let renamedDirFrom: string | null = null;
    let renamedDirTo: string | null = null;
    try {
        const { name, password, customSlug, remove_password } = authReq.body;
        const currentId = getParam(authReq.params.id);

        const ownerRes = await client.query('SELECT user_id, is_live, allow_recipient_uploads, strip_exif FROM shares WHERE id = $1', [currentId]);
        const ownership = evaluateShareOwnership(ownerRes.rows[0], authReq.user!.id);
        if (!ownership.ok) {
            await unlinkUploaded();
            return res.status(ownership.status).json({ error: ownership.error });
        }
        // Backward compatible: owners keep editing non-live shares (My Shares); live shares simply stay fresh.
        assertLiveOrDraft(ownerRes.rows[0], { allowDraft: true });

        const cfg = await getConfig();
        const globalDefaults = normalizeShareDefaults(cfg.shareDefaults, cfg);
        const globalLocked = new Set(globalDefaults.lockedFields);

        // Enforce DEMO_MODE cumulative share quota when adding files via PUT.
        if (DEMO_MODE && authReq.files && (authReq.files as Express.Multer.File[]).length > 0) {
            const addedBytes = (authReq.files as Express.Multer.File[]).reduce((s, f) => s + (f.size || 0), 0);
            const existingBytesRes = await client.query(
                `SELECT COALESCE(SUM(size), 0) AS used FROM files
                 WHERE share_id = $1 AND COALESCE(scan_status, 'clean') NOT IN ('infected', 'failed')`,
                [currentId]
            );
            const maxShareBytes = getBytes(cfg.maxSizeVal || DEMO_MAX_FILE_MB, cfg.maxSizeUnit || 'MB');
            if (Number(existingBytesRes.rows[0]?.used || 0) + addedBytes > maxShareBytes) {
                await unlinkUploaded();
                return res.status(413).json({ error: 'Share upload quota exceeded' });
            }
        }

        // --- SCAN FILES ---
        if (authReq.files) {
            await scanFiles(authReq.files as Express.Multer.File[]);
        }

        let newId = currentId;
        if (customSlug && customSlug !== currentId) {
            if (!isValidSlug(customSlug)) {
                await unlinkUploaded();
                return res.status(400).json({ error: 'Invalid characters in link.' });
            }
            const check = await client.query(
                `SELECT 1 FROM shares WHERE id = $1
                 UNION ALL SELECT 1 FROM reverse_shares WHERE id = $1
                 UNION ALL SELECT 1 FROM share_id_aliases WHERE alias_id = $1
                 LIMIT 1`,
                [customSlug]
            );
            if (check.rows.length > 0) {
                await unlinkUploaded();
                return res.status(409).json({ error: 'Link is already in use' });
            }
            newId = customSlug;
        }

        if (newId !== currentId && uploadSessionBudget.has(currentId)) {
            await unlinkUploaded();
            return res.status(409).json({
                error: 'Cannot change the share link while a file upload is still in progress for this share. Wait until the upload finishes.'
            });
        }

        const updates = [];
        let values = [];
        let i = 1;

        if (name !== undefined) {
            updates.push(`name = $${i++}`);
            values.push(name);
        }

        if (remove_password === 'true' || remove_password === true) {
            if (globalLocked.has('requirePassword') && globalDefaults.values.requirePassword === true) {
                await unlinkUploaded();
                return res.status(400).json({ error: 'Password is required by administrator policy.' });
            }
            // Password verwijderen
            updates.push(`password_hash = NULL`);
        } else if (password && typeof password === 'string' && password.trim() !== '') {
            // Nieuw Password instellen
            const hash = await Bun.password.hash(password);
            updates.push(`password_hash = $${i++}`);
            values.push(hash);
        }

        if (authReq.body.expirationVal !== undefined && authReq.body.expirationVal !== null && !globalLocked.has('expiration')) {
            let val = parseInt(authReq.body.expirationVal);

            // BELANGRIJK: Als parseInt failed (bijv. lege string) of waarde is 0 -> Maak er 0 van.
            if (isNaN(val)) val = 0;

            let unit = authReq.body.expirationUnit || 'Days';

            if (cfg.maxExpirationVal > 0) {
                if (val <= 0 && (DEMO_MODE || cfg.allowNeverExpire === false)) {
                    val = cfg.maxExpirationVal;
                    unit = cfg.maxExpirationUnit;
                } else if (val > 0) {
                    const reqMs = getTimeInMs(val, unit);
                    const maxMs = getTimeInMs(cfg.maxExpirationVal, cfg.maxExpirationUnit);
                    if (reqMs > maxMs) {
                        val = cfg.maxExpirationVal;
                        unit = cfg.maxExpirationUnit;
                    }
                }
            }
            if (val <= 0 && (DEMO_MODE || cfg.allowNeverExpire === false)) {
                await unlinkUploaded();
                return res.status(400).json({ error: 'Never-expire shares are disabled. Set an expiry.' });
            }

            // Als val > 0 is, bereken datum. Als val 0 is, wordt het NULL (Nooit verlopen).
            const date = val > 0 ? new Date(Date.now() + getTimeInMs(val, unit)) : null;
            if (date && !Number.isFinite(date.getTime())) {
                await unlinkUploaded();
                return res.status(400).json({ error: 'Invalid expiration duration.' });
            }

            updates.push(`expires_at = $${i++}`);
            values.push(date);
        }

        if (authReq.body.maxDownloads !== undefined && !globalLocked.has('maxDownloads')) {
            const raw = authReq.body.maxDownloads;
            const maxDl =
                raw === '' || raw === null || raw === undefined
                    ? null
                    : parseInt(String(raw), 10);
            updates.push(`max_downloads = $${i++}`);
            values.push(maxDl != null && Number.isFinite(maxDl) && maxDl > 0 ? maxDl : null);
        }

        await client.query('BEGIN');

        // Als het ID verandert: update shares.id EERST (ON UPDATE CASCADE werkt files/share_folders/aliases bij),
        // hernoem daarna pas de map en update storage_path zodat er geen FK-fout of weesmap kan ontstaan.
        if (newId !== currentId) {
            const oldPath = path.join(UPLOAD_DIR, String(currentId));
            const newPath = path.join(UPLOAD_DIR, String(newId));

            const idUpdate = await client.query(
                `UPDATE shares SET id = $1 WHERE id = $2 AND user_id = $3 RETURNING id`,
                [newId, currentId, authReq.user!.id]
            );
            if (idUpdate.rows.length === 0) {
                throw new Error('Access denied');
            }

            try {
                await fs.access(oldPath);
                await fs.rename(oldPath, newPath);
                renamedDirFrom = oldPath;
                renamedDirTo = newPath;
                await client.query(
                    `UPDATE files SET storage_path = REPLACE(storage_path, $1, $2) WHERE share_id = $3`,
                    [oldPath, newPath, newId]
                );
            } catch (err: any) {
                if (err.code !== 'ENOENT') throw err;
            }
        }

        if (updates.length > 0) {
            values.push(newId);
            values.push(authReq.user!.id);
            // Let op: index i en i+1 gebruiken voor WHERE clause
            await client.query(`UPDATE shares SET ${updates.join(', ')} WHERE id = $${i++} AND user_id = $${i++}`, values);
        }

        const insertedPutFiles: Array<{ id: number; storagePath: string; mimeType: string; originalName: string }> = [];
        if (authReq.files && (authReq.files as any).length > 0) {
            for (const file of (authReq.files as Express.Multer.File[])) {
                const finalFilePath =
                    newId !== currentId ? path.join(UPLOAD_DIR, String(newId), file.filename) : file.path;
                const ins = await client.query(
                    `INSERT INTO files (share_id, filename, original_name, size, mime_type, storage_path) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
                    [newId, file.filename, file.originalname, file.size, file.mimetype, finalFilePath]
                );
                insertedPutFiles.push({
                    id: ins.rows[0].id,
                    storagePath: finalFilePath,
                    mimeType: file.mimetype,
                    originalName: file.originalname,
                });
            }
        }

        // Strip EXIF synchronously BEFORE commit when strip_exif is enabled so unstripped GPS/EXIF bytes are never downloadable.
        if (insertedPutFiles.length > 0 && ownerRes.rows[0]?.strip_exif === true) {
            for (const pf of insertedPutFiles) {
                await processImageMedia(
                    client,
                    UPLOAD_DIR,
                    { id: pf.id, shareId: String(newId), storagePath: pf.storagePath, mimeType: pf.mimeType, originalName: pf.originalName },
                    { stripExif: true, thumbnail: false }
                ).catch(() => { });
            }
        }

        await client.query('COMMIT');
        committed = true;

        if (insertedPutFiles.length > 0) {
            for (const pf of insertedPutFiles) {
                void processImageMedia(
                    pool,
                    UPLOAD_DIR,
                    { id: pf.id, shareId: String(newId), storagePath: pf.storagePath, mimeType: pf.mimeType, originalName: pf.originalName },
                    { stripExif: false, thumbnail: true }
                ).catch(() => { });
            }
        }

        const filesAdded = insertedPutFiles.length > 0;
        const metaChanged =
            authReq.body.expirationVal !== undefined || authReq.body.maxDownloads !== undefined;
        if (newId !== currentId) {
            cancelScheduledZipRebuild(currentId);
            await invalidatePrezip(pool, SHARE_ZIPS_DIR, 'share', currentId);
        }
        if (filesAdded || metaChanged || newId !== currentId) {
            await onShareFilesChanged(newId);
        }
        if (filesAdded) {
            const liveCheck = await pool.query('SELECT is_live FROM shares WHERE id = $1', [newId]);
            if (liveCheck.rows[0]?.is_live) {
                await logAudit(authReq.user!.id, 'share.live.file_added', 'share', newId, req, {
                    files: insertedPutFiles.length,
                });
            }
        }

        res.json({ success: true, newId });
    } catch (e: any) {
        if (!committed) {
            await client.query('ROLLBACK').catch(() => { });
            if (renamedDirFrom && renamedDirTo) {
                await fs.rename(renamedDirTo, renamedDirFrom).catch(() => { });
            }
            if (authReq.files && Array.isArray(authReq.files)) {
                for (const f of authReq.files as Express.Multer.File[]) {
                    await safeUnlink(f.path);
                }
            }
        }
        console.error('Share update error:', e);
        // We lekken alleen de error als het een bewuste validatie/virus error is
        const msg = String(e?.message || '');
        const isSafeError = msg.includes('Security error') || msg.includes('Link is already in use') || msg.includes('Virus');

        res.status(isSafeError ? 400 : 500).json({
            error: isSafeError ? msg : 'An internal error occurred while updating.'
        });
    } finally {
        client.release();
    }
});

// Fase 4B: toggle share capabilities (is_live). Mutex with allow_recipient_uploads is enforced here and by the DB CHECK.
apiRouter.patch('/shares/:id/capabilities', authenticateToken, uploadLimiter, async (req, res) => {
    const authReq = req as AuthRequest;
    const id = getParam(req.params.id);
    if (!isValidId(id)) return res.status(400).json({ error: 'Invalid Share ID format' });
    try {
        const cfg = await getConfig();
        const row = await pool.query('SELECT user_id, is_live, allow_recipient_uploads FROM shares WHERE id = $1', [id]);
        const ownership = evaluateShareOwnership(row.rows[0], authReq.user!.id);
        if (!ownership.ok) return res.status(ownership.status).json({ error: ownership.error });

        let next;
        try {
            next = resolveCapabilityPatch(row.rows[0], authReq.body ?? {});
        } catch (e: any) {
            return res.status(e.status || 400).json({ error: e.message });
        }
        await pool.query('UPDATE shares SET is_live = $1 WHERE id = $2', [next.is_live, id]);
        await logAudit(authReq.user!.id, 'share_capabilities_updated', 'share', id, req, { is_live: next.is_live });
        res.json({ success: true, ...next });
    } catch (e: any) {
        console.error('Capabilities update error:', e);
        res.status(500).json({ error: 'Failed to update capabilities' });
    }
});

/** Admin: list all shares (outbound + reverse) for revoke / overview. */
apiRouter.get('/admin/shares', authenticateToken, requireAdmin, async (req, res) => {
    if (DEMO_MODE) return res.status(403).json({ error: 'Admin share management is disabled in demo mode.' });
    try {
        const config = await getConfig();
        const baseUrl = getBaseUrl(config, req);
        const result = await pool.query(
            `SELECT s.id, s.user_id, s.name, s.expires_at, s.created_at, s.is_live, s.allow_recipient_uploads,
                    s.download_count, s.max_downloads, u.email AS owner_email,
                    (SELECT COUNT(*)::int FROM files f WHERE f.share_id = s.id) AS file_count
             FROM shares s
             LEFT JOIN users u ON u.id = s.user_id
             ORDER BY s.created_at DESC
             LIMIT 500`
        );
        res.json(result.rows.map((r) => ({
            ...r,
            url: `${baseUrl}/s/${r.id}`,
            kind: r.allow_recipient_uploads ? 'reverse' : r.is_live ? 'live' : 'outbound',
        })));
    } catch (e: any) {
        console.error('Admin shares list error:', e);
        res.status(500).json({ error: 'Failed to list shares' });
    }
});

/** Admin revoke: delete any share regardless of owner. */
apiRouter.delete('/admin/shares/:id', authenticateToken, requireAdmin, async (req, res) => {
    if (DEMO_MODE) return res.status(403).json({ error: 'Admin share management is disabled in demo mode.' });
    const authReq = req as AuthRequest;
    const id = getParam(req.params.id);
    if (!isValidId(id)) return res.status(400).json({ error: 'Invalid Share ID format' });
    try {
        const row = await pool.query('SELECT id, user_id, is_live, allow_recipient_uploads FROM shares WHERE id = $1', [id]);
        if (row.rows.length === 0) return res.status(404).json({ error: 'Not found' });
        const fileRows = await pool.query('SELECT id, storage_path FROM files WHERE share_id = $1', [id]);
        cancelScheduledZipRebuild(id);
        clearUploadSessionKeys(id);
        await unlinkTempPartFilesForShare(id);
        await invalidatePrezip(pool, SHARE_ZIPS_DIR, 'share', id);
        for (const f of fileRows.rows) {
            if (f.storage_path) await safeUnlink(f.storage_path);
        }
        try {
            await fs.rm(path.join(UPLOAD_DIR, id), { recursive: true, force: true });
        } catch { /* disk cleanup best-effort */ }
        await pool.query('DELETE FROM shares WHERE id = $1', [id]);
        await logAudit(authReq.user!.id, 'share_revoked', 'share', id, req, {
            ownerId: row.rows[0].user_id,
            is_live: row.rows[0].is_live,
            allow_recipient_uploads: row.rows[0].allow_recipient_uploads,
        });
        res.json({ success: true });
    } catch (e: any) {
        console.error('Admin revoke error:', e);
        res.status(500).json({ error: 'Failed to revoke share' });
    }
});

apiRouter.get('/audit', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const limit = Math.min(parseInt(String(req.query.limit || '100'), 10) || 100, 500);
        const result = await pool.query(
            `SELECT id, user_id, action, resource_type, resource_id, ip_address, created_at, details
             FROM audit_logs
             ORDER BY created_at DESC
             LIMIT $1`,
            [limit]
        );
        res.json(DEMO_MODE ? result.rows.map((r) => ({ ...r, ip_address: null })) : result.rows);
    } catch (e: any) {
        console.error('Audit list error:', e);
        res.status(500).json({ error: 'Failed to load audit logs' });
    }
});

apiRouter.get('/shares', authenticateToken, async (req, res) => {
    const authReq = req as AuthRequest;
    const config = await getConfig();
    const baseUrl = config.appUrl || process.env.FRONTEND_URL || 'http://localhost:5173';
    const result = await pool.query(`SELECT s.*, (SELECT json_agg(f.*) FROM files f WHERE f.share_id = s.id) as files, (SELECT SUM(size) FROM files WHERE share_id = s.id) as total_size FROM shares s WHERE s.user_id = $1 AND COALESCE(s.allow_recipient_uploads, FALSE) = FALSE ORDER BY created_at DESC`, [authReq.user!.id]);
    res.json(result.rows.map(r => ({ ...r, url: `${baseUrl}/s/${r.id}`, protected: !!r.password_hash })));
});

apiRouter.post('/shares/:id/resend', authenticateToken, async (req, res) => {
    const authReq = req as AuthRequest;
    const { recipients, message } = authReq.body;
    const share = await pool.query('SELECT * FROM shares WHERE id = $1 AND user_id = $2', [authReq.params.id, authReq.user!.id]);
    if (share.rows.length === 0) return res.status(404).json({ error: 'Not found' });
    const config = await getConfig();
    const baseUrl = config.appUrl || process.env.FRONTEND_URL || 'http://localhost:5173';
    const shareUrl = `${baseUrl}/s/${authReq.params.id}`;

    if (recipients) {
        const list = validateAndSplitEmails(recipients);
        if (list.length === 0 && typeof recipients === 'string' && recipients.trim().length > 0) {
            return res.status(400).json({ error: 'No valid email addresses found' });
        }
        // Try/Catch om crash te voorkomen bij SMTP errors
        try {
            for (const email of list) await sendEmail(email, 'Reminder: Files received', `<p><strong>${escapeHtml(authReq.user!.email)}</strong> sent the link again.</p><div class="message-box" style="${EMAIL_MESSAGE_BOX_STYLE}">${message ? escapeHtml(message).replace(/\n/g, '<br>') : 'Here is the link.'}</div>`, shareUrl, 'Download Files');
        } catch (e: any) {
            console.error("Resend email failed:", e.message);
            return res.status(500).json({ error: e.message || 'Failed to resend email' });
        }
    }
    res.json({ success: true });
});


// STAGE: Bestanden samenvoegen in TEMP maar nog niet aan share koppelen (preview mogelijk maken)
apiRouter.post('/shares/:id/stage', authenticateToken, uploadLimiter, (_req, res) => {
  res.status(410).json({ error: 'Legacy upload endpoint removed; use TUS /api/uploads/tus' });
});

// PREVIEW STAGED FILE
apiRouter.get('/shares/preview-stage/:tempId', authenticateToken, downloadLimiter, (_req, res) => {
  res.status(410).json({ error: 'Legacy upload endpoint removed; use TUS /api/uploads/tus' });
});

apiRouter.get('/shares/:id/download', downloadLimiter, async (req, res) => {
    // 1. Queue Beheer
    try { await zipQueue.wait(); } catch (e) { return res.status(503).send('Server too busy.'); }

    let released = false;
    const release = () => { if (!released) { released = true; zipQueue.release(); } };
    res.on('finish', release); res.on('close', release); res.on('error', release);

    try {
        const config = await getConfig();
        const id = getParam(req.params.id);
        const dlCookieName = `dl_${id}`; // Cookie voor teller
        const authCookieName = `share_auth_${id}`; // Cookie voor beveiliging
        const cookies = parseCookies(req);

        // 2. Haal share info op inclusief password_hash
        const shareCheck = await pool.query(
            'SELECT user_id, allow_recipient_uploads, max_downloads, download_count, expires_at, password_hash FROM shares WHERE id = $1',
            [id]
        );

        if (shareCheck.rows.length === 0) { release(); return res.status(404).send('Share not found'); }
        const share = shareCheck.rows[0];

        const isOwner = requesterOwnsShare(req, cookies, share.user_id);
        const blindDrop = isBlindDropShare(share);

        // Blind drop (4C): the zip of recipient uploads is owner-only. No download counting, no cookies.
        if (blindDrop && !isOwner) {
            release();
            return denyBlindDropPublic(res);
        }

        // 3. BEVEILIGINGS CHECK: Als er een wachtwoord op zit, check het cookie (owner mag altijd)
        if (share.password_hash && !isOwner) {
            const authCookie = cookies[authCookieName];
            if (!authCookie) { release(); return res.status(403).send('Access Denied: Password required.'); }

            try {
                const decoded: any = jwt.verify(authCookie, JWT_SECRET);
                if (decoded.shareId !== id) throw new Error('Mismatch');
            } catch (e) {
                release(); return res.status(403).send('Access Denied: Session expired or invalid.');
            }
        }

        // 4. Expiratie Check (blind-drop owners can still retrieve uploaded files)
        if (!blindDrop && share.expires_at && new Date() > new Date(share.expires_at)) {
            release(); return res.status(410).json({ error: 'Share has Expired' });
        }

        // 5. Download Teller (blind-drop & owner downloads are not counted)
        if (!blindDrop && !isOwner) {
            const hasDownloaded = cookies[dlCookieName];
            if (!hasDownloaded) {
                const updateRes = await pool.query(
                    `UPDATE shares SET download_count = download_count + 1 
                     WHERE id = $1 AND (max_downloads IS NULL OR download_count < max_downloads)
                     RETURNING download_count, max_downloads`, [id]
                );
                if (updateRes.rows.length === 0) { release(); return res.status(410).end(); }
                const row = updateRes.rows[0];
                if (row.max_downloads != null && row.download_count >= row.max_downloads) {
                    await invalidatePrezip(pool, SHARE_ZIPS_DIR, 'share', id);
                }
                void recordFirstDownload(makeNotifyDeps(req), String(id)).catch(() => {});
                res.cookie(dlCookieName, '1', {
                    httpOnly: true,
                    sameSite: 'lax',
                    secure: getSessionCookieOptions(config, 0).secure,
                });
            } else if (share.max_downloads != null && share.download_count >= share.max_downloads) {
                release();
                return res.status(410).end();
            }
        }

        // Optional selective file download: ?files=11,12,15 (streams a custom ZIP of those clean files).
        let selectedIds: number[] | null = null;
        if (typeof req.query.files === 'string' && req.query.files.trim().length > 0) {
            const rawParts = req.query.files.split(',').map((s) => s.trim()).filter(Boolean);
            if (rawParts.length > 500 || rawParts.some((p) => !/^\d{1,10}$/.test(p))) {
                release();
                return res.status(400).send('Invalid file selection');
            }
            selectedIds = [...new Set(rawParts.map((p) => parseInt(p, 10)).filter((n) => Number.isSafeInteger(n) && n > 0 && n <= 2147483647))];
            if (selectedIds.length === 0) {
                release();
                return res.status(400).send('Invalid file selection');
            }
        }

        const files = selectedIds
            ? (await pool.query(
                `SELECT * FROM files
                 WHERE share_id = $1
                   AND (scan_status IS NULL OR scan_status = 'clean')
                   AND id = ANY($2::int[])
                 ORDER BY id`,
                [id, selectedIds]
            )).rows
            : (await pool.query(
                `SELECT * FROM files
                 WHERE share_id = $1
                   AND (scan_status IS NULL OR scan_status = 'clean')
                 ORDER BY id`,
                [id]
            )).rows;
        if (files.length === 0) { release(); return res.status(404).send('Empty'); }

        if (!selectedIds) {
            const manifest = computeManifest(files);
            const streamed = await tryStreamPrezip(
                res,
                pool,
                SHARE_ZIPS_DIR,
                'share',
                id,
                manifest,
                `${id}.zip`
            );
            if (streamed) {
                const totalSize = files.reduce((acc: number, f: any) => acc + parseInt(f.size), 0);
                await logAudit(null, 'download_zip', 'share', id, req, { size: totalSize, prezip: true });
                return;
            }
        }

        const totalSize = files.reduce((acc: number, f: any) => acc + parseInt(f.size), 0);
        const useCompression = totalSize < 100 * 1024 * 1024;

        const archive = new ZipArchive({
            zlib: { level: useCompression ? (config.zipLevel || 5) : 0 },
            store: !useCompression
        });
        archive.on('error', (err) => {
            console.error('Share ZIP archive error:', err);
            release();
            if (!res.headersSent) res.status(500).send('Download failed');
            else res.end();
        });

        res.setHeader('Content-Type', 'application/zip');
        res.attachment(selectedIds ? `${id}-selected.zip` : `${id}.zip`);
        archive.pipe(res);

        let folders: FolderRow[] = [];
        try {
            folders = (await pool.query(
                'SELECT id, parent_folder_id, name FROM share_folders WHERE share_id = $1',
                [id]
            )).rows;
        } catch { /* table may not exist on very old DBs mid-migrate */ }

        const usedNames = new Set<string>();
        for (const f of files) {
            if (!f.storage_path || !isResolvedPathInsideDir(UPLOAD_DIR, path.resolve(f.storage_path))) continue;
            try {
                await fs.access(f.storage_path);
            } catch {
                continue;
            }
            const isMedia = config.zipNoMedia && (f.mime_type?.startsWith('image') || f.mime_type?.startsWith('video') || f.mime_type?.startsWith('audio'));
            const shouldStore = !useCompression || isMedia;
            const desired = sanitizeZipEntryPath(
                resolveVirtualFilePath(folders, f.folder_id, f.original_name)
            ) || 'file';
            const entryName = uniqueZipEntryName(usedNames, desired);
            archive.file(f.storage_path, { name: entryName, store: shouldStore } as Parameters<ZipArchive['file']>[1]);
        }

        await logAudit(null, 'download_zip', 'share', id, req, { size: totalSize });
        await archive.finalize();

    } catch (e: any) {
        release();
        console.error('Download error:', e);
        if (!res.headersSent) res.status(500).send('Download failed');
    }
});

apiRouter.delete('/shares/:id', authenticateToken, uploadLimiter, async (req, res) => {
    const authReq = req as AuthRequest;
    const shareId = getParam(authReq.params.id);
    const share = await pool.query('SELECT id FROM shares WHERE id = $1 AND user_id = $2', [shareId, authReq.user!.id]);

    if (share.rows.length > 0) {
        clearUploadSessionKeys(shareId);
        await unlinkTempPartFilesForShare(shareId);
        cancelScheduledZipRebuild(shareId);
        await invalidatePrezip(pool, SHARE_ZIPS_DIR, 'share', shareId);
        // EERST proberen bestanden te verwijderen
        try {
            await fs.rm(path.join(UPLOAD_DIR, shareId), { recursive: true, force: true });
        } catch (e: any) {
            console.error('⚠️ Couldn\'t delete files for', shareId, e.message);
            // We gaan wel door met DB verwijderen, anders blijft de share 'hangen' in de UI
        }

        await logAudit(authReq.user!.id, 'share_deleted', 'share', shareId, req);
        await pool.query('DELETE FROM shares WHERE id = $1', [shareId]);
        res.json({ success: true });
    } else {
        res.status(404).json({ error: 'Not found' });
    }
});

apiRouter.delete('/shares/:id/files/:fileId', authenticateToken, uploadLimiter, async (req, res) => {
    const authReq = req as AuthRequest;
    const id = getParam(req.params.id);
    const fileId = getParam(req.params.fileId);
    if (!isValidId(id) || !isValidPgInt4Id(fileId)) {
        return res.status(404).json({ error: 'Not found' });
    }

    // 1. Haal bestand info op
    const file = await pool.query(
        'SELECT f.storage_path, s.is_live, s.allow_recipient_uploads FROM files f JOIN shares s ON f.share_id = s.id WHERE f.id = $1 AND s.user_id = $2 AND s.id = $3',
        [fileId, authReq.user!.id, id]
    );

    if (file.rows.length > 0) {
        // Owners may delete on any of their shares (draft included); the live flag only drives zip freshness.
        assertLiveOrDraft(file.rows[0], { allowDraft: true });
        const blindDrop = isBlindDropShare(file.rows[0]);
        const storagePath = file.rows[0].storage_path as string | null;
        const pathsToDelete = [
            storagePath,
            ...getAllThumbnailPaths(UPLOAD_DIR, String(id), String(fileId)),
        ].filter(Boolean) as string[];
        await pool.query('DELETE FROM files WHERE id = $1', [fileId]);
        if (pathsToDelete.length > 0) {
            try {
                const client = await pool.connect();
                try {
                    await enqueuePaths(client, pathsToDelete);
                } finally {
                    client.release();
                }
            } catch {
                for (const p of pathsToDelete) await safeUnlink(p);
            }
        }

        const remaining = await pool.query('SELECT COUNT(*) FROM files WHERE share_id = $1', [id]);
        const count = parseInt(remaining.rows[0].count);

        // A blind drop stays open for new guest uploads even when its last file is removed.
        if (count === 0 && !blindDrop) {
            cancelScheduledZipRebuild(id);
            await invalidatePrezip(pool, SHARE_ZIPS_DIR, 'share', id);
            try {
                await fs.rm(path.join(UPLOAD_DIR, id), { recursive: true, force: true });
            } catch (e) { }

            await pool.query('DELETE FROM shares WHERE id = $1', [id]);
            await logAudit(authReq.user!.id, 'share_deleted_empty', 'share', id, req, { reason: 'last_file_deleted' });

            return res.json({ success: true, shareDeleted: true });
        }

        // Zip is removed from disk immediately; stale mark + debounced rebuild (skipped for blind drops).
        await onShareFilesChanged(id);
        if (file.rows[0].is_live) {
            await logAudit(authReq.user!.id, 'share.live.file_deleted', 'share', id, req, { fileId });
        }

        res.json({ success: true, shareDeleted: false });
    } else {
        res.status(404).json({ error: 'Not found' });
    }
});

apiRouter.delete('/shares/:id/folder', authenticateToken, uploadLimiter, async (req, res) => {
    const authReq = req as AuthRequest;
    const id = getParam(req.params.id);
    const folderPath = (req.query.path as string | undefined)?.replace(/^\/+|\/+$/g, '');
    const folderIdParam = req.query.folderId as string | undefined;

    if (!folderPath && !folderIdParam) {
        return res.status(400).json({ error: 'Folder path or folderId is required' });
    }

    try {
        const shareRes = await pool.query('SELECT user_id, is_live, allow_recipient_uploads FROM shares WHERE id = $1', [id]);
        if (shareRes.rows.length === 0) return res.status(404).json({ error: 'Share not found' });
        if (shareRes.rows[0].user_id !== authReq.user!.id) return res.status(403).json({ error: 'Access denied' });
        assertLiveOrDraft(shareRes.rows[0], { allowDraft: true });

        const folders = (await pool.query(
            'SELECT id, parent_folder_id, name FROM share_folders WHERE share_id = $1',
            [id]
        ).catch(() => ({ rows: [] }))).rows as FolderRow[];

        const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        let rootFolderId = folderIdParam || null;
        if (rootFolderId) {
            if (!UUID_RE.test(rootFolderId)) {
                return res.status(400).json({ error: 'Invalid folder ID format' });
            }
            if (!folders.some((f) => f.id === rootFolderId)) {
                return res.status(404).json({ error: 'Folder not found' });
            }
        }
        if (!rootFolderId && folderPath) {
            const match = folders.find((f) => buildFolderPath(folders, f.id) === folderPath);
            if (match) rootFolderId = match.id;
        }

        let files: Array<{ id: number; storage_path: string | null }> = [];
        if (rootFolderId) {
            const subtree = await pool.query(
                `WITH RECURSIVE subtree AS (
                    SELECT id FROM share_folders WHERE id = $1 AND share_id = $2
                    UNION ALL
                    SELECT f.id FROM share_folders f JOIN subtree s ON f.parent_folder_id = s.id
                 )
                 SELECT files.id, files.storage_path FROM files
                 WHERE share_id = $2 AND folder_id IN (SELECT id FROM subtree)`,
                [rootFolderId, id]
            );
            files = subtree.rows;
        } else if (folderPath) {
            const escapedPrefix = `${folderPath.replace(/[\\%_]/g, '\\$&')}/`;
            const legacy = await pool.query(
                "SELECT id, storage_path FROM files WHERE share_id = $1 AND original_name LIKE $2 ESCAPE '\\'",
                [id, `${escapedPrefix}%`]
            );
            files = legacy.rows;
        }

        if (files.length === 0 && !rootFolderId) {
            return res.status(404).json({ error: 'Folder not found or empty' });
        }

        const paths = [
            ...(files.map((f) => f.storage_path).filter(Boolean) as string[]),
            ...files.flatMap((f) => getAllThumbnailPaths(UPLOAD_DIR, String(id), f.id)),
        ];
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            if (paths.length) await enqueuePaths(client, paths);
            for (const file of files) {
                await client.query('DELETE FROM files WHERE id = $1', [file.id]);
            }
            if (rootFolderId) {
                await client.query('DELETE FROM share_folders WHERE id = $1 AND share_id = $2', [rootFolderId, id]);
            }
            await client.query('COMMIT');
        } catch (e) {
            await client.query('ROLLBACK');
            throw e;
        } finally {
            client.release();
        }

        const remaining = await pool.query('SELECT COUNT(*) FROM files WHERE share_id = $1', [id]);
        const count = parseInt(remaining.rows[0].count);
        const blindDrop = isBlindDropShare(shareRes.rows[0]);

        // Blind drops stay open for new guest uploads even when the last folder is emptied.
        if (count === 0 && !blindDrop) {
            try {
                await fs.rm(path.join(UPLOAD_DIR, id), { recursive: true, force: true });
            } catch (e) { }

            cancelScheduledZipRebuild(id);
            await invalidatePrezip(pool, SHARE_ZIPS_DIR, 'share', id);
            await pool.query('DELETE FROM shares WHERE id = $1', [id]);
            await logAudit(authReq.user!.id, 'share_deleted_empty', 'share', id, req, { reason: 'folder_deleted_empty' });
            return res.json({ success: true, shareDeleted: true });
        }

        await onShareFilesChanged(id);
        if (shareRes.rows[0].is_live) {
            await logAudit(authReq.user!.id, 'share.live.folder_mutated', 'share', id, req, {
                folderPath: folderPath || null,
                folderId: folderIdParam || null,
            });
        }
        await logAudit(authReq.user!.id, 'folder_deleted', 'share', id, req, {
            folder: folderPath || rootFolderId,
            fileCount: files.length,
        });
        res.json({ success: true, shareDeleted: false });
    } catch (e: any) {
        console.error('Delete folder error:', e);
        res.status(500).json({ error: 'Failed to delete folder' });
    }
});

// DASHBOARD COLLECTIONS (1 niveau diep)
apiRouter.get('/collections', authenticateToken, async (req, res) => {
    const authReq = req as AuthRequest;
    try {
        const rows = await pool.query(
            `SELECT id, name, color, icon, created_at,
                    (SELECT COUNT(*)::int FROM shares s WHERE s.collection_id = c.id AND s.user_id = $1) AS share_count
             FROM dashboard_collections c
             WHERE c.user_id = $1
             ORDER BY lower(c.name)`,
            [authReq.user!.id]
        );
        res.json(rows.rows);
    } catch (e: any) {
        console.error('List collections error:', e);
        res.status(500).json({ error: 'Failed to list collections' });
    }
});

apiRouter.post('/collections', authenticateToken, async (req, res) => {
    const authReq = req as AuthRequest;
    try {
        const name = String(req.body?.name || '').trim();
        if (!name || name.length > 255) return res.status(400).json({ error: 'Invalid name' });
        const color = req.body?.color ? String(req.body.color).slice(0, 32) : null;
        const icon = req.body?.icon ? String(req.body.icon).slice(0, 64) : null;
        const inserted = await pool.query(
            `INSERT INTO dashboard_collections (user_id, name, color, icon)
             VALUES ($1, $2, $3, $4)
             RETURNING id, name, color, icon, created_at`,
            [authReq.user!.id, name, color, icon]
        );
        res.status(201).json(inserted.rows[0]);
    } catch (e: any) {
        console.error('Create collection error:', e);
        res.status(500).json({ error: 'Failed to create collection' });
    }
});

apiRouter.put('/collections/:id', authenticateToken, async (req, res) => {
    const authReq = req as AuthRequest;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(authReq.params.id || ''))) {
        return res.status(400).json({ error: 'Invalid collection ID format' });
    }
    try {
        const name = req.body?.name !== undefined ? String(req.body.name).trim() : undefined;
        if (name !== undefined && (!name || name.length > 255)) return res.status(400).json({ error: 'Invalid name' });
        const color = req.body?.color !== undefined ? (req.body.color ? String(req.body.color).slice(0, 32) : null) : undefined;
        const icon = req.body?.icon !== undefined ? (req.body.icon ? String(req.body.icon).slice(0, 64) : null) : undefined;
        const updated = await pool.query(
            `UPDATE dashboard_collections SET
                name = COALESCE($3, name),
                color = CASE WHEN $4::boolean THEN $5 ELSE color END,
                icon = CASE WHEN $6::boolean THEN $7 ELSE icon END
             WHERE id = $1 AND user_id = $2
             RETURNING id, name, color, icon, created_at`,
            [
                authReq.params.id,
                authReq.user!.id,
                name ?? null,
                color !== undefined,
                color ?? null,
                icon !== undefined,
                icon ?? null,
            ]
        );
        if (updated.rows.length === 0) return res.status(404).json({ error: 'Not found' });
        res.json(updated.rows[0]);
    } catch (e: any) {
        console.error('Update collection error:', e);
        res.status(500).json({ error: 'Failed to update collection' });
    }
});

apiRouter.delete('/collections/:id', authenticateToken, async (req, res) => {
    const authReq = req as AuthRequest;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(authReq.params.id || ''))) {
        return res.status(400).json({ error: 'Invalid collection ID format' });
    }
    try {
        await pool.query(
            `UPDATE shares SET collection_id = NULL WHERE collection_id = $1 AND user_id = $2`,
            [authReq.params.id, authReq.user!.id]
        );
        const deleted = await pool.query(
            `DELETE FROM dashboard_collections WHERE id = $1 AND user_id = $2 RETURNING id`,
            [authReq.params.id, authReq.user!.id]
        );
        if (deleted.rows.length === 0) return res.status(404).json({ error: 'Not found' });
        res.json({ success: true });
    } catch (e: any) {
        console.error('Delete collection error:', e);
        res.status(500).json({ error: 'Failed to delete collection' });
    }
});

// REVERSE
apiRouter.post('/reverse', authenticateToken, async (req, res) => {
    const authReq = req as AuthRequest;
    try {
        const validated = reverseShareSchema.parse(authReq.body);
        const {
            name,
            maxSize,
            expirationVal,
            expirationUnit,
            password,
            notify,
            notifyExpiry,
            sendEmailTo,
            message,
            thankYouMessage,
            customSlug,
            presetId,
        } = validated;

        const config = await getConfig();
        if (config.featureReverseEmbed === false) {
            return res.status(403).json({ error: 'Recipient upload / reverse shares are disabled by the administrator.' });
        }

        const globalPolicy = normalizeShareDefaults(config.shareDefaults, config);
        const adminPresets = config.featurePresets !== false ? normalizeAdminPresets(config.sharePresets) : [];
        const activeAdminPreset = typeof presetId === 'string'
            ? adminPresets.find((p) => p.id === presetId && p.enabled !== false && p.kind === 'reverse') || null
            : null;
        const effectivePolicy = resolveEffectiveSharePolicy(globalPolicy, activeAdminPreset);

        if (effectivePolicy.locked.has('requirePassword') && effectivePolicy.values.requirePassword && (!password || !password.trim())) {
            return res.status(400).json({ error: 'A password is required for this link by policy.' });
        }

        const maxAllowedBytes = getBytes(config.maxSizeVal || 10, config.maxSizeUnit || 'GB');
        const requestedMaxBytes = effectivePolicy.locked.has('reverseMaxSize')
            ? getBytes(
                effectivePolicy.values.reverseMaxSizeVal || config.reverseDefaultMaxSizeVal || 1,
                effectivePolicy.values.reverseMaxSizeUnit || config.reverseDefaultMaxSizeUnit || 'GB'
            )
            : maxSize;
        const cappedMaxSize = Math.min(requestedMaxBytes, maxAllowedBytes);

        // Default naam instellen als deze leeg is
        const finalName = (name && name.trim() !== '') ? name : 'Reverse Share';

        let id;
        if (customSlug && customSlug.trim() !== '') {
            id = customSlug.trim();
            if (!isValidSlug(id)) return res.status(400).json({ error: 'Link may only contain letters, numbers and hyphens.' });

            // Check of ID al bestaat in reverse_shares
            if (await isSlugTaken(id)) return res.status(409).json({ error: 'This Link is already in use.' });
        } else {
            id = await generateSecureId();
        }

        // Bereken expiresAt met policy-afdwinging en max-expiration cap
        let expVal = effectivePolicy.locked.has('expiration')
            ? Number(effectivePolicy.values.expirationVal ?? config.defaultExpirationVal ?? 0)
            : (expirationVal ?? Number(effectivePolicy.values.expirationVal ?? 0));
        let expUnit = effectivePolicy.locked.has('expiration')
            ? (effectivePolicy.values.expirationUnit || config.defaultExpirationUnit || 'Days')
            : (expirationUnit || effectivePolicy.values.expirationUnit || 'Days');
        if (config.maxExpirationVal > 0) {
            if (expVal <= 0 && (DEMO_MODE || config.allowNeverExpire === false)) {
                expVal = config.maxExpirationVal;
                expUnit = config.maxExpirationUnit;
            } else if (expVal > 0) {
                const reqMs = getTimeInMs(expVal, expUnit);
                const maxMs = getTimeInMs(config.maxExpirationVal, config.maxExpirationUnit);
                if (reqMs > maxMs) {
                    expVal = config.maxExpirationVal;
                    expUnit = config.maxExpirationUnit;
                }
            }
        }
        let expiresAt = null;
        if (expVal && expVal > 0) {
            expiresAt = new Date(Date.now() + getTimeInMs(expVal, expUnit));
        }
        if (expiresAt === null && (DEMO_MODE || config.allowNeverExpire === false)) {
            return res.status(400).json({ error: 'Never-expire links are disabled. Set an expiry.' });
        }

        const finalNotify = effectivePolicy.locked.has('notify_recipient_upload')
            ? effectivePolicy.values.notify_recipient_upload === true
            : notify;
        const finalNotifyExpiry = effectivePolicy.locked.has('notify_expiry')
            ? effectivePolicy.values.notify_expiry !== false
            : (notifyExpiry ?? true);
        const finalMessage = effectivePolicy.locked.has('message')
            ? (effectivePolicy.values.message || null)
            : (message?.trim() || null);
        const finalThankYou = effectivePolicy.locked.has('thankYouMessage')
            ? (effectivePolicy.values.thankYouMessage || null)
            : (thankYouMessage?.trim() || null);

        const passHash = password ? await Bun.password.hash(password) : null;

        // Unified model: a reverse share is a share with allow_recipient_uploads (never live).
        await pool.query(
            `INSERT INTO shares
                (id, user_id, name, message, password_hash, expires_at, allow_recipient_uploads, is_live,
                 recipient_max_total, notify_email, notify_recipient_upload, notify_expiry, thank_you_message, zip_status)
             VALUES ($1, $2, $3, $4, $5, $6, TRUE, FALSE, $7, $8, $8, $9, $10, 'none')`,
            [id, authReq.user!.id, finalName, finalMessage, passHash, expiresAt, cappedMaxSize, finalNotify, finalNotifyExpiry, finalThankYou]
        );
        const baseUrl = getBaseUrl(config, req);
        const link = `${baseUrl}/s/${id}`;
        let recipientsNotified = false;
        if (sendEmailTo) {
            const recipientsList = validateAndSplitEmails(sendEmailTo);
            const introHtml = finalMessage
                ? `<p>${escapeHtml(finalMessage).replace(/\n/g, '<br>')}</p>`
                : '';
            for (const email of recipientsList) {
                const sent = await sendEmail(
                    email,
                    'Upload Request',
                    `<p><strong>${escapeHtml(authReq.user!.email)}</strong> invited you to upload files.</p>${introHtml}`,
                    link,
                    'Upload Files'
                );
                if (sent) recipientsNotified = true;
            }
        }
        res.json({
            success: true,
            url: link,
            name: finalName,
            message: finalMessage,
            expiresAt: expiresAt ? expiresAt.toISOString() : null,
            thankYouMessage: finalThankYou,
            recipientsNotified,
        });
    } catch (e: any) {
        if (e instanceof z.ZodError) {
            return res.status(400).json({ error: e.issues[0].message });
        }
        console.error('Reverse Share creation failed:', e);
        res.status(500).json({ error: e.message || 'Server error' });
    }
});

apiRouter.get('/reverse', authenticateToken, async (req, res) => {
    const authReq = req as AuthRequest;
    const config = await getConfig();
    const baseUrl = config.appUrl || 'http://localhost:5173';
    const unified = await pool.query(
        `SELECT s.id, s.user_id, s.name, s.recipient_max_total AS max_size, s.expires_at, s.password_hash,
                s.notify_email, s.thank_you_message, s.created_at,
                (SELECT COUNT(*) FROM files f WHERE f.share_id = s.id) AS file_count
         FROM shares s WHERE s.user_id = $1 AND s.allow_recipient_uploads = TRUE ORDER BY s.created_at DESC`,
        [authReq.user!.id]
    );
    // Safety net: rows not yet migrated (migration failed / not run).
    const legacy = await pool.query(
        `SELECT r.*, (SELECT COUNT(*) FROM files f WHERE f.reverse_share_id = r.id) as file_count FROM reverse_shares r WHERE r.user_id = $1 ORDER BY created_at DESC`,
        [authReq.user!.id]
    );
    const rows = [
        ...unified.rows.map(r => ({ ...r, url: `${baseUrl}/s/${r.id}` })),
        ...legacy.rows.map(r => ({ ...r, url: `${baseUrl}/r/${r.id}` })),
    ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    res.json(rows);
});

apiRouter.delete('/reverse/:id', authenticateToken, async (req, res) => {
    const authReq = req as AuthRequest;
    const id = getParam(authReq.params.id);
    const userId = authReq.user!.id;
    const unified = await pool.query(
        'SELECT id FROM shares WHERE id = $1 AND user_id = $2 AND allow_recipient_uploads = TRUE',
        [id, userId]
    );
    if (unified.rows.length > 0) {
        const fRows = await pool.query('SELECT id, storage_path FROM files WHERE share_id = $1', [id]);
        const paths = [
            ...(fRows.rows.map((f) => f.storage_path).filter(Boolean) as string[]),
            ...fRows.rows.flatMap((f) => getAllThumbnailPaths(UPLOAD_DIR, String(id), f.id)),
        ];
        if (paths.length) await enqueuePaths(pool, paths).catch(() => { });
        cancelScheduledZipRebuild(id);
        await invalidatePrezip(pool, SHARE_ZIPS_DIR, 'share', id);
        await pool.query('DELETE FROM shares WHERE id = $1 AND user_id = $2 AND allow_recipient_uploads = TRUE', [id, userId]);
        await fs.rm(path.join(UPLOAD_DIR, String(id)), { recursive: true, force: true }).catch(() => { });
        await logAudit(userId, 'reverse_share_deleted', 'share', String(id), req);
        return res.json({ success: true });
    }
    const legacy = await pool.query('SELECT id FROM reverse_shares WHERE id = $1 AND user_id = $2', [id, userId]);
    if (legacy.rows.length > 0) {
        const fRows = await pool.query('SELECT storage_path FROM files WHERE reverse_share_id = $1', [id]);
        const paths = fRows.rows.map((f) => f.storage_path).filter(Boolean) as string[];
        if (paths.length) await enqueuePaths(pool, paths).catch(() => { });
        await invalidatePrezip(pool, SHARE_ZIPS_DIR, 'reverse', id);
        await pool.query('DELETE FROM reverse_shares WHERE id = $1 AND user_id = $2', [id, userId]);
        await fs.rm(path.join(UPLOAD_DIR, String(id)), { recursive: true, force: true }).catch(() => { });
        await logAudit(userId, 'reverse_share_deleted', 'reverse_share', String(id), req);
    }
    res.json({ success: true });
});

apiRouter.get('/reverse/:id/files', authenticateToken, async (req, res) => {
    const authReq = req as AuthRequest;
    const unified = await pool.query(
        'SELECT id FROM shares WHERE id = $1 AND user_id = $2 AND allow_recipient_uploads = TRUE',
        [authReq.params.id, authReq.user!.id]
    );
    if (unified.rows.length > 0) {
        const files = await pool.query(
            `SELECT * FROM files WHERE share_id = $1
             AND (scan_status IS NULL OR scan_status = 'clean')
             ORDER BY created_at DESC`,
            [authReq.params.id]
        );
        return res.json(files.rows);
    }
    const check = await pool.query('SELECT id FROM reverse_shares WHERE id = $1 AND user_id = $2', [authReq.params.id, authReq.user!.id]);
    if (check.rows.length === 0) return res.status(403).json({ error: 'Access denied' });
    const files = await pool.query(
        `SELECT * FROM files WHERE reverse_share_id = $1
         AND (scan_status IS NULL OR scan_status = 'clean')
         ORDER BY created_at DESC`,
        [authReq.params.id]
    );
    res.json(files.rows);
});

apiRouter.all('/reverse/files/:fileId/download', authenticateToken, downloadLimiter, async (req, res) => {
    const authReq = req as AuthRequest;
    const isHead = req.method === 'HEAD';
    const wantInline =
        (typeof req.query.inline === 'string' && req.query.inline === '1') ||
        (typeof req.query.preview === 'string' && req.query.preview === '1');
    const previewStreamPost =
        req.method === 'POST' &&
        String(req.headers['x-preview-stream'] || '').trim() === '1';
    if (req.method === 'POST' && !previewStreamPost) {
        return res.status(405).setHeader('Allow', 'GET, HEAD, OPTIONS, POST').send('POST requires X-Preview-Stream: 1');
    }
    const serveInline = wantInline || previewStreamPost;

    // Check of de file bestaat EN of de huidige user eigenaar is van de reverse share
    if (!isValidPgInt4Id(req.params.fileId)) {
        return res.status(404).send('File not found or access denied.');
    }
    const result = await pool.query(OWNER_REVERSE_FILE_SQL, [req.params.fileId, authReq.user!.id]);

    if (result.rows.length === 0) {
        return res.status(404).send('File not found or access denied.');
    }

    const file = result.rows[0];

    // Force dangerous shortcut files to be zipped to prevent browser renaming (.download)
    const ext = path.extname(file.original_name).toLowerCase();
    if (ext === '.lnk' || ext === '.url') {
        const archive = new ZipArchive({ zlib: { level: 9 } });
        res.setHeader('Content-Type', 'application/zip');
        res.attachment(`${file.original_name}.zip`);
        archive.pipe(res);
        archive.file(file.storage_path, { name: file.original_name });
        await archive.finalize();
        return;
    }

    // Security: Validate path is within UPLOAD_DIR
    const resolvedPath = path.resolve(file.storage_path);
    if (!isResolvedPathInsideDir(UPLOAD_DIR, resolvedPath)) {
        return res.status(500).json({ error: 'File path security violation' });
    }

    // Handle HEAD request for PDF preview
    if (isHead) {
        const fs = require('fs');
        res.setHeader('Content-Type', ext === '.pdf' ? 'application/pdf' : 'application/octet-stream');
        res.setHeader('Content-Length', fs.statSync(resolvedPath).size);
        res.setHeader('Accept-Ranges', 'bytes');
        return res.status(200).end();
    }

    if (serveInline) {
        const mime = getInlineContentType(file.original_name);
        if (!mime) {
            return res.download(resolvedPath, file.original_name);
        }
        res.setHeader('Content-Type', mime);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        const base = path.basename(file.original_name);
        res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(base)}`);
        return res.sendFile(resolvedPath);
    }

    res.download(resolvedPath, file.original_name);
});

// 2. Download ALLES als ZIP uit Reverse Share (Authenticated)
apiRouter.get('/reverse/:id/download', authenticateToken, downloadLimiter, async (req, res) => {
    // Wacht op queue
    try {
        await zipQueue.wait();
    } catch (e) {
        return res.status(503).send('Server too busy.');
    }

    // Idempotent release guard so 'finish' + 'close' + 'error' never release twice
    let released = false;
    const release = () => {
        if (!released) {
            released = true;
            zipQueue.release();
        }
    };
    res.on('finish', release);
    res.on('close', release);
    res.on('error', release);

    try {
        const authReq = req as AuthRequest;

        // Check eigenaarschap
        const unifiedCheck = await pool.query(
            'SELECT id FROM shares WHERE id = $1 AND user_id = $2 AND allow_recipient_uploads = TRUE',
            [req.params.id, authReq.user!.id]
        );
        const isUnified = unifiedCheck.rows.length > 0;
        if (!isUnified) {
            const shareCheck = await pool.query(
                'SELECT id FROM reverse_shares WHERE id = $1 AND user_id = $2',
                [req.params.id, authReq.user!.id]
            );
            if (shareCheck.rows.length === 0) return res.status(403).send('Access denied');
        }

        // Only clean files — infected/failed rows may have unlinked storage and would break the zip.
        const files = isUnified
            ? await pool.query(
                `SELECT * FROM files WHERE share_id = $1
                 AND (scan_status IS NULL OR scan_status = 'clean')`,
                [req.params.id]
            )
            : await pool.query(
                `SELECT * FROM files WHERE reverse_share_id = $1
                 AND (scan_status IS NULL OR scan_status = 'clean')`,
                [req.params.id]
            );
        if (files.rows.length === 0) return res.status(404).send('No files');

        const config = await getConfig();
        // Blind-drop (allow_recipient_uploads) and legacy reverse shares never use a prezip: always stream on the fly.
        const archive = new ZipArchive({ zlib: { level: config.zipLevel || 5 } });
        archive.on('error', (err) => {
            console.error('Reverse ZIP archive error:', err);
            release();
            if (!res.headersSent) res.status(500).send('Download failed');
            else res.end();
        });

        res.attachment(`reverse_share_${req.params.id}.zip`);
        archive.pipe(res);

        let folders: FolderRow[] = [];
        if (isUnified) {
            try {
                folders = (await pool.query(
                    'SELECT id, parent_folder_id, name FROM share_folders WHERE share_id = $1',
                    [req.params.id]
                )).rows;
            } catch { /* table may not exist mid-migrate */ }
        }

        const usedNames = new Set<string>();
        for (const f of files.rows) {
            if (!f.storage_path || !isResolvedPathInsideDir(UPLOAD_DIR, path.resolve(f.storage_path))) continue;
            try {
                await fs.access(f.storage_path);
            } catch {
                continue;
            }
            const desired = sanitizeZipEntryPath(
                resolveVirtualFilePath(folders, f.folder_id, f.original_name)
            ) || 'file';
            const entryName = uniqueZipEntryName(usedNames, desired);
            archive.file(f.storage_path, { name: entryName });
        }

        // Audit log voor eigenaar download
        await logAudit(authReq.user!.id, 'reverse_download_zip', 'reverse_share', getParam(req.params.id), req);

        await archive.finalize();

    } catch (e: any) {
        release();
        console.error('Reverse download error:', e);
        if (!res.headersSent) res.status(500).send('Download failed');
    }
});

const publicLimiter = createRateLimiter(60 * 1000, 100, "Too many requests");

// PUBLIC
apiRouter.get('/public/shares/:id', publicLimiter, async (req, res) => {
    const publicId = getParam(req.params.id);
    // Canonical id: real share id, otherwise an alias created by the reverse→shares migration.
    const canonicalId = await resolveShareId(publicId);

    if (!canonicalId) {
        // Safety net: reverse share not migrated yet (or migration failed) → same blind-drop payload.
        const legacy = await loadReverseTarget(pool, publicId);
        if (!legacy) return res.status(404).json({ error: 'Not found' });
        if (legacy.row.expires_at && new Date() > new Date(legacy.row.expires_at)) return res.status(410).json({ error: 'Expired' });
        const cfg = await getConfig();
        return res.json({
            id: legacy.id,
            kind: 'reverse',
            allowRecipientUploads: true,
            name: legacy.row.name,
            message: null,
            protected: !!legacy.row.password_hash,
            thankYouMessage: legacy.row.thank_you_message ?? null,
            maxSize: legacy.row.max_size ?? null,
            files: [],
            appName: cfg.appName,
            view_mode: 'list',
            effectiveViewMode: 'list',
        });
    }

    // 1. Haal ook max_downloads en download_count op
    const share = await pool.query('SELECT name, password_hash, expires_at, message, max_downloads, download_count, view_mode, allow_recipient_uploads, thank_you_message, recipient_max_total FROM shares WHERE id = $1', [canonicalId]);

    if (share.rows.length === 0) return res.status(404).json({ error: 'Not found' });

    const s = share.rows[0];

    // 2. Check Expiratie
    if (s.expires_at && new Date() > new Date(s.expires_at)) return res.status(410).json({ error: 'Expired' });

    // Reverse capability (blind drop): never list files; the client renders the guest upload view.
    if (s.allow_recipient_uploads === true) {
        const cfg = await getConfig();
        return res.json({
            id: canonicalId,
            kind: 'reverse',
            allowRecipientUploads: true,
            name: s.name,
            message: s.message ?? null,
            protected: !!s.password_hash,
            thankYouMessage: s.thank_you_message ?? null,
            maxSize: s.recipient_max_total ?? null,
            files: [],
            appName: cfg.appName,
            view_mode: 'list',
            effectiveViewMode: 'list',
        });
    }

    // 3. Check Download Limiet (Dit zorgt dat de bestanden verborgen blijven)
    if (s.max_downloads && s.download_count >= s.max_downloads) {
        return res.status(410).json({ error: 'Download limit reached' });
    }

    const isProtected = !!s.password_hash;
    const config = await getConfig();
    const files = isProtected
        ? []
        : await listShareFilesForClient(canonicalId);

    // First view (unlocked shares only — password gate counts after verify).
    if (!isProtected) {
        void recordFirstView(makeNotifyDeps(req), canonicalId).catch(() => {});
    }

    res.json({
        id: canonicalId,
        name: s.name,
        message: s.message,
        expiresAt: s.expires_at ?? null,
        protected: isProtected,
        files,
        appName: config.appName,
        view_mode: s.view_mode || 'auto',
        effectiveViewMode: resolveEffectiveViewMode(s.view_mode, files),
    });
});

/**
 * Soft-expiry extend: GET never mutates (mail scanners). POST extends +7 days and clears
 * expiration_notified_at so the next cycle can notify again.
 */
apiRouter.get('/extend/:token', publicLimiter, async (req, res) => {
    if (DEMO_MODE) {
        return res.status(403).json({ error: 'Extending shares is disabled in demo mode.' });
    }
    const token = String(req.params.token || '');
    if (!token || token.length < 16 || token.length > 128) {
        return res.status(404).json({ error: 'Invalid or expired extend link' });
    }
    const tokenHash = hashExtendToken(token);
    const row = await pool.query(
        `SELECT id, name, expires_at, extend_token_hash, extend_token_expires_at
         FROM shares
         WHERE extend_token_hash = $1`,
        [tokenHash]
    );
    if (row.rows.length === 0) {
        return res.status(404).json({ error: 'Invalid or expired extend link' });
    }
    const share = row.rows[0];
    if (share.extend_token_expires_at && new Date(share.extend_token_expires_at) < new Date()) {
        return res.status(410).json({ error: 'This extend link has expired' });
    }
    if (!verifyExtendToken(token, share.extend_token_hash)) {
        return res.status(404).json({ error: 'Invalid or expired extend link' });
    }
    res.json({
        shareId: share.id,
        name: share.name,
        expiresAt: share.expires_at,
        extendDays: 7,
        // Confirmation required — callers must POST to actually extend.
        confirmRequired: true,
    });
});

apiRouter.post('/extend/:token', publicLimiter, async (req, res) => {
    if (DEMO_MODE) {
        return res.status(403).json({ error: 'Extending shares is disabled in demo mode.' });
    }
    const token = String(req.params.token || '');
    if (!token || token.length < 16 || token.length > 128) {
        return res.status(404).json({ error: 'Invalid or expired extend link' });
    }
    const tokenHash = hashExtendToken(token);
    const row = await pool.query(
        `SELECT id, name, expires_at, extend_token_hash, extend_token_expires_at, user_id
         FROM shares WHERE extend_token_hash = $1`,
        [tokenHash]
    );

    if (row.rows.length === 0) {
        return res.status(404).json({ error: 'Invalid or expired extend link' });
    }
    const share = row.rows[0];
    if (!verifyExtendToken(token, share.extend_token_hash)) {
        return res.status(404).json({ error: 'Invalid or expired extend link' });
    }
    if (share.extend_token_expires_at && new Date(share.extend_token_expires_at) < new Date()) {
        return res.status(410).json({ error: 'This extend link has expired' });
    }
    if (share.expires_at === null) {
        return res.status(400).json({ error: 'This share does not expire' });
    }

    const config = await getConfig();
    let newExpiry = computeExtendedExpiry(share.expires_at, 7);
    if (config.maxExpirationVal > 0) {
        const maxExpiry = new Date(Date.now() + getTimeInMs(config.maxExpirationVal, config.maxExpirationUnit));
        if (newExpiry > maxExpiry) newExpiry = maxExpiry;
    }

    const updated = await pool.query(
        `UPDATE shares
         SET expires_at = $1,
             expiration_notified_at = NULL,
             extend_token_hash = NULL,
             extend_token_expires_at = NULL
         WHERE id = $2 AND extend_token_hash = $3
         RETURNING id`,
        [newExpiry, share.id, tokenHash]
    );
    if (updated.rowCount === 0) {
        return res.status(404).json({ error: 'Invalid or expired extend link' });
    }
    await logAudit(share.user_id, 'share.extended', 'share', share.id, req, {
        newExpiresAt: newExpiry.toISOString(),
    });

    const baseUrl = getBaseUrl(config, req);
    res.json({
        success: true,
        expiresAt: newExpiry.toISOString(),
        shareUrl: `${baseUrl}/s/${share.id}`,
        name: share.name,
    });
});

apiRouter.post('/shares/:id/verify', loginLimiter, async (req, res) => {
    const rawId = String(req.params.id || '');
    const id = (await resolveShareId(rawId)) || rawId;
    const result = await pool.query(
        'SELECT password_hash, view_mode, allow_recipient_uploads, expires_at, max_downloads, download_count FROM shares WHERE id = $1',
        [id]
    );

    if (result.rows.length === 0) return res.status(404).json({ error: 'Not found' });
    const share = result.rows[0];
    if (share.expires_at && new Date() > new Date(share.expires_at)) {
        return res.status(410).json({ error: 'Share has expired' });
    }
    if (share.max_downloads != null && share.download_count >= share.max_downloads) {
        return res.status(410).json({ error: 'Download limit reached' });
    }
    if (!share.password_hash) {
        return res.status(400).json({ error: 'Share is not password protected' });
    }

    const passwordShare = req.body?.password;
    if (typeof passwordShare !== 'string') return res.status(400).json({ error: 'Invalid password' });
    const valid = await Bun.password.verify(passwordShare, share.password_hash);

    if (valid) {
        // Maak een token aan dat bewijst dat dit IP/User het wachtwoord kent voor DEZE share
        const accessPayload = { shareId: id, authorized: true };
        const accessToken = jwt.sign(accessPayload, JWT_SECRET, { expiresIn: '1h' }); // 1 uur geldig

        const config = await getConfig();
        const cookieOpts = getSessionCookieOptions(config, 3600000);

        // Zet een HTTP-Only cookie die specifiek is voor deze share
        res.cookie(`share_auth_${id}`, accessToken, {
            httpOnly: cookieOpts.httpOnly,
            secure: cookieOpts.secure,
            sameSite: 'lax', // Lax is nodig zodat de cookie wordt meegestuurd bij normale link-navigatie (downloaden)
            maxAge: 3600000 // 1 uur
        });

        // Reverse capability = blind drop: never expose recipient uploads (4C hardens the remaining routes).
        const files = share.allow_recipient_uploads === true ? [] : await listShareFilesForClient(id);
        if (share.allow_recipient_uploads !== true) {
            void recordFirstView(makeNotifyDeps(req), String(id)).catch(() => {});
        }
        res.json({
            valid: true,
            files,
            view_mode: share.view_mode || 'auto',
            effectiveViewMode: resolveEffectiveViewMode(share.view_mode, files),
        });
    } else {
        res.json({ valid: false });
    }
});

/** Zelfde logica als /shares/:id/files/:fileId; POST /preview-file/:fileId heeft geen /files/ in het pad (IDM matcht vaak op …/files/…). */
const shareFileHandler = async (req: any, res: any) => {
    const { id, fileId } = req.params;
    const rawFileId = String(fileId ?? '');
    if (!/^\d{1,10}$/.test(rawFileId) || Number(rawFileId) < 1 || Number(rawFileId) > 2147483647) {
        return res.status(404).send('Not found');
    }
    const isHead = req.method === 'HEAD';
    /** Browser/preview fetch: geen attachment-dispositie (voorkomt IDM e.d. die de body leeg trekt). */
    const wantInline =
        (typeof req.query.inline === 'string' && req.query.inline === '1') ||
        (typeof req.query.preview === 'string' && req.query.preview === '1');
    /** POST + header of dedicated preview-route (zonder /files/). */
    const previewStreamPost =
        req.previewStreamPost === true ||
        (req.method === 'POST' && String(req.headers['x-preview-stream'] || '').trim() === '1');
    if (req.method === 'POST' && !previewStreamPost) {
        return res.status(405).setHeader('Allow', 'GET, HEAD, OPTIONS, POST').send('POST requires X-Preview-Stream: 1');
    }
    const serveInline = wantInline || previewStreamPost;
    const cookieName = `dl_${id}`;
    const authCookieName = `share_auth_${id}`; // De beveiligingscookie
    const cookies = parseCookies(req);
    const hasDownloaded = cookies[cookieName];

    // 0. Eerst share info ophalen om wachtwoord status te checken
    const shareInfo = await pool.query('SELECT password_hash, user_id, allow_recipient_uploads FROM shares WHERE id = $1', [id]);
    if (shareInfo.rows.length === 0) return res.status(404).send('Share not found');

    // Blind drop (4C): download / inline preview / HEAD / Range / POST preview / /ui/payload are owner-only.
    // Checked before password, counters and cookies so nothing about uploaded content is observable.
    if (isBlindDropShare(shareInfo.rows[0]) && !requesterOwnsShare(req, cookies, shareInfo.rows[0].user_id)) {
        return denyBlindDropPublic(res);
    }

    // BEVEILIGINGS CHECK: Als er een wachtwoord op zit, check het cookie
    if (shareInfo.rows[0].password_hash) {
        let authorized = false;

        // 1. Check Owner Token (Authorization Header or 'token' cookie)
        const authToken = cookies.token || req.headers['authorization']?.split(' ')[1];
        if (authToken) {
            try {
                const user = jwt.verify(authToken, JWT_SECRET) as any;
                // Check if this user owns the share
                const ownerCheck = await pool.query('SELECT id FROM shares WHERE id = $1 AND user_id = $2', [id, user.id]);
                if (ownerCheck.rows.length > 0) {
                    authorized = true;
                }
            } catch (e) {
                // Ignore invalid main token here, we fall back to share password
            }
        }

        // 2. Check Share Password Cookie
        if (!authorized) {
            const authCookie = cookies[authCookieName];
            if (!authCookie) return res.status(403).send('Access Denied: Password required.');

            try {
                const decoded: any = jwt.verify(authCookie, JWT_SECRET);
                if (decoded.shareId !== id) throw new Error('Mismatch');
                authorized = true;
            } catch (e) {
                return res.status(403).send('Access Denied: Session expired.');
            }
        }
    }

    // Stap 1: Metadata checken (nu we weten dat toegang mag)
    const check = await pool.query(
        'SELECT s.max_downloads, s.download_count, s.expires_at, f.storage_path, f.original_name, f.scan_status FROM files f JOIN shares s ON f.share_id = s.id WHERE s.id = $1 AND f.id = $2',
        [id, fileId]
    );

    if (check.rows.length === 0) return res.status(404).send('Not found');
    const data = check.rows[0];
    // Files still being scanned / infected / failed are never served.
    if (data.scan_status && data.scan_status !== 'clean') return res.status(404).send('Not found');

    if (data.expires_at && new Date() > new Date(data.expires_at)) {
        return res.status(410).send('Expired');
    }

    const isOwner = requesterOwnsShare(req, cookies, shareInfo.rows[0].user_id);

    // Stap 2: Teller ophogen indien nodig (preview/inline/HEAD/POST-stream telt niet als download),
    // maar blokkeer altijd wanneer max_downloads is bereikt voor niet-eigenaars.
    if (!isOwner && data.max_downloads != null && data.download_count >= data.max_downloads) {
        return res.status(410).end();
    }
    if (!hasDownloaded && !serveInline && !isHead && !isOwner) {
        const updateRes = await pool.query(
            `UPDATE shares 
             SET download_count = download_count + 1 
             WHERE id = $1 
             AND (max_downloads IS NULL OR download_count < max_downloads)`,
            [id]
        );

        if (updateRes.rowCount === 0) {
            return res.status(410).end();
        }

        void recordFirstDownload(makeNotifyDeps(req), String(id)).catch(() => {});

        // Cookie zetten - Forceer secure wanneer productie of HTTPS app URL
        const cfg = await getConfig();
        res.cookie(cookieName, '1', {
            httpOnly: true,
            sameSite: 'lax',
            secure: getSessionCookieOptions(cfg, 0).secure,
        });
    }

    // Stap 3: Bestand sturen (Force zip for shortcuts)
    const ext = path.extname(data.original_name).toLowerCase();
    if (ext === '.lnk' || ext === '.url') {
        const archive = new ZipArchive({ zlib: { level: 9 } });
        res.setHeader('Content-Type', 'application/zip');
        res.attachment(`${data.original_name}.zip`);
        archive.pipe(res);
        archive.file(data.storage_path, { name: data.original_name });
        await archive.finalize();
        return;
    }

    // Security: Validate path is within UPLOAD_DIR
    const resolvedPath = path.resolve(data.storage_path);
    if (!isResolvedPathInsideDir(UPLOAD_DIR, resolvedPath)) {
        return res.status(500).send('File path security violation');
    }

    // Handle HEAD request for PDF/video preview - detect content type
    if (isHead) {
        let stat;
        try {
            stat = await fs.stat(resolvedPath);
        } catch {
            return res.status(404).send('Not found');
        }
        // Only allowlisted inline types are advertised (SVG/HTML/XML/etc. → octet-stream).
        res.setHeader('Content-Type', getInlineContentType(data.original_name) || 'application/octet-stream');
        res.setHeader('Content-Length', stat.size);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('X-Download-Options', 'noopen');
        return res.status(200).end();
    }

    // Handle Range requests for allowlisted video/audio streaming only
    const rangeMime = getInlineContentType(data.original_name);
    if (req.headers.range && isRangeStreamableMime(rangeMime)) {
        let stat;
        try {
            stat = await fs.stat(resolvedPath);
        } catch {
            return res.status(404).send('Not found');
        }
        const rangeHeader = String(req.headers.range).trim();
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
        if (!match || stat.size === 0) {
            res.setHeader('Content-Range', `bytes */${stat.size}`);
            return res.status(416).end();
        }
        const [, rawStart, rawEnd] = match;
        let start: number;
        let end: number;
        if (rawStart === '' && rawEnd !== '') {
            const suffix = parseInt(rawEnd, 10);
            if (!Number.isFinite(suffix) || suffix <= 0) {
                res.setHeader('Content-Range', `bytes */${stat.size}`);
                return res.status(416).end();
            }
            start = Math.max(0, stat.size - suffix);
            end = stat.size - 1;
        } else {
            start = parseInt(rawStart, 10);
            end = rawEnd ? parseInt(rawEnd, 10) : stat.size - 1;
        }
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= stat.size || end < start) {
            res.setHeader('Content-Range', `bytes */${stat.size}`);
            return res.status(416).end();
        }
        end = Math.min(end, stat.size - 1);
        const chunksize = end - start + 1;

        res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Length', chunksize);
        res.setHeader('Content-Type', rangeMime as string);
        res.status(206);

        const fsSync = require('fs');
        const stream = fsSync.createReadStream(resolvedPath, { start, end });
        stream.on('error', (err: any) => {
            console.error('Range stream error:', err?.message || err);
            if (!res.headersSent) res.status(500).end();
            else res.end();
        });
        stream.pipe(res);
        return;
    }

    // Inline weergave in browser (preview): geen attachment — anders pakken download-managers de stream af
    if (serveInline) {
        // Allowlist only (jpeg/png/webp/gif, pdf, mp4/webm, audio/*). null → SVG/HTML/XML/unknown.
        const inlineMime = getInlineContentType(data.original_name);
        /**
         * POST /ui/payload: response als JSON + base64 i.p.v. ruwe bytes — download-managers koppelen vaak nog aan
         * dezelfde URL; zo is er geen PDF/octet-stream body om te onderscheppen.
         */
        if (req.uiPayload === true) {
            // Cap in-memory base64 previews (PDF/HTML/etc.) — client caps alone are too late.
            const UI_PAYLOAD_MAX_BYTES = 20 * 1024 * 1024;
            const st = await fs.stat(resolvedPath);
            if (st.size > UI_PAYLOAD_MAX_BYTES) {
                return res.status(413).json({ error: 'File too large for inline preview' });
            }
            const buf = await fs.readFile(resolvedPath);
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            return res.json({ t: inlineMime || 'application/octet-stream', d: buf.toString('base64') });
        }
        if (!inlineMime) {
            // Never render SVG/HTML/XML/etc. inline: force download.
            res.setHeader('X-Content-Type-Options', 'nosniff');
            return res.download(resolvedPath, data.original_name);
        }
        res.setHeader('Content-Type', inlineMime);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        const base = path.basename(data.original_name);
        res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(base)}`);
        return res.sendFile(resolvedPath);
    }

    res.download(resolvedPath, data.original_name);
};

/**
 * SPA inline blob: POST JSON { a: shareId, b: fileId } — pad bevat geen shares/files/preview (download-managers matchen vaak op URL).
 */
apiRouter.post('/ui/payload', downloadLimiter, async (req: any, res: any) => {
    const a = req.body?.a;
    const b = req.body?.b;
    if (a == null || a === '' || b == null || b === '') {
        return res.status(400).json({ error: 'Invalid payload' });
    }
    req.params = { id: String(a), fileId: String(b) };
    req.previewStreamPost = true;
    req.uiPayload = true;
    return shareFileHandler(req, res);
});

/** Staged temp-bestand (My Shares → edit): zelfde JSON+base64 als /ui/payload; GET /preview-stage bestaat alleen voor raw download. */
apiRouter.post('/ui/staged', authenticateToken, downloadLimiter, (_req, res) => {
  res.status(410).json({ error: 'Legacy upload endpoint removed; use TUS /api/uploads/tus' });
});

/** Reverse-share bestand (eigenaar): JSON+base64 i.p.v. GET …/reverse/files/:id/download (pdf.js / IDM). */
apiRouter.post('/ui/reverse-file', authenticateToken, downloadLimiter, async (req: any, res: any) => {
    const authReq = req as AuthRequest;
    const fileIdRaw = req.body?.e;
    if (!isValidPgInt4Id(fileIdRaw)) {
        return res.status(400).json({ error: 'Invalid payload' });
    }
    const result = await pool.query(OWNER_REVERSE_FILE_SQL, [fileIdRaw, authReq.user!.id]);
    if (result.rows.length === 0) {
        return res.status(404).json({ error: 'Not found' });
    }
    const row = result.rows[0];
    const ext = path.extname(row.original_name).toLowerCase();
    if (ext === '.lnk' || ext === '.url') {
        return res.status(400).json({ error: 'Preview not available for this type' });
    }
    const resolvedPath = path.resolve(row.storage_path);
    if (!isResolvedPathInsideDir(UPLOAD_DIR, resolvedPath)) {
        return res.status(500).json({ error: 'Invalid path' });
    }
    const dangerousTypes = ['.html', '.htm', '.xhtml', '.svg', '.xml', '.php'];
    if (dangerousTypes.includes(ext)) {
        return res.status(403).json({ error: 'Preview not allowed' });
    }
    const inlineMimes: Record<string, string> = {
        '.pdf': 'application/pdf',
        '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp',
        '.mp4': 'video/mp4', '.webm': 'video/webm'
    };
    const mime = inlineMimes[ext] || 'application/octet-stream';
    const UI_PAYLOAD_MAX_BYTES = 20 * 1024 * 1024;
    const st = await fs.stat(resolvedPath);
    if (st.size > UI_PAYLOAD_MAX_BYTES) {
        return res.status(413).json({ error: 'File too large for inline preview' });
    }
    const buf = await fs.readFile(resolvedPath);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.json({ t: mime, d: buf.toString('base64') });
});

apiRouter.post(
    '/shares/:id/preview-file/:fileId',
    downloadLimiter,
    (req: any, _res: any, next: any) => {
        req.previewStreamPost = true;
        next();
    },
    shareFileHandler
);

apiRouter.all('/shares/:id/files/:fileId', downloadLimiter, shareFileHandler);

/**
 * Thumbnails live in UPLOAD_DIR/<shareId>/thumbs and are only reachable through this route
 * (same access rules as file preview/download; blind-drop shares are owner-only).
 */
apiRouter.get('/shares/:id/files/:fileId/thumbnail', thumbnailLimiter, async (req: any, res: any) => {
    const { id, fileId } = req.params;
    if (!isValidId(id) || !isValidPgInt4Id(fileId)) return res.status(404).send('Not found');

    const shareRes = await pool.query(
        'SELECT user_id, password_hash, expires_at, max_downloads, download_count, allow_recipient_uploads FROM shares WHERE id = $1',
        [id]
    );
    if (shareRes.rows.length === 0) return res.status(404).send('Not found');
    const share = shareRes.rows[0];

    const cookies = parseCookies(req);
    let isOwner = false;
    const authToken = cookies.token || req.headers['authorization']?.split(' ')[1];
    if (authToken) {
        try {
            const user = jwt.verify(authToken, JWT_SECRET) as any;
            isOwner = share.user_id != null && String(user.id) === String(share.user_id);
        } catch { /* not an owner token */ }
    }

    if (!isOwner) {
        // Blind-drop: recipients/public must never see uploaded content.
        if (share.allow_recipient_uploads) return res.status(403).send('Forbidden');
        if (share.expires_at && new Date() > new Date(share.expires_at)) return res.status(410).send('Expired');
        if (share.max_downloads && share.download_count >= share.max_downloads) return res.status(410).send('Download limit reached');
        if (share.password_hash) {
            const authCookie = cookies[`share_auth_${id}`];
            if (!authCookie) return res.status(403).send('Access Denied: Password required.');
            try {
                const decoded: any = jwt.verify(authCookie, JWT_SECRET);
                if (decoded.shareId !== id) throw new Error('Mismatch');
            } catch {
                return res.status(403).send('Access Denied: Session expired.');
            }
        }
    }

    const fileRes = await pool.query(
        'SELECT id, storage_path, original_name, mime_type, scan_status, media_width, media_height FROM files WHERE id = $1 AND share_id = $2',
        [fileId, id]
    );
    const file = fileRes.rows[0];
    if (!file || !file.storage_path) return res.status(404).send('Not found');
    if (file.scan_status && file.scan_status !== 'clean') return res.status(404).send('Not found');
    if (!isThumbnailableFile(file.mime_type, file.original_name)) return res.status(404).send('No thumbnail');

    const sourcePath = path.resolve(file.storage_path);
    if (!isResolvedPathInsideDir(UPLOAD_DIR, sourcePath)) return res.status(500).send('File path security violation');
    const thumbSize = parseThumbnailSize(req.query?.size);
    const thumbPath = getThumbnailPath(UPLOAD_DIR, id, file.id, thumbSize);
    if (!isResolvedPathInsideDir(UPLOAD_DIR, thumbPath)) return res.status(500).send('File path security violation');

    try {
        await fs.access(thumbPath);
    } catch {
        // Older files or high-res (`size=lg`) tiles: build lazily (in-flight deduped) and backfill aspect dimensions.
        const built = await generateThumbnailWithMeta(sourcePath, thumbPath, thumbSize);
        if (!built.ok) return res.status(404).send('No thumbnail');
        if (!file.media_width || !file.media_height) {
            void pool.query(
                `UPDATE files SET media_width = COALESCE(media_width, $1), media_height = COALESCE(media_height, $2) WHERE id = $3`,
                [built.width, built.height, file.id]
            ).catch(() => { });
        }
    }

    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.sendFile(thumbPath);
});

// GUEST UPLOAD
apiRouter.get('/public/reverse/:id', async (req, res) => {
    const id = getParam(req.params.id);
    if (!isValidId(id)) return res.status(400).json({ error: 'Invalid link ID format' });
    // Unified shares first (alias-aware), legacy reverse_shares as fallback.
    const target = await loadReverseTarget(pool, id);
    if (!target) return res.status(404).json({ error: 'Not found' });
    const share = target.row;
    if (share.expires_at && new Date() > new Date(share.expires_at)) return res.status(410).json({ error: 'Expired' });

    const config = await getConfig();
    res.json({
        id: target.id,
        name: share.name,
        message: share.message ?? null,
        maxSize: share.max_size,
        protected: !!share.password_hash,
        thankYouMessage: share.thank_you_message,
        appName: config.appName
    });
});

// Old `/r/:id` links that collided with a share id resolve through share_id_aliases.
// The frontend /r/:id redirect calls this to learn the canonical `/s/:id`.
apiRouter.get('/public/reverse/:id/resolve', publicLimiter, async (req, res) => {
    const id = getParam(req.params.id);
    if (!isValidId(id)) return res.status(400).json({ error: 'Invalid link ID format' });
    const target = await loadReverseTarget(pool, id);
    if (target) return res.json({ id: target.id });
    // Not a reverse share: still honour aliases/plain shares so the redirect lands on a sensible page.
    const canonical = await resolveShareId(id);
    if (!canonical) return res.status(404).json({ error: 'Not found' });
    res.json({ id: canonical });
});

apiRouter.post('/public/reverse/:id/verify', loginLimiter, async (req, res) => {
    const publicId = getParam(req.params.id);
    if (!isValidId(publicId)) return res.status(400).json({ error: 'Invalid link ID format' });
    const target = await loadReverseTarget(pool, publicId);
    if (!target) return res.status(404).json({ error: 'Not found' });
    if (target.row.expires_at && new Date() > new Date(target.row.expires_at)) {
        return res.status(410).json({ error: 'Expired' });
    }
    const id = target.id;
    const result = { rows: [target.row] };

    const passwordRev = req.body?.password;
    if (typeof passwordRev !== 'string') return res.status(400).json({ error: 'Invalid password' });
    const valid = result.rows[0].password_hash
        ? await Bun.password.verify(passwordRev, result.rows[0].password_hash)
        : true;

    if (valid) {
        // Scoped nst1 upload token only — do not mint session-shaped JWTs without a user id.
        const uploadToken = issueShareToken({ shareId: id, scope: 'upload', ttlSec: 3600 }, JWT_SECRET);
        res.json({ valid: true, uploadToken });
    } else {
        res.json({ valid: false });
    }
});

/** Cookie-loze upload token for reverse/unified shares (open or after password). */
apiRouter.post('/public/shares/:id/upload-token', loginLimiter, async (req, res) => {
    const id = getParam(req.params.id);
    if (!isValidId(id)) return res.status(400).json({ error: 'Invalid link ID format' });

    try {
        // Unified shares (alias-aware) and legacy reverse_shares.
        const target = await loadReverseTarget(pool, id);
        let share: any = target ? { ...target.row, allow_recipient_uploads: true } : null;
        let uploadShareId = target ? target.id : id;

        if (!share) {
            // Exists but does not accept uploads → 403; unknown → 404.
            const canonical = await resolveShareId(id);
            if (!canonical) return res.status(404).json({ error: 'Not found' });
            uploadShareId = canonical;
            share = { allow_recipient_uploads: false };
        }

        if (!share.allow_recipient_uploads) {
            return res.status(403).json({ error: 'Uploads not allowed on this share' });
        }
        if (share.expires_at && new Date() > new Date(share.expires_at)) {
            return res.status(410).json({ error: 'Expired' });
        }

        if (share.password_hash) {
            const password = req.body?.password;
            if (typeof password !== 'string') return res.status(400).json({ error: 'Password required' });
            const ok = await Bun.password.verify(password, share.password_hash);
            if (!ok) return res.status(401).json({ error: 'Invalid password' });
        }

        const uploadToken = issueShareToken({ shareId: uploadShareId, scope: 'upload', ttlSec: 3600 }, JWT_SECRET);
        res.json({ uploadToken, expiresIn: 3600 });
    } catch (e) {
        console.error('upload-token error:', e);
        res.status(500).json({ error: 'Server error' });
    }
});

// REVERSE SHARE CHUNKED UPLOAD (GUEST)

// STAP 1: Init Guest Upload (JSON only — no file body; size limits apply on /chunk)
apiRouter.post('/public/reverse/:id/init', uploadLimiter, (_req, res) => {
  res.status(410).json({ error: 'Legacy upload endpoint removed; use TUS /api/uploads/tus' });
});

// STAP 2: Chunk Guest Upload
apiRouter.post('/public/reverse/:id/chunk', uploadLimiter, (_req, res) => {
  res.status(410).json({ error: 'Legacy upload endpoint removed; use TUS /api/uploads/tus' });
});

// STAP 3: Finalize Guest Upload
// ROBUUSTE GAST UPLOAD - FINALIZE
apiRouter.post('/public/reverse/:id/finalize', uploadLimiter, (_req, res) => {
  res.status(410).json({ error: 'Legacy upload endpoint removed; use TUS /api/uploads/tus' });
});

// --- CLI ---
async function runCLI() {
    const args = process.argv.slice(2);
    if (args.length === 0) return;
    const command = args[0]; const params = args.slice(1);
    console.log('--- Nexo Share CLI v2.0 ---');

    try {
        if (command === 'help') {
            console.log('\nUser Management:');
            console.log('  list-users                               - Show all users');
            console.log('  create-user <email> <name> <pass> <adm?> - Create new user (adm?=true/false)');
            console.log('  set-admin <email> <true/false>           - Promote or demote user');
            console.log('  reset-password <email> <newpass>         - Force reset password');
            console.log('  delete-user <email>                      - Delete user and their data');
            console.log('  2fa-disable <email>                      - Emergency disable 2FA for user');

            console.log('\nConfiguration (General):');
            console.log('  config-list                              - Show all current settings');
            console.log('  config-get <key>                         - Show single value');
            console.log('  config-set <key> <value>                 - Set value (auto-detects bool/number)');
            console.log('  config-unset <key>                       - Remove key (reset to default)');
            console.log('  setup-reset                              - Set setup_completed=false (Force Wizard)');

            console.log('\nConfiguration (Bulk Helpers):');
            console.log('  config-smtp <host> <port> <user> <pass> <from> <secure?> - Set all SMTP settings');
            console.log('  config-sso <issuer> <client_id> <secret>                 - Set OIDC settings');
            console.log('  config-sso-admin-groups <g1> [g2...]                     - SSO groups that grant admin (empty = skip policy)');
            console.log('  security-toggle <feature> <true/false>                   - Features: 2fa, passkeys, reset');

            console.log('\nSystem:');
            console.log('  cleanup                                  - Run manual garbage collection');
            console.log('  system-info                              - Show server environment info');
        }

        // --- USER COMMANDS ---
        else if (command === 'list-users') { const r = await pool.query('SELECT id, email, name, is_admin, totp_enabled FROM users'); console.table(r.rows); }
        else if (command === 'create-user') {
            if (params.length < 4) { console.log('Usage: create-user <email> <name> <pass> <is_admin>'); return; }
            await pool.query('INSERT INTO users (email, name, password_hash, is_admin) VALUES ($1, $2, $3, $4)', [params[0], params[1], await Bun.password.hash(params[2]), params[3] === 'true']);
            console.log(`User ${params[0]} created.`);
        }
        else if (command === 'set-admin') { await pool.query('UPDATE users SET is_admin=$1 WHERE email=$2', [params[1] === 'true', params[0]]); console.log(`Admin status for ${params[0]} set to ${params[1]}`); }
        else if (command === 'reset-password') { await pool.query('UPDATE users SET password_hash=$1 WHERE email=$2', [await Bun.password.hash(params[1]), params[0]]); console.log(`Password reset for ${params[0]}`); }
        else if (command === 'delete-user') { await pool.query('DELETE FROM users WHERE email=$1', [params[0]]); console.log(`User ${params[0]} deleted.`); }
        else if (command === '2fa-disable') {
            const r = await pool.query('SELECT id FROM users WHERE email=$1', [params[0]]);
            if (r.rows.length === 0) console.log('User not found');
            else { await pool.query('UPDATE users SET totp_secret=NULL,totp_enabled=FALSE,backup_codes=NULL WHERE id=$1', [r.rows[0].id]); console.log(`2FA disabled for ${params[0]}`); }
        }

        // --- CONFIG COMMANDS ---
        else if (command === 'config-list') {
            const r = await pool.query('SELECT data, setup_completed FROM config WHERE id=1');
            const c = r.rows[0]?.data || {};
            // Mask secrets
            if (c.smtpPass) c.smtpPass = '********';
            if (c.oidcSecret) c.oidcSecret = '********';
            console.log('Setup Completed:', r.rows[0]?.setup_completed);
            console.table(Object.entries(c).map(([k, v]) => ({ Key: k, Value: String(v).substring(0, 50) })));
        }
        else if (command === 'config-get') {
            const r = await pool.query('SELECT data FROM config WHERE id=1');
            console.log(r.rows[0]?.data?.[params[0]] ?? 'Not set');
        }
        else if (command === 'config-set') {
            if (params.length < 2) { console.log('Usage: config-set <key> <value>'); return; }
            const r = await pool.query('SELECT data FROM config WHERE id=1');
            const c = r.rows[0]?.data || {};
            let v: any = params[1];

            // Smart Type Detection
            if (v === 'true') v = true;
            else if (v === 'false') v = false;
            // Alleen naar nummer converteren als het geen wachtwoord/secret/host is
            else if (params[0] === 'ssoAdminGroups' && params[1].startsWith('[')) {
                try {
                    v = JSON.parse(params[1]);
                } catch {
                    console.log('Invalid JSON for ssoAdminGroups');
                    return;
                }
            }
            else if (params[0] === 'ssoAdminGroups') {
                v = params.slice(1).join(' ').split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
            }
            else if (!isNaN(Number(v)) && !['smtpPass', 'oidcSecret', 'smtpUser', 'smtpHost', 'appName'].includes(params[0])) {
                v = Number(v);
            }

            c[params[0]] = v;
            await pool.query('UPDATE config SET data=$1 WHERE id=1', [c]);
            console.log(`Set ${params[0]} = ${v} [Type: ${typeof v}]`);
        }
        else if (command === 'config-unset') {
            const r = await pool.query('SELECT data FROM config WHERE id=1');
            const c = r.rows[0]?.data || {};
            if (c[params[0]] !== undefined) {
                delete c[params[0]];
                await pool.query('UPDATE config SET data=$1 WHERE id=1', [c]);
                console.log(`Key '${params[0]}' removed (reset to default).`);
            } else {
                console.log('Key not found.');
            }
        }
        else if (command === 'setup-reset') {
            await pool.query('UPDATE config SET setup_completed = FALSE WHERE id=1');
            console.log('✅ Setup wizard re-enabled. Reload the page to see the wizard.');
        }

        // --- BULK HELPERS ---
        else if (command === 'config-smtp') {
            if (params.length < 5) { console.log('Usage: config-smtp <host> <port> <user> <pass> <from> [secure=true]'); return; }
            const r = await pool.query('SELECT data FROM config WHERE id=1');
            const c = r.rows[0]?.data || {};
            c.smtpHost = params[0];
            c.smtpPort = parseInt(params[1]);
            c.smtpUser = params[2];
            c.smtpPass = params[3];
            c.smtpFrom = params[4];
            c.smtpSecure = params[5] === 'true';
            await pool.query('UPDATE config SET data=$1 WHERE id=1', [c]);
            console.log('✅ SMTP configuration updated.');
        }
        else if (command === 'config-sso') {
            if (params.length < 3) { console.log('Usage: config-sso <issuer_url> <client_id> <client_secret>'); return; }
            const r = await pool.query('SELECT data FROM config WHERE id=1');
            const c = r.rows[0]?.data || {};
            c.ssoEnabled = true;
            c.oidcIssuer = params[0];
            c.oidcClientId = params[1];
            c.oidcSecret = params[2];
            await pool.query('UPDATE config SET data=$1 WHERE id=1', [c]);
            console.log('✅ SSO configuration updated & enabled.');
        }
        else if (command === 'config-sso-admin-groups') {
            const r = await pool.query('SELECT data FROM config WHERE id=1');
            const c = r.rows[0]?.data || {};
            c.ssoAdminGroups = params.filter(Boolean);
            await pool.query('UPDATE config SET data=$1 WHERE id=1', [c]);
            console.log('✅ SSO admin groups:', c.ssoAdminGroups);
        }
        else if (command === 'security-toggle') {
            const feature = params[0];
            const enabled = params[1] === 'true';
            const r = await pool.query('SELECT data FROM config WHERE id=1');
            const c = r.rows[0]?.data || {};

            if (feature === '2fa') c.require2FA = enabled;
            else if (feature === 'passkeys') c.allowPasskeys = enabled;
            else if (feature === 'reset') c.allowPasswordReset = enabled;
            else { console.log('Unknown feature. Use: 2fa, passkeys, or reset'); return; }

            await pool.query('UPDATE config SET data=$1 WHERE id=1', [c]);
            console.log(`Security feature '${feature}' set to ${enabled}`);
        }

        // --- SYSTEM ---
        else if (command === 'cleanup') {
            console.log('🧹 Starting manual cleanup...');
            await cleanupOrphanedFolders();
            await cleanupOrphanedGuestFiles();
            await cleanupOrphanedShareFiles();
            console.log('✅ Manual cleanup finished.');
        }
        else if (command === 'system-info') {
            const config = await getConfig();
            console.log('\n--- System Info ---');
            console.log(`App Name:      ${config.appName}`);
            console.log(`App URL:       ${config.appUrl}`);
            console.log(`Environment:   ${process.env.NODE_ENV || 'development'}`);
            console.log(`Upload Dir:    ${UPLOAD_DIR}`);
            console.log(`SMTP Status:   ${config.smtpHost ? 'Configured' : 'Not configured'}`);
            console.log(`Timezone:      ${process.env.TZ || 'UTC'}`);
            console.log(`DB Host:       ${process.env.DB_HOST}:${process.env.DB_PORT}`);
        }
        else console.log('Unknown command. Type "help" for a list of commands.');

    } catch (e: any) {
        console.error('CLI Error:', e.message);
    } finally {
        await pool.end();
        process.exit(0);
    }
}

async function migrateFolderPathSplit(client: PoolClient) {
    const files = await client.query(
        `SELECT id, share_id, original_name FROM files
         WHERE share_id IS NOT NULL AND folder_id IS NULL AND original_name LIKE '%/%'
         ORDER BY id`
    );
    const folderCache = new Map<string, string>();

    const resolveFolder = async (shareId: string, parentId: string | null, name: string): Promise<string> => {
        const key = `${shareId}\u0000${parentId ?? ''}\u0000${name.toLowerCase()}`;
        const cached = folderCache.get(key);
        if (cached) return cached;
        const existing = await client.query(
            `SELECT id FROM share_folders WHERE share_id = $1 AND lower(name) = lower($3) AND parent_folder_id IS NOT DISTINCT FROM $2::uuid`,
            [shareId, parentId, name]
        );
        let folderId: string;
        if (existing.rows.length > 0) {
            folderId = existing.rows[0].id;
        } else {
            const inserted = await client.query(
                `INSERT INTO share_folders (share_id, parent_folder_id, name) VALUES ($1, $2, $3) RETURNING id`,
                [shareId, parentId, name]
            );
            folderId = inserted.rows[0].id;
        }
        folderCache.set(key, folderId);
        return folderId;
    };

    for (const row of files.rows) {
        const { dirs, base } = splitPathSegments(String(row.original_name));
        if (!base) continue;
        let parentId: string | null = null;
        for (const dir of dirs) {
            parentId = await resolveFolder(row.share_id, parentId, dir);
        }
        await client.query(`UPDATE files SET folder_id = $1, original_name = $2 WHERE id = $3`, [parentId, base, row.id]);
    }
}

async function initDB() {
    let retries = 5;
    while (retries > 0) {
        try {
            // STAP 1: Database Connectie
            const client = await pool.connect();
            try {
                // 1a. Basis Tabellen (Create if not exists)
                await client.query(`
                    CREATE TABLE IF NOT EXISTS users (
                        id SERIAL PRIMARY KEY, 
                        email VARCHAR(255) UNIQUE, 
                        password_hash VARCHAR(255), 
                        name VARCHAR(255), 
                        is_admin BOOLEAN DEFAULT FALSE, 
                        totp_secret TEXT,
                        totp_enabled BOOLEAN DEFAULT FALSE,
                        backup_codes TEXT,
                        created_at TIMESTAMP DEFAULT NOW()
                    );
                    CREATE TABLE IF NOT EXISTS shares (id VARCHAR(32) PRIMARY KEY, user_id INTEGER, name VARCHAR(255), password_hash VARCHAR(255), expires_at TIMESTAMP, recipients TEXT, message TEXT, max_downloads INTEGER, download_count INTEGER DEFAULT 0, created_at TIMESTAMP DEFAULT NOW());
                    CREATE TABLE IF NOT EXISTS config (id INTEGER PRIMARY KEY, data JSONB);
                    CREATE TABLE IF NOT EXISTS reverse_shares (id VARCHAR(32) PRIMARY KEY, user_id INTEGER, name VARCHAR(255), max_size BIGINT, expires_at TIMESTAMP, password_hash VARCHAR(255), notify_email BOOLEAN, created_at TIMESTAMP DEFAULT NOW());
                    CREATE TABLE IF NOT EXISTS contacts (id SERIAL PRIMARY KEY, user_id INTEGER, email VARCHAR(255), created_at TIMESTAMP DEFAULT NOW(), UNIQUE(user_id, email));
                    CREATE TABLE IF NOT EXISTS files (
                        id SERIAL PRIMARY KEY, share_id VARCHAR(32) REFERENCES shares(id) ON DELETE CASCADE ON UPDATE CASCADE, 
                        reverse_share_id VARCHAR(32) REFERENCES reverse_shares(id) ON DELETE CASCADE ON UPDATE CASCADE, 
                        filename VARCHAR(255), original_name VARCHAR(255), size BIGINT, mime_type VARCHAR(100), storage_path VARCHAR(500), created_at TIMESTAMP DEFAULT NOW()
                    );
                    CREATE TABLE IF NOT EXISTS sso_tokens (
                        id SERIAL PRIMARY KEY,
                        nonce VARCHAR(64) UNIQUE NOT NULL,
                        token TEXT NOT NULL,
                        user_data JSONB NOT NULL,
                        expires_at TIMESTAMP NOT NULL,
                        created_at TIMESTAMP DEFAULT NOW()
                    );
                    CREATE INDEX IF NOT EXISTS idx_sso_tokens_nonce ON sso_tokens(nonce);
                    CREATE INDEX IF NOT EXISTS idx_sso_tokens_expires ON sso_tokens(expires_at);
                    
                    CREATE TABLE IF NOT EXISTS passkeys (
                        id SERIAL PRIMARY KEY,
                        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                        credential_id TEXT UNIQUE NOT NULL,
                        public_key TEXT NOT NULL,
                        counter BIGINT DEFAULT 0,
                        name VARCHAR(255),
                        created_at TIMESTAMP DEFAULT NOW()
                    );
                    CREATE INDEX IF NOT EXISTS idx_passkeys_user ON passkeys(user_id);
                    CREATE INDEX IF NOT EXISTS idx_passkeys_credential ON passkeys(credential_id);

                    CREATE TABLE IF NOT EXISTS password_reset_tokens (
                        id SERIAL PRIMARY KEY,
                        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                        token VARCHAR(64) UNIQUE NOT NULL,
                        expires_at TIMESTAMP NOT NULL,
                        used BOOLEAN DEFAULT FALSE,
                        created_at TIMESTAMP DEFAULT NOW()
                    );
                    CREATE INDEX IF NOT EXISTS idx_reset_tokens ON password_reset_tokens(token);
                    CREATE INDEX IF NOT EXISTS idx_reset_expires ON password_reset_tokens(expires_at);
                    CREATE TABLE IF NOT EXISTS audit_logs (
                        id SERIAL PRIMARY KEY,
                        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                        action VARCHAR(50) NOT NULL,
                        resource_type VARCHAR(50),
                        resource_id VARCHAR(255),
                        ip_address VARCHAR(45),
                        user_agent TEXT,
                        details JSONB,
                        created_at TIMESTAMP DEFAULT NOW()
                    );
                    CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_logs(user_id);
                    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
                    CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(action);
                    
                    -- Performance indexen
                    CREATE INDEX IF NOT EXISTS idx_shares_user_created ON shares(user_id, created_at DESC);
                    CREATE INDEX IF NOT EXISTS idx_shares_expires ON shares(expires_at) WHERE expires_at IS NOT NULL;
                    CREATE INDEX IF NOT EXISTS idx_files_share ON files(share_id);
                    CREATE INDEX IF NOT EXISTS idx_files_reverse ON files(reverse_share_id);
                    CREATE INDEX IF NOT EXISTS idx_reverse_user ON reverse_shares(user_id);
                    CREATE INDEX IF NOT EXISTS idx_contacts_user_email ON contacts(user_id, email);
                `);

                // 1b. AUTO-HEALING / MIGRATIES (Dit lost je fout op)
                // We proberen altijd kolommen toe te voegen die in nieuwere versies zijn geïntroduceerd.
                // 'IF NOT EXISTS' zorgt dat dit geen fout geeft als ze er al zijn.
                const schemaFixes = [
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS max_downloads INTEGER`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS download_count INTEGER DEFAULT 0`,
                    `ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret TEXT`,
                    `ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled BOOLEAN DEFAULT FALSE`,
                    `ALTER TABLE users ADD COLUMN IF NOT EXISTS backup_codes TEXT`,
                    `ALTER TABLE reverse_shares ADD COLUMN IF NOT EXISTS thank_you_message TEXT`,
                    `ALTER TABLE config ADD COLUMN IF NOT EXISTS setup_completed BOOLEAN DEFAULT FALSE`,
                    `ALTER TABLE config ADD COLUMN IF NOT EXISTS smtp_from TEXT`,
                    `ALTER TABLE config ADD COLUMN IF NOT EXISTS smtp_starttls BOOLEAN DEFAULT TRUE`,
                    `ALTER TABLE config ADD COLUMN IF NOT EXISTS smtp_allow_local BOOLEAN DEFAULT FALSE`,
                    `ALTER TABLE config ADD COLUMN IF NOT EXISTS clamav_must_scan BOOLEAN DEFAULT FALSE`,
                    `ALTER TABLE config ADD COLUMN IF NOT EXISTS trust_proxy BOOLEAN DEFAULT FALSE`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS prezip_status VARCHAR(20)`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS prezip_manifest VARCHAR(64)`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS prezip_size BIGINT`,
                    `ALTER TABLE reverse_shares ADD COLUMN IF NOT EXISTS prezip_status VARCHAR(20)`,
                    `ALTER TABLE reverse_shares ADD COLUMN IF NOT EXISTS prezip_manifest VARCHAR(64)`,
                    `ALTER TABLE reverse_shares ADD COLUMN IF NOT EXISTS prezip_size BIGINT`,
                    `ALTER TABLE users ADD COLUMN IF NOT EXISTS oidc_groups JSONB`,
                    `ALTER TABLE users ADD COLUMN IF NOT EXISTS oidc_groups_synced_at TIMESTAMPTZ`,

                    // Fase 1: foundation
                    `CREATE EXTENSION IF NOT EXISTS "pgcrypto"`,
                    `CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT NOW())`,
                    `CREATE TABLE IF NOT EXISTS dashboard_collections (
                        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                        user_id INTEGER NOT NULL,
                        name VARCHAR(255) NOT NULL,
                        color VARCHAR(32),
                        icon VARCHAR(64),
                        created_at TIMESTAMP DEFAULT NOW()
                    )`,
                    `CREATE INDEX IF NOT EXISTS idx_dashboard_collections_user ON dashboard_collections(user_id)`,
                    `CREATE TABLE IF NOT EXISTS pending_file_deletions (
                        id SERIAL PRIMARY KEY,
                        storage_path VARCHAR(500) NOT NULL,
                        created_at TIMESTAMP DEFAULT NOW()
                    )`,
                    `DO $$ BEGIN
                        IF (SELECT character_maximum_length FROM information_schema.columns
                            WHERE table_schema = current_schema() AND table_name = 'shares' AND column_name = 'id') < 64 THEN
                            ALTER TABLE shares ALTER COLUMN id TYPE VARCHAR(64);
                        END IF;
                    END $$`,
                    `DO $$ BEGIN
                        IF (SELECT character_maximum_length FROM information_schema.columns
                            WHERE table_schema = current_schema() AND table_name = 'reverse_shares' AND column_name = 'id') < 64 THEN
                            ALTER TABLE reverse_shares ALTER COLUMN id TYPE VARCHAR(64);
                        END IF;
                    END $$`,
                    `DO $$ BEGIN
                        IF (SELECT character_maximum_length FROM information_schema.columns
                            WHERE table_schema = current_schema() AND table_name = 'files' AND column_name = 'reverse_share_id') < 64 THEN
                            ALTER TABLE files ALTER COLUMN reverse_share_id TYPE VARCHAR(64);
                        END IF;
                    END $$`,
                    `DO $$ BEGIN
                        IF (SELECT character_maximum_length FROM information_schema.columns
                            WHERE table_schema = current_schema() AND table_name = 'files' AND column_name = 'share_id') < 64 THEN
                            ALTER TABLE files ALTER COLUMN share_id TYPE VARCHAR(64);
                        END IF;
                    END $$`,
                    `CREATE TABLE IF NOT EXISTS share_folders (
                        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                        share_id VARCHAR(64) NOT NULL REFERENCES shares(id) ON DELETE CASCADE ON UPDATE CASCADE,
                        parent_folder_id UUID REFERENCES share_folders(id) ON DELETE CASCADE,
                        name VARCHAR(255) NOT NULL,
                        created_at TIMESTAMP DEFAULT NOW()
                    )`,
                    `CREATE INDEX IF NOT EXISTS idx_share_folders_share ON share_folders(share_id)`,
                    `CREATE INDEX IF NOT EXISTS idx_share_folders_parent ON share_folders(parent_folder_id)`,
                    `DROP INDEX IF EXISTS uq_share_folders_root_name`,
                    `DROP INDEX IF EXISTS uq_share_folders_child_name`,
                    `CREATE UNIQUE INDEX IF NOT EXISTS uq_share_folders_root_name_ci ON share_folders(share_id, lower(name)) WHERE parent_folder_id IS NULL`,
                    `CREATE UNIQUE INDEX IF NOT EXISTS uq_share_folders_child_name_ci ON share_folders(parent_folder_id, lower(name)) WHERE parent_folder_id IS NOT NULL`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS is_live BOOLEAN DEFAULT FALSE`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS allow_recipient_uploads BOOLEAN DEFAULT FALSE`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS view_mode VARCHAR(16) DEFAULT 'auto'`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS strip_exif BOOLEAN DEFAULT FALSE`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS zip_version INTEGER DEFAULT 0`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS zip_status VARCHAR(16) DEFAULT 'none'`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS collection_id UUID`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS expiration_notified_at TIMESTAMPTZ`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS recipient_max_file_size BIGINT`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS recipient_max_total BIGINT`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS allowed_mime_prefixes TEXT`,
                    `ALTER TABLE files ADD COLUMN IF NOT EXISTS folder_id UUID REFERENCES share_folders(id) ON DELETE SET NULL`,
                    `ALTER TABLE files ADD COLUMN IF NOT EXISTS scan_status VARCHAR(16) DEFAULT 'clean'`,
                    `ALTER TABLE files ADD COLUMN IF NOT EXISTS uploaded_by_recipient BOOLEAN DEFAULT FALSE`,
                    `ALTER TABLE files ADD COLUMN IF NOT EXISTS upload_token_jti VARCHAR(64)`,
                    `ALTER TABLE files ADD COLUMN IF NOT EXISTS scan_updated_at TIMESTAMPTZ`,
                    `ALTER TABLE files ADD COLUMN IF NOT EXISTS public_id UUID DEFAULT gen_random_uuid()`,
                    `ALTER TABLE files ADD COLUMN IF NOT EXISTS media_width INTEGER`,
                    `ALTER TABLE files ADD COLUMN IF NOT EXISTS media_height INTEGER`,
                    `ALTER TABLE users ADD COLUMN IF NOT EXISTS presets JSONB DEFAULT '[]'::jsonb`,
                    `CREATE INDEX IF NOT EXISTS idx_files_folder ON files(folder_id)`,
                    `CREATE UNIQUE INDEX IF NOT EXISTS uq_files_public_id ON files(public_id)`,
                    `DO $$ BEGIN
                        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shares_capability_mutex') THEN
                            ALTER TABLE shares ADD CONSTRAINT shares_capability_mutex CHECK (NOT (is_live AND allow_recipient_uploads));
                        END IF;
                    END $$`,

                    // Fase 4A: reverse_shares → unified shares
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS notify_email BOOLEAN DEFAULT FALSE`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS thank_you_message TEXT`,
                    // Fase 5: webhooks + soft-expiry extend tokens
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS webhook_url TEXT`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS notify_first_view BOOLEAN DEFAULT FALSE`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS notify_first_download BOOLEAN DEFAULT FALSE`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS notify_recipient_upload BOOLEAN DEFAULT FALSE`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS notify_expiry BOOLEAN DEFAULT TRUE`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS first_viewed_at TIMESTAMPTZ`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS first_downloaded_at TIMESTAMPTZ`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS extend_token_hash VARCHAR(64)`,
                    `ALTER TABLE shares ADD COLUMN IF NOT EXISTS extend_token_expires_at TIMESTAMPTZ`,
                    // ON UPDATE CASCADE so renaming a share slug keeps its aliases pointing at it.
                    `CREATE TABLE IF NOT EXISTS share_id_aliases (
                        alias_id VARCHAR(64) PRIMARY KEY,
                        share_id VARCHAR(64) NOT NULL REFERENCES shares(id) ON DELETE CASCADE ON UPDATE CASCADE,
                        created_at TIMESTAMPTZ DEFAULT NOW()
                    )`,
                    `CREATE INDEX IF NOT EXISTS idx_share_id_aliases_share ON share_id_aliases(share_id)`,
                    `CREATE INDEX IF NOT EXISTS idx_shares_soft_expiry ON shares (expires_at) WHERE expiration_notified_at IS NULL AND expires_at IS NOT NULL`,
                ];

                for (const fix of schemaFixes) {
                    try {
                        await client.query(fix);
                    } catch (migrationErr: any) {
                        // We loggen alleen een waarschuwing, we laten de app niet crashen hierop
                        console.warn(`⚠️ Auto-fix waarschuwing (niet kritiek): ${migrationErr.message}`);
                    }
                }

                try {
                    const migrated = await runDataMigration(pool, '2026_folder_path_split', migrateFolderPathSplit);
                    if (migrated) console.log('✅ Data migration 2026_folder_path_split applied');
                } catch (dataMigrErr: any) {
                    console.warn(`⚠️ Data migration 2026_folder_path_split failed (will retry on next boot): ${dataMigrErr.message}`);
                }

                // Outbound shares are mutable by default: backfill is_live for non-reverse rows.
                try {
                    const migrated = await runDataMigration(pool, '2026_outbound_live_default', async (migClient) => {
                        await migClient.query(
                            `UPDATE shares SET is_live = TRUE
                             WHERE allow_recipient_uploads = FALSE AND is_live = FALSE`
                        );
                    });
                    if (migrated) console.log('✅ Data migration 2026_outbound_live_default applied');
                } catch (liveMigrErr: any) {
                    console.warn(`⚠️ Data migration 2026_outbound_live_default failed (will retry on next boot): ${liveMigrErr.message}`);
                }

                // Fase 4A: fold reverse_shares into shares (allow_recipient_uploads) + alias table for id collisions.
                try {
                    let aliasCount = 0;
                    const migrated = await runDataMigration(pool, REVERSE_TO_SHARES_MIGRATION_ID, async (migClient) => {
                        const outcome = await migrateReverseSharesToShares(migClient);
                        aliasCount = outcome.aliases.length;
                        console.log(`   ↳ ${outcome.migrated} reverse share(s) moved to shares (${aliasCount} id alias(es))`);
                    });
                    if (migrated) console.log(`✅ Data migration ${REVERSE_TO_SHARES_MIGRATION_ID} applied`);
                } catch (reverseMigrErr: any) {
                    console.warn(`⚠️ Data migration ${REVERSE_TO_SHARES_MIGRATION_ID} failed (will retry on next boot; public reverse API falls back to reverse_shares): ${reverseMigrErr.message}`);
                }

                try {
                    const cfgRow = await client.query('SELECT data FROM config WHERE id = 1');
                    const cfgData = cfgRow.rows[0]?.data;
                    if (cfgData && typeof cfgData === 'object') {
                        let changed = false;
                        if (cfgData.clamavMustScan === true && cfgData.clamavScanInternalShares === undefined) {
                            cfgData.clamavScanInternalShares = true;
                            changed = true;
                        }
                        if (!Array.isArray(cfgData.ssoAdminGroups)) {
                            cfgData.ssoAdminGroups = [];
                            changed = true;
                        }
                        if (changed) {
                            await client.query('UPDATE config SET data = $1 WHERE id = 1', [cfgData]);
                        }
                    }
                } catch (cfgMigrErr: any) {
                    console.warn(`⚠️ Config JSON migration warning: ${cfgMigrErr.message}`);
                }

                // 1c. Admin Check & Setup
                const adminCheck = await client.query('SELECT COUNT(*) FROM users');
                if (adminCheck.rows && adminCheck.rows.length > 0) {
                    if (DEMO_MODE) {
                        const demoHash = await Bun.password.hash('demo');
                        if (parseInt(adminCheck.rows[0].count) === 0) {
                            await client.query(
                                `INSERT INTO users (email, password_hash, name, is_admin) VALUES ($1, $2, $3, $4)`,
                                ['demo@nexoshare.nl', demoHash, 'Demo Admin', true]
                            );
                            console.log('✅ [DEMO] Demo user created: demo@nexoshare.nl / demo');
                        } else {
                            await client.query(
                                `UPDATE users SET password_hash = $1, email = 'demo@nexoshare.nl' WHERE id = 1`,
                                [demoHash]
                            );
                            console.log('✅ [DEMO] User id 1 password reset to "demo" (demo@nexoshare.nl).');
                        }
                    } else if (parseInt(adminCheck.rows[0].count) === 0) {
                        const hash = await Bun.password.hash('admin123');
                        await client.query(`INSERT INTO users (email, password_hash, name, is_admin) VALUES ($1, $2, $3, $4)`, ['admin@nexoshare.nl', hash, 'Super Admin', true]);
                        console.log('✅ DB Initialized & Healed. Login: admin@nexoshare.nl / admin123');
                    } else {
                        console.log('✅ DB Ready & Up-to-date');
                    }
                }
            } finally {
                client.release();
            }

            // Re-queue uploads left in pending/scanning by a previous crash/restart
            try {
                const requeued = await requeueStaleScans(pool, 0);
                if (requeued > 0) console.log(`🔁 Re-queued ${requeued} stale upload scan(s) on startup.`);
            } catch (requeueErr: any) {
                console.warn(`⚠️ Stale scan requeue (startup) warning: ${requeueErr.message}`);
            }

            // STAP 2: Server Starten
            if (process.argv.length > 2) {
                await runCLI();
            } else {
                if (JWT_SECRET === 'dev-secret-change-me') console.error('⚠️ DEFAULT SECRET IN USE');

                app.use('/api', apiRouter);

                // Multer / upload errors → JSON (never opaque HTML "File too large")
                app.use('/api', (err: any, _req: any, res: any, next: any) => {
                    if (!err) return next();
                    if (err.name === 'MulterError' || err.code === 'LIMIT_FILE_SIZE') {
                        const maxLabel = DEMO_MODE ? `${DEMO_MAX_FILE_MB} MB` : 'the configured limit';
                        if (err.code === 'LIMIT_FILE_SIZE') {
                            return res.status(413).json({ error: `File too large. Maximum ${maxLabel}` });
                        }
                        return res.status(400).json({ error: err.message || 'Upload error' });
                    }
                    console.error('API error:', err);
                    if (res.headersSent) return next(err);
                    const status = typeof err.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
                    res.status(status).json({ error: status >= 500 ? 'Server error' : (err.message || 'Request failed') });
                });

                // DYNAMIC MANIFEST (PWA)
                app.get('/site.webmanifest', async (req, res) => {
                    const config = await getConfig();
                    const appName = config.appName || 'Nexo Share';
                    res.json({
                        "name": appName,
                        "short_name": appName,
                        "icons": [
                            { "src": "/favicon-96x96.png", "sizes": "96x96", "type": "image/png" },
                            { "src": "/pwa-192x192.png", "sizes": "192x192", "type": "image/png", "purpose": "any" },
                            { "src": "/pwa-192x192.png", "sizes": "192x192", "type": "image/png", "purpose": "maskable" },
                            { "src": "/pwa-512x512.png", "sizes": "512x512", "type": "image/png", "purpose": "any" },
                            { "src": "/pwa-512x512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
                        ],
                        "start_url": "/",
                        "display": "standalone",
                        "background_color": "#09090b",
                        "theme_color": "#09090b"
                    });
                });

                // XSS Preventie op user uploads (SVG scripts blokkeren)
                app.use('/api/uploads/system', (req, res, next) => {
                    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
                    next();
                }, express.static(SYSTEM_DIR));
                // Compress static assets (incl. .wasm) before express.static.
                app.use(
                    compression({
                        filter(req, res) {
                            if (/\.wasm(\?|$)/i.test(req.url || '')) return true;
                            return compression.filter(req, res);
                        },
                    })
                );
                // Vite emits content-hashed assets under /assets — immutable + correct WASM MIME.
                app.use(
                    express.static(path.join(__dirname, '../../frontend/dist'), {
                        setHeaders(res, filePath) {
                            if (filePath.endsWith('.wasm')) {
                                res.setHeader('Content-Type', 'application/wasm');
                            }
                            if (/[\\/]assets[\\/][^\\/]+-[A-Za-z0-9_-]{8,}\.(js|mjs|css|wasm)$/.test(filePath)) {
                                res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
                            }
                            if (/[\\/]fonts[\\/]/.test(filePath)) {
                                res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
                            }
                        },
                    })
                );

                app.get(/(.*)/, publicLimiter, async (req, res) => {
                    try {
                        const indexPath = path.join(__dirname, '../../frontend/dist/index.html');
                        try {
                            await fs.access(indexPath);
                        } catch (error) {
                            console.error('CRITICAL: index.html Not found op:', indexPath);
                            return res.status(404).send('Frontend build not found.');
                        }
                        const html = await fs.readFile(indexPath, 'utf-8');
                        res.send(html);
                    } catch (e) {
                        console.error('Server error while loading frontend:', e);
                        res.status(500).send('Server Error');
                    }
                });

                app.listen(PORT, () => {
                    console.log(`🚀 API on ${PORT}`);
                    if (DEMO_MODE) {
                        console.log(
                            `📌 DEMO_MODE active — data TTL ~${DEMO_RETENTION_MINUTES} min, upload/scan cap ${DEMO_MAX_FILE_MB} MB (aligned), max users ${DEMO_MAX_USERS}, ClamAV enforced, archive uploads blocked, SSO/password-reset off, risky extensions blocked. (User rows are not auto-deleted; use DB refresh or DEMO_MAX_USERS.)`
                        );
                    }
                });
            }
            return; // Succesvolle start, verlaat de retry loop

        } catch (e: any) {
            console.error(`⚠️ Startup failed: ${e.message}`);
            retries -= 1;
            if (retries === 0) { console.error('❌ Exiting after multiple retries.'); process.exit(1); }
            console.log(`♻️ Retrying in 2 seconds... (${retries} attempts left)`);
            await new Promise(res => setTimeout(res, 2000));
        }
    }
}

initDB();

