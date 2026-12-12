/**
 * Build entry used only by scripts/build-spike-measure.mjs to force both DOCX
 * engines into the Rollup graph for size measurement. Not used at runtime.
 */
export async function loadEngines() {
    const { wordSilurusEngine, wordDocxPreviewEngine } = await import('./docxEngines');
    return { wordSilurusEngine, wordDocxPreviewEngine };
}

void loadEngines();
