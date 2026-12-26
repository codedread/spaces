/**
 * Unit tests for formatOpenSpacesCounts in js/spaces.js
 */
import { setupTestMocks } from './helpers.js';
import { formatOpenSpacesCounts } from '../js/spaces.js';

setupTestMocks();

describe('formatOpenSpacesCounts', () => {
    test('pluralizes tabs and windows', () => {
        expect(formatOpenSpacesCounts(2, 5)).toBe('5 tabs, 2 windows');
    });

    test('uses singular for one tab and one window', () => {
        expect(formatOpenSpacesCounts(1, 1)).toBe('1 tab, 1 window');
    });

    test('pluralizes tabs and windows independently', () => {
        expect(formatOpenSpacesCounts(2, 1)).toBe('1 tab, 2 windows');
        expect(formatOpenSpacesCounts(1, 3)).toBe('3 tabs, 1 window');
    });

    test('handles zero counts', () => {
        expect(formatOpenSpacesCounts(0, 0)).toBe('0 tabs, 0 windows');
    });
});
