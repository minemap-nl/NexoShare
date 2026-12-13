import { describe, expect, it } from 'vitest';
import { adjustEditingIndexAfterRemove } from './PresetsManager';

describe('adjustEditingIndexAfterRemove', () => {
    it('cancels edit when the edited preset is deleted', () => {
        expect(adjustEditingIndexAfterRemove(1, 1)).toBeNull();
        expect(adjustEditingIndexAfterRemove(0, 0)).toBeNull();
    });

    it('shifts editing index down when a lower-index preset is deleted', () => {
        // Editing preset at index 2; delete index 0 → former #2 becomes #1
        expect(adjustEditingIndexAfterRemove(2, 0)).toBe(1);
        expect(adjustEditingIndexAfterRemove(2, 1)).toBe(1);
    });

    it('keeps editing index when a higher-index preset is deleted', () => {
        expect(adjustEditingIndexAfterRemove(1, 2)).toBe(1);
        expect(adjustEditingIndexAfterRemove(0, 3)).toBe(0);
    });

    it('leaves null / new-create edit sessions alone', () => {
        expect(adjustEditingIndexAfterRemove(null, 0)).toBeNull();
        expect(adjustEditingIndexAfterRemove('new', 0)).toBe('new');
    });
});
