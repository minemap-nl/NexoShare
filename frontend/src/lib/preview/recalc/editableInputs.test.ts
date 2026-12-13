import { describe, expect, it } from 'vitest';
import { buildEditableRefs, refsUsedByFormulas } from './editableInputs';
import type { IngestResult } from './ingestXlsx';

describe('editableInputs', () => {
    it('finds refs used by formulas', () => {
        const used = refsUsedByFormulas(['IF($A$7="","",$A$7*548*2)', 'A4&B1']);
        expect(used.has('A7')).toBe(true);
        expect(used.has('A4')).toBe(true);
        expect(used.has('B1')).toBe(true);
    });

    it('expands ranges and skips cross-sheet in same-sheet helper', () => {
        const used = refsUsedByFormulas(['SUM(A1:A3)', "Blad2!B5+A1"]);
        expect(used.has('A1')).toBe(true);
        expect(used.has('A2')).toBe(true);
        expect(used.has('A3')).toBe(true);
        expect(used.has('B5')).toBe(false); // other sheet
    });

    it('does not mark unused empty cells editable', () => {
        const ingest = {
            sheets: [
                {
                    name: 'Blad1',
                    path: 'xl/worksheets/sheet1.xml',
                    cells: {
                        A7: { ref: 'A7', value: 0.16 },
                        A14: { ref: 'A14', value: null },
                        D11: { ref: 'D11', formula: 'A7*2', value: 0.32 },
                    },
                    validations: [{ sqref: 'A13', type: 'list', formula1: 'Auto,Trein' }],
                },
            ],
        } as unknown as IngestResult;
        const map = buildEditableRefs(ingest);
        const set = map.get('Blad1')!;
        expect(set.has('A7')).toBe(true);
        expect(set.has('A13')).toBe(true);
        expect(set.has('A14')).toBe(false);
        expect(set.has('D11')).toBe(false);
    });

    it('marks cross-sheet inputs on the referenced sheet', () => {
        const ingest = {
            sheets: [
                {
                    name: 'Blad1',
                    path: 'xl/worksheets/sheet1.xml',
                    cells: {
                        D1: { ref: 'D1', formula: 'Blad2!A7*2', value: 2 },
                    },
                    validations: [],
                },
                {
                    name: 'Blad2',
                    path: 'xl/worksheets/sheet2.xml',
                    cells: {
                        A7: { ref: 'A7', value: 1 },
                    },
                    validations: [],
                },
            ],
        } as unknown as IngestResult;
        const map = buildEditableRefs(ingest);
        expect(map.get('Blad2')!.has('A7')).toBe(true);
        expect(map.get('Blad1')!.has('A7')).toBe(false);
    });
});
