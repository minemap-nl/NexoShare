/** Functions that imply network, external data, or unsafe host calls — block edit mode. */
export const BLOCKED_FUNCTION_NAMES = new Set([
    'WEBSERVICE',
    'FILTERXML',
    'ENCODEURL',
    'CUBEVALUE',
    'CUBEMEMBER',
    'CUBEKPIMEMBER',
    'CUBERANKEDMEMBER',
    'CUBESET',
    'CUBESETCOUNT',
    'CUBEMEMBERPROPERTY',
    'RTD',
    'SQL.REQUEST',
    'CALL',
    'REGISTER.ID',
]);

const FN_RE = /([A-Z_][A-Z0-9_.]*)\s*\(/gi;

export function findBlockedFunctions(formulas: Iterable<string>): string[] {
    const found = new Set<string>();
    for (const raw of formulas) {
        FN_RE.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = FN_RE.exec(raw))) {
            const name = m[1].toUpperCase().replace(/^_XLFN\./, '');
            if (BLOCKED_FUNCTION_NAMES.has(name)) found.add(name);
        }
    }
    return [...found];
}

/** Spill / dynamic-array markers in OOXML formula XML. */
export function formulaXmlLooksLikeSpill(formulaXmlInner: string): boolean {
    // <f t="array" ...> with cm/acr or dynamic array metadata; also <f t="dataTable">
    if (/\bt\s*=\s*["']array["']/i.test(formulaXmlInner) && /\bcm\s*=/i.test(formulaXmlInner)) {
        return true;
    }
    if (/\bac\s*=\s*["']1["']/i.test(formulaXmlInner)) return true;
    return false;
}
