import { describe, expect, it } from 'vitest';
import { parseLocaleInput } from './parseLocaleInput';

describe('parseLocaleInput', () => {
    it('parses NL decimals and thousands', () => {
        expect(parseLocaleInput('0,8')).toEqual({ ok: true, value: 0.8 });
        expect(parseLocaleInput('0,20')).toEqual({ ok: true, value: 0.2 });
        expect(parseLocaleInput('1.234,50')).toEqual({ ok: true, value: 1234.5 });
        expect(parseLocaleInput('35')).toEqual({ ok: true, value: 35 });
        expect(parseLocaleInput('12%')).toEqual({ ok: true, value: 0.12 });
        expect(parseLocaleInput('(1,5)')).toEqual({ ok: true, value: -1.5 });
    });

    it('strips currency chrome', () => {
        expect(parseLocaleInput('€ 0,18')).toEqual({ ok: true, value: 0.18 });
        expect(parseLocaleInput('€0,18')).toEqual({ ok: true, value: 0.18 });
        expect(parseLocaleInput('$1.5')).toEqual({ ok: true, value: 1.5 });
    });

    it('treats a single dot as decimal (not thousands)', () => {
        expect(parseLocaleInput('0.123')).toEqual({ ok: true, value: 0.123 });
        expect(parseLocaleInput('1.500')).toEqual({ ok: true, value: 1.5 });
    });

    it('parses simple dates and times', () => {
        expect(parseLocaleInput('1-1-2020').ok).toBe(true);
        expect(parseLocaleInput('14:30').ok).toBe(true);
    });

    it('rejects garbage', () => {
        expect(parseLocaleInput('abc').ok).toBe(false);
        expect(parseLocaleInput('12a').ok).toBe(false);
    });
});
