import fs from 'fs';
import JSZip from 'jszip';

const path = process.argv[2] || 'public/spike-fixtures/email-triage-pitch.pptx';
const buf = fs.readFileSync(path);
const z = await JSZip.loadAsync(buf);
const names = Object.keys(z.files).sort();
const slides = names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/i.test(n));
console.log('file', path);
console.log('bytes', buf.length, 'slideCount', slides.length);
const interesting = names.filter((n) => /chart|diagram|smart|drawing|media\//i.test(n));
console.log('interesting parts', interesting.length);
console.log(interesting.slice(0, 50).join('\n'));
let chart = 0;
let diag = 0;
let pic = 0;
for (const s of slides) {
    const xml = await z.file(s).async('string');
    if (/c:chart|chartEx/i.test(xml)) chart++;
    if (/dgm:|smartArt|dsp:drawing/i.test(xml)) diag++;
    if (/a:blip|p:pic/i.test(xml)) pic++;
}
console.log({ chartSlides: chart, diagramSlides: diag, picSlides: pic });
