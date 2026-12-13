import { describe, expect, it } from 'vitest';
import { matchListOption } from './matchListOption';

describe('matchListOption', () => {
    const jaNee = ['Ja', 'Nee'];
    const modes = ['Auto', 'Trein', 'Bus'];

    it('matches exact and case-insensitive', () => {
        expect(matchListOption('Ja', jaNee)).toBe('Ja');
        expect(matchListOption('ja', jaNee)).toBe('Ja');
        expect(matchListOption('NEE', jaNee)).toBe('Nee');
    });

    it('matches unique prefixes and closest', () => {
        expect(matchListOption('tr', modes)).toBe('Trein');
        expect(matchListOption('aut', modes)).toBe('Auto');
        expect(matchListOption('Treim', modes)).toBe('Trein');
    });

    it('rejects ambiguous prefixes instead of picking shortest', () => {
        expect(matchListOption('N', ['Nederland', 'Noorwegen'])).toBeNull();
        expect(matchListOption('T', ['Trein', 'Taxi'])).toBeNull();
    });

    it('rejects empty / too far', () => {
        expect(matchListOption('', jaNee)).toBeNull();
        expect(matchListOption('xyzzy', modes)).toBeNull();
    });
});
