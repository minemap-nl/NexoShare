import { describe, expect, it } from 'vitest';
import { isSilurusRuntimeFailure, SILURUS_RUNTIME_FAIL_MESSAGE } from './silurusRuntime';

describe('isSilurusRuntimeFailure', () => {
    it('detects Worker / CSP / wasm failures', () => {
        expect(isSilurusRuntimeFailure(new Error("Failed to construct 'Worker'"))).toBe(true);
        expect(
            isSilurusRuntimeFailure(new Error('Worker error: Content Security Policy'))
        ).toBe(true);
        expect(isSilurusRuntimeFailure(new Error('WebAssembly.instantiate failed'))).toBe(true);
        expect(isSilurusRuntimeFailure(new DOMException('Denied', 'SecurityError'))).toBe(true);
        expect(isSilurusRuntimeFailure(new Error('corrupt zip'))).toBe(false);
        expect(SILURUS_RUNTIME_FAIL_MESSAGE).toMatch(/Download/i);
    });
});
