import { describe, expect, it } from 'vitest';
import { pollUploadScanStatus } from './uploadScanPoll';

describe('pollUploadScanStatus', () => {
    it('returns clean when status becomes clean', async () => {
        let calls = 0;
        const status = await pollUploadScanStatus({
            apiUrl: '/api',
            fileId: '1',
            shareToken: 'tok',
            signal: new AbortController().signal,
            intervalMs: 1,
            timeoutMs: 5_000,
            now: () => 0,
            sleep: async () => {},
            fetchStatus: async () => {
                calls += 1;
                return { status: calls >= 2 ? 'clean' : 'pending' };
            },
        });
        expect(status).toBe('clean');
        expect(calls).toBe(2);
    });

    it('throws on infected', async () => {
        await expect(
            pollUploadScanStatus({
                apiUrl: '/api',
                fileId: '1',
                shareToken: 'tok',
                signal: new AbortController().signal,
                now: () => 0,
                sleep: async () => {},
                fetchStatus: async () => ({ status: 'infected' }),
            })
        ).rejects.toThrow(/Virus/);
    });

    it('returns pending on soft-timeout — never pretends clean', async () => {
        let t = 0;
        const status = await pollUploadScanStatus({
            apiUrl: '/api',
            fileId: '1',
            shareToken: 'tok',
            signal: new AbortController().signal,
            timeoutMs: 100,
            intervalMs: 10,
            now: () => {
                t += 60;
                return t;
            },
            sleep: async () => {},
            fetchStatus: async () => ({ status: 'pending' }),
        });
        expect(status).toBe('pending');
        expect(status).not.toBe('clean');
    });

    it('aborts when signal is aborted', async () => {
        const ac = new AbortController();
        ac.abort();
        await expect(
            pollUploadScanStatus({
                apiUrl: '/api',
                fileId: '1',
                shareToken: 'tok',
                signal: ac.signal,
                now: () => 0,
                sleep: async () => {},
                fetchStatus: async () => ({ status: 'pending' }),
            })
        ).rejects.toThrow(/cancel/i);
    });
});
