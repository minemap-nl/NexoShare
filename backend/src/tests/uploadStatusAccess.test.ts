import { describe, expect, test } from 'bun:test';
import { canAccessUploadStatus } from '../lib/uploadStatusAccess';

describe('canAccessUploadStatus', () => {
    const row = {
        share_id: 'share-a',
        uploaded_by_recipient: true,
        upload_token_jti: 'jti-owner',
    };

    test('allows matching jti for recipient uploads', () => {
        expect(
            canAccessUploadStatus({ shareId: 'share-a', jti: 'jti-owner' }, '42', row)
        ).toBe(true);
    });

    test('denies other guest jti on same share (cross-guest scan probe)', () => {
        expect(
            canAccessUploadStatus({ shareId: 'share-a', jti: 'jti-other' }, '42', row)
        ).toBe(false);
    });

    test('denies share-wide recipient bypass without jti', () => {
        expect(
            canAccessUploadStatus({ shareId: 'share-a' }, '42', row)
        ).toBe(false);
    });

    test('allows explicit fileIds even without jti match', () => {
        expect(
            canAccessUploadStatus({ shareId: 'share-a', fileIds: ['42'], jti: 'other' }, '42', row)
        ).toBe(true);
    });

    test('denies wrong share', () => {
        expect(
            canAccessUploadStatus({ shareId: 'share-b', jti: 'jti-owner' }, '42', row)
        ).toBe(false);
    });

    test('denies non-recipient files without fileIds', () => {
        expect(
            canAccessUploadStatus(
                { shareId: 'share-a', jti: 'jti-owner' },
                '42',
                { ...row, uploaded_by_recipient: false }
            )
        ).toBe(false);
    });
});
