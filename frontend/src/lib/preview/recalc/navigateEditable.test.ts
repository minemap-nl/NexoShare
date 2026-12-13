import { describe, expect, it } from 'vitest';
import { nextEditableRef, stepRef, valuesEqual } from './navigateEditable';

describe('navigateEditable', () => {
    it('steps A1 neighbors', () => {
        expect(stepRef('A1', 'down')).toBe('A2');
        expect(stepRef('A1', 'right')).toBe('B1');
        expect(stepRef('A1', 'up')).toBeNull();
        expect(stepRef('A1', 'left')).toBeNull();
    });

    it('skips non-editable cells', () => {
        const editable = new Set(['A1', 'A4']);
        expect(nextEditableRef('A1', 'down', (r) => editable.has(r))).toBe('A4');
    });

    it('compares values loosely', () => {
        expect(valuesEqual(0.2, 0.2)).toBe(true);
        expect(valuesEqual(null, null)).toBe(true);
        expect(valuesEqual('Ja', 'Ja')).toBe(true);
        expect(valuesEqual(1, 2)).toBe(false);
    });
});
