import { describe, expect, test } from 'bun:test';
import {
    wouldCreateCycle,
    buildFolderPath,
    resolveVirtualFilePath,
    sanitizeZipEntryPath,
    uniqueZipEntryName,
    type FolderRow,
} from '../lib/shareFolders';

const folders: FolderRow[] = [
    { id: 'a', parent_folder_id: null, name: 'Photos' },
    { id: 'b', parent_folder_id: 'a', name: '2026' },
    { id: 'c', parent_folder_id: 'b', name: 'Raw' },
];

describe('wouldCreateCycle', () => {
    test('blocks moving folder under itself', () => {
        expect(wouldCreateCycle(folders, 'a', 'a')).toBe(true);
        expect(wouldCreateCycle(folders, 'a', 'c')).toBe(true);
        expect(wouldCreateCycle(folders, 'c', 'a')).toBe(false);
        expect(wouldCreateCycle(folders, 'b', null)).toBe(false);
    });
});

describe('resolveVirtualFilePath', () => {
    test('joins folder chain and basename, and preserves virtual paths when folder_id is null', () => {
        expect(resolveVirtualFilePath(folders, 'b', 'img.jpg')).toBe('Photos/2026/img.jpg');
        expect(resolveVirtualFilePath(folders, 'b', 'Old/Path/img.jpg')).toBe('Photos/2026/img.jpg');
        expect(resolveVirtualFilePath(folders, null, 'readme.txt')).toBe('readme.txt');
        expect(resolveVirtualFilePath(folders, null, 'Vacation/Day 1/photo.jpg')).toBe('Vacation/Day 1/photo.jpg');
        expect(resolveVirtualFilePath(folders, null, '../escape/file.txt')).toBe('escape/file.txt');
    });
});

describe('sanitizeZipEntryPath', () => {
    test('strips zip-slip segments', () => {
        expect(sanitizeZipEntryPath('../etc/passwd')).toBe('etc/passwd');
        expect(sanitizeZipEntryPath('a/../../b')).toBe('a/b');
        expect(sanitizeZipEntryPath('Photos/2026/img.jpg')).toBe('Photos/2026/img.jpg');
    });

    test('strips Windows drive-letter / absolute-looking segments', () => {
        expect(sanitizeZipEntryPath('C:/Windows/Temp/doc.pdf')).toBe('Windows/Temp/doc.pdf');
        expect(sanitizeZipEntryPath('C:\\Windows\\Temp\\doc.pdf')).toBe('Windows/Temp/doc.pdf');
        expect(sanitizeZipEntryPath('C:Windows/file.txt')).toBe('file.txt');
    });
});

describe('uniqueZipEntryName', () => {
    test('suffixes collisions', () => {
        const used = new Set<string>();
        expect(uniqueZipEntryName(used, 'a.txt')).toBe('a.txt');
        expect(uniqueZipEntryName(used, 'a.txt')).toBe('a (1).txt');
        expect(uniqueZipEntryName(used, 'a.txt')).toBe('a (2).txt');
    });
});

describe('buildFolderPath', () => {
    test('builds nested path', () => {
        expect(buildFolderPath(folders, 'c')).toBe('Photos/2026/Raw');
        expect(buildFolderPath(folders, null)).toBe('');
    });
});
