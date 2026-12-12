import * as XLSX from 'xlsx';
import JSZip from 'jszip';

/**
 * Workbook with EUR, NL date, percent, and a 3-color scale on amounts.
 * Used for Silurus format / conditional-format fidelity checks.
 */
export async function buildFormatsAndCfFixture(): Promise<ArrayBuffer> {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
        ['Label', 'Value'],
        ['EUR', 1234.56],
        ['Datum NL', new Date(Date.UTC(2024, 5, 15))],
        ['Procent', 0.125],
        ['CF low', 10],
        ['CF mid', 50],
        ['CF high', 90],
    ]);
    if (ws['B2']) ws['B2'].z = '€#,##0.00';
    if (ws['B3']) ws['B3'].z = 'dd-mm-yyyy';
    if (ws['B4']) ws['B4'].z = '0.00%';
    if (ws['B5']) ws['B5'].z = '0';
    if (ws['B6']) ws['B6'].z = '0';
    if (ws['B7']) ws['B7'].z = '0';
    XLSX.utils.book_append_sheet(wb, ws, 'Formats');

    const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as Uint8Array;
    const z = await JSZip.loadAsync(buf);

    // Ensure styles.xml has numFmts we care about + dxfs for CF (minimal).
    let styles = await z.file('xl/styles.xml')!.async('string');
    if (!styles.includes('<numFmts')) {
        styles = styles.replace(
            '<styleSheet',
            `<styleSheet`
        );
        styles = styles.replace(
            /<fonts[\s>]/,
            `<numFmts count="3">
  <numFmt numFmtId="164" formatCode="€#,##0.00"/>
  <numFmt numFmtId="165" formatCode="dd-mm-yyyy"/>
  <numFmt numFmtId="166" formatCode="0.00%"/>
</numFmts>
$&`
        );
    }
    if (!styles.includes('<dxfs')) {
        styles = styles.replace(
            '</styleSheet>',
            `<dxfs count="0"/>
</styleSheet>`
        );
    }
    z.file('xl/styles.xml', styles);

    let sheet = await z.file('xl/worksheets/sheet1.xml')!.async('string');
    if (!sheet.includes('conditionalFormatting')) {
        sheet = sheet.replace(
            '</worksheet>',
            `<conditionalFormatting sqref="B5:B7">
  <cfRule type="colorScale" priority="1">
    <colorScale>
      <cfvo type="min"/><cfvo type="percentile" val="50"/><cfvo type="max"/>
      <color rgb="FFF8696B"/><color rgb="FFFFEB84"/><color rgb="FF63BE7B"/>
    </colorScale>
  </cfRule>
</conditionalFormatting>
</worksheet>`
        );
    }
    z.file('xl/worksheets/sheet1.xml', sheet);

    return z.generateAsync({ type: 'arraybuffer' });
}
