export type FolderRow = {
    id: string;
    parent_folder_id: string | null;
    name: string;
};

export type FolderTreeNode = FolderRow & {
    path: string;
    children: FolderTreeNode[];
};

/** True when moving `folderId` under `newParentId` would make it its own ancestor. */
export function wouldCreateCycle(
    folders: FolderRow[],
    folderId: string,
    newParentId: string | null
): boolean {
    if (!newParentId) return false;
    if (newParentId === folderId) return true;
    const parentOf = new Map(folders.map((f) => [f.id, f.parent_folder_id]));
    const seen = new Set<string>();
    let cursor: string | null | undefined = newParentId;
    while (cursor) {
        if (cursor === folderId) return true;
        if (seen.has(cursor)) return true;
        seen.add(cursor);
        cursor = parentOf.get(cursor) ?? null;
    }
    return false;
}

export function buildFolderPath(folders: FolderRow[], folderId: string | null): string {
    if (!folderId) return '';
    const byId = new Map(folders.map((f) => [f.id, f]));
    const parts: string[] = [];
    const seen = new Set<string>();
    let cursor = byId.get(folderId);
    while (cursor && !seen.has(cursor.id)) {
        seen.add(cursor.id);
        parts.unshift(cursor.name);
        cursor = cursor.parent_folder_id ? byId.get(cursor.parent_folder_id) : undefined;
    }
    return parts.join('/');
}

export function buildFolderTree(folders: FolderRow[]): FolderTreeNode[] {
    const nodes = new Map<string, FolderTreeNode>();
    for (const f of folders) nodes.set(f.id, { ...f, path: '', children: [] });

    const roots: FolderTreeNode[] = [];
    for (const node of nodes.values()) {
        const parent = node.parent_folder_id ? nodes.get(node.parent_folder_id) : undefined;
        if (parent) parent.children.push(node);
        else roots.push(node);
    }

    const byName = (a: FolderTreeNode, b: FolderTreeNode) => a.name.localeCompare(b.name);
    const assign = (list: FolderTreeNode[], prefix: string) => {
        list.sort(byName);
        for (const n of list) {
            n.path = prefix ? `${prefix}/${n.name}` : n.name;
            assign(n.children, n.path);
        }
    };
    assign(roots, '');
    return roots;
}

export function splitPathSegments(rawPath: string): { dirs: string[]; base: string } {
    const parts = rawPath.split('/').filter((p) => p.length > 0 && p !== '.' && p !== '..');
    const base = parts.pop() ?? '';
    return { dirs: parts, base };
}

/**
 * Zip/display path: folder chain + basename when `folderId` resolves to a folder row;
 * otherwise preserves any sanitized virtual path already embedded in `originalName`
 * (e.g. TUS uploads stored with `folder_id = NULL`).
 */
export function resolveVirtualFilePath(
    folders: FolderRow[],
    folderId: string | null | undefined,
    originalName: string
): string {
    const folderPath = buildFolderPath(folders, folderId ?? null);
    if (!folderPath) {
        return sanitizeZipEntryPath(originalName) || originalName;
    }
    const base = originalName.includes('/') ? originalName.split('/').pop() || originalName : originalName;
    return `${folderPath}/${base}`;
}

/** Unique zip entry name with (n) suffix on collision. */
export function uniqueZipEntryName(usedNames: Set<string>, desired: string): string {
    if (!usedNames.has(desired)) {
        usedNames.add(desired);
        return desired;
    }
    const ext = desired.includes('.') ? desired.slice(desired.lastIndexOf('.')) : '';
    const base = ext ? desired.slice(0, -ext.length) : desired;
    let counter = 1;
    let candidate = `${base} (${counter})${ext}`;
    while (usedNames.has(candidate)) {
        counter++;
        candidate = `${base} (${counter})${ext}`;
    }
    usedNames.add(candidate);
    return candidate;
}

/** Sanitize relative zip path against zip-slip (incl. drive-letter / absolute segments). */
export function sanitizeZipEntryPath(raw: string): string {
    return String(raw || '')
        .replace(/\\/g, '/')
        .split('/')
        .map((p) => p.trim())
        .filter((p) => {
            if (!p || p === '.' || p === '..') return false;
            // Windows drive roots ("C:") and absolute-looking segments.
            if (/^[a-zA-Z]:$/.test(p)) return false;
            if (/^[a-zA-Z]:/.test(p)) return false; // "C:Windows"
            return true;
        })
        .join('/');
}
