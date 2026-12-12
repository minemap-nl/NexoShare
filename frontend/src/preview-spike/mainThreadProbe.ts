/**
 * Sample main-thread responsiveness via rAF frame gaps while work runs.
 * Large gaps (~>100ms) indicate UI jank / near-blocked tab.
 */
export type MainThreadProbeResult = {
    samples: number;
    maxGapMs: number;
    p95GapMs: number;
    meanGapMs: number;
    longFrames: number;
};

export function startMainThreadProbe(longFrameMs = 50): {
    stop: () => MainThreadProbeResult;
} {
    const gaps: number[] = [];
    let prev = performance.now();
    let raf = 0;
    let running = true;

    const tick = (now: number) => {
        if (!running) return;
        gaps.push(now - prev);
        prev = now;
        raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return {
        stop() {
            running = false;
            cancelAnimationFrame(raf);
            if (gaps.length === 0) {
                return { samples: 0, maxGapMs: 0, p95GapMs: 0, meanGapMs: 0, longFrames: 0 };
            }
            const sorted = [...gaps].sort((a, b) => a - b);
            const sum = gaps.reduce((a, b) => a + b, 0);
            const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
            return {
                samples: gaps.length,
                maxGapMs: Math.round(Math.max(...gaps)),
                p95GapMs: Math.round(p95),
                meanGapMs: Math.round((sum / gaps.length) * 10) / 10,
                longFrames: gaps.filter((g) => g >= longFrameMs).length,
            };
        },
    };
}
