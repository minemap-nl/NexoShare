import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { buildFormatsAndCfFixture } from './xlsxFormatsFixture';

describe('formats fixture package', () => {
    it('embeds colorScale and custom numFmts in OOXML', async () => {
        const bytes = await buildFormatsAndCfFixture();
        const z = await JSZip.loadAsync(bytes);
        const sheet = await z.file('xl/worksheets/sheet1.xml')!.async('string');
        const styles = await z.file('xl/styles.xml')!.async('string');
        expect(sheet).toMatch(/colorScale/);
        expect(styles).toMatch(/€#|#€|dd-mm-yyyy|0\.00%/);
    });
});
