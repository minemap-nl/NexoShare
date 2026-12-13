import { describe, expect, it } from 'vitest';
import { silurusAddressToA1 } from './selectionAddress';

describe('silurusAddressToA1', () => {
    it('maps 1-based Silurus addresses to A1', () => {
        expect(silurusAddressToA1({ row: 1, col: 1 })).toBe('A1');
        expect(silurusAddressToA1({ row: 7, col: 1 })).toBe('A7');
        expect(silurusAddressToA1({ row: 4, col: 4 })).toBe('D4');
    });
});
