/**
 * Detect Silurus WASM/worker failures (often CSP: missing wasm-unsafe-eval or worker-src blob:).
 * CSP is set by the Node/Bun app (`backend/src/lib/cspPolicy.ts` via Express middleware on every
 * response). A reverse proxy that strips/overrides CSP can break Silurus even when the image is correct.
 */

export const SILURUS_RUNTIME_FAIL_MESSAGE =
    'Preview engine could not start (browser security policy blocked WebAssembly or workers). Download the file to open it locally.';

export function isSilurusRuntimeFailure(err: unknown): boolean {
    const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err);
    const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: string }).code) : '';
    return (
        /Worker error|Content Security Policy|Failed to construct ['"]?Worker|wasm|WebAssembly|importScripts|SecurityError|blob:.*worker/i.test(
            msg
        ) || /csp|worker|wasm/i.test(code)
    );
}
