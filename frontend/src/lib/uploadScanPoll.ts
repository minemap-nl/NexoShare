/**
 * Poll guest upload virus-scan status until clean/infected/failed or soft-timeout.
 * Soft-timeout returns `pending` (never pretends the file is clean).
 */

export type UploadScanStatus = 'clean' | 'infected' | 'failed' | 'pending' | string;

export type PollUploadScanStatusOptions = {
    apiUrl: string;
    fileId: string;
    shareToken: string;
    signal: AbortSignal;
    /** Soft timeout in ms. Default 120s. */
    timeoutMs?: number;
    /** Poll interval in ms. Default 800. */
    intervalMs?: number;
    /** Injected for tests. */
    fetchStatus?: (url: string, init: RequestInit) => Promise<{ status: UploadScanStatus }>;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
};

export async function pollUploadScanStatus(opts: PollUploadScanStatusOptions): Promise<UploadScanStatus> {
    const {
        apiUrl,
        fileId,
        shareToken,
        signal,
        timeoutMs = 120_000,
        intervalMs = 800,
        fetchStatus,
        sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
        now = () => Date.now(),
    } = opts;

    const deadline = now() + timeoutMs;
    const url = `${apiUrl}/uploads/${encodeURIComponent(fileId)}/status`;

    while (now() < deadline) {
        if (signal.aborted) throw new DOMException('Upload cancelled', 'AbortError');

        let status: UploadScanStatus;
        if (fetchStatus) {
            const body = await fetchStatus(url, {
                signal,
                headers: { 'X-Share-Token': shareToken, Authorization: `Bearer ${shareToken}` },
            });
            status = String(body?.status || '');
        } else {
            const { default: axios } = await import('axios');
            const res = await axios.get(url, {
                headers: { 'X-Share-Token': shareToken, Authorization: `Bearer ${shareToken}` },
                signal,
            });
            status = String(res.data?.status || '');
        }

        if (status === 'clean') return status;
        if (status === 'infected' || status === 'failed') {
            throw new Error(status === 'infected' ? 'Virus detected in upload' : 'Scan failed');
        }
        await sleep(intervalMs);
    }

    // Soft-timeout: server keeps scanning; do not claim clean.
    return 'pending';
}
