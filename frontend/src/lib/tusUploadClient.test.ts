import { describe, expect, it } from 'vitest';
import { resolveTusChunkSize, resolveTusEndpoint } from './tusUploadClient';

describe('resolveTusEndpoint', () => {
    it('absolutizes a path-only API base so tus-js-client can resolve relative Location', () => {
        expect(resolveTusEndpoint('/api/uploads/tus', 'https://share.example')).toBe(
            'https://share.example/api/uploads/tus'
        );
    });

    it('leaves already-absolute endpoints unchanged', () => {
        expect(resolveTusEndpoint('https://cdn.example/tus', 'https://share.example')).toBe(
            'https://cdn.example/tus'
        );
    });
});

describe('resolveTusChunkSize', () => {
    it('clamps to 1MB..50MB', () => {
        expect(resolveTusChunkSize(100)).toBe(1024 * 1024);
        expect(resolveTusChunkSize(100 * 1024 * 1024)).toBe(50 * 1024 * 1024);
        expect(resolveTusChunkSize(20 * 1024 * 1024)).toBe(20 * 1024 * 1024);
    });
});
