import { describe, expect, it } from 'vitest';
import { applySelectionAction, rectsIntersect } from './useMultiSelect';

describe('useMultiSelect helpers', () => {
    const ids = ['1', '2', '3', '4', '5', '6', '7', '8'];

    it('toggles single items and updates anchor', () => {
        const s1 = applySelectionAction(new Set(), ids, null, '2', false);
        expect([...s1.next]).toEqual(['2']);
        expect(s1.anchor).toBe('2');

        const s2 = applySelectionAction(s1.next, ids, s1.anchor, '2', false);
        expect([...s2.next]).toEqual([]);
    });

    it('selects a contiguous range with Shift+click and preserves multiple separate ranges', () => {
        // Range 1: 2..4
        const r1Start = applySelectionAction(new Set(), ids, null, '2', false);
        const r1End = applySelectionAction(r1Start.next, ids, r1Start.anchor, '4', true);
        expect([...r1End.next]).toEqual(['2', '3', '4']);

        // Range 2: click 6 (keeps 2..4!), then Shift+click 8 adds 6..8
        const r2Start = applySelectionAction(r1End.next, ids, r1End.anchor, '6', false);
        const r2End = applySelectionAction(r2Start.next, ids, r2Start.anchor, '8', true);
        expect([...r2End.next]).toEqual(['2', '3', '4', '6', '7', '8']);
    });

    it('supports reverse Shift+click range selection (bottom to top)', () => {
        const s1 = applySelectionAction(new Set(), ids, null, '6', false);
        const s2 = applySelectionAction(s1.next, ids, s1.anchor, '3', true);
        expect([...s2.next].sort()).toEqual(['3', '4', '5', '6']);
    });

    it('detects marquee rectangle intersections accurately', () => {
        expect(
            rectsIntersect(
                { left: 10, top: 10, right: 100, bottom: 100 },
                { left: 80, top: 80, right: 150, bottom: 150 }
            )
        ).toBe(true);
        expect(
            rectsIntersect(
                { left: 10, top: 10, right: 50, bottom: 50 },
                { left: 60, top: 10, right: 100, bottom: 50 }
            )
        ).toBe(false);
    });
});
