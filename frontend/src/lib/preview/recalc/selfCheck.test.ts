import { describe, expect, it } from 'vitest';
import { valuesAgree } from './selfCheck';

describe('valuesAgree', () => {
    it('tolerates tiny float noise', () => {
        expect(valuesAgree(532.95, 532.9500000001)).toBe(true);
        expect(valuesAgree(1, 2)).toBe(false);
    });

    it('compares errors', () => {
        expect(valuesAgree({ error: 'N/A' }, { error: '#N/A' })).toBe(true);
        expect(valuesAgree({ error: 'DIV/0!' }, { error: 'VALUE!' })).toBe(false);
    });
});
