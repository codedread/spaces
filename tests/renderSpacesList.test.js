/**
 * Unit tests for renderSpacesList in js/spaces.js
 */
import { jest, setupTestMocks } from './helpers.js';
import { renderSpacesList, setNodesForTesting } from '../js/spaces.js';

setupTestMocks();

/** A minimal stand-in for a DOM element: just enough for renderSpacesList. */
function fakeElement(tagName) {
    return {
        tagName,
        children: [],
        className: '',
        textContent: '',
        setAttribute: jest.fn(),
        appendChild(child) {
            this.children.push(child);
            this.textContent += child.textContent;
        },
        set innerHTML(value) { this.textContent = value.replace(/<[^>]*>/g, ''); },
        get innerHTML() { return this.textContent; },
    };
}

describe('renderSpacesList', () => {
    let nodes;

    beforeEach(() => {
        document.createElement = jest.fn(fakeElement);
        nodes = {
            openSpaces: fakeElement('ul'),
            closedSpaces: fakeElement('ul'),
            openSpacesHeading: fakeElement('h2'),
        };
        setNodesForTesting(nodes);
    });

    test('counts tabs and windows of open spaces only', () => {
        renderSpacesList([
            { sessionId: 1, windowId: 10, name: 'Work', tabs: [{}, {}, {}] },
            { sessionId: false, windowId: 11, name: false, tabs: [{}, {}] },
            { sessionId: 2, windowId: false, name: 'Old', tabs: [{}, {}, {}, {}] },
        ]);

        expect(nodes.openSpacesHeading.textContent).toBe('Open Spaces (5 tabs across 2 windows)');
        expect(nodes.openSpaces.children).toHaveLength(2);
        expect(nodes.closedSpaces.children).toHaveLength(1);
    });

    test('updates the counts when re-rendered', () => {
        renderSpacesList([{ sessionId: 1, windowId: 10, name: 'Work', tabs: [{}, {}] }]);
        renderSpacesList([{ sessionId: 1, windowId: 10, name: 'Work', tabs: [{}] }]);

        expect(nodes.openSpacesHeading.textContent).toBe('Open Spaces (1 tab across 1 window)');
    });

    test('shows zero counts when no spaces are open', () => {
        renderSpacesList([{ sessionId: 2, windowId: false, name: 'Old', tabs: [{}] }]);

        expect(nodes.openSpacesHeading.textContent).toBe('Open Spaces (0 tabs across 0 windows)');
    });

    test('treats a missing tabs array as zero tabs', () => {
        renderSpacesList([{ sessionId: 1, windowId: 10, name: 'Work' }]);

        expect(nodes.openSpacesHeading.textContent).toBe('Open Spaces (0 tabs across 1 window)');
    });

    test('appends the tab count to each space name', () => {
        renderSpacesList([
            { sessionId: 1, windowId: 10, name: 'Finances', tabs: [{}, {}, {}] },
            { sessionId: false, windowId: 11, name: false, tabs: [{}] },
            { sessionId: 2, windowId: false, name: 'Old' },
        ]);

        const [openNamed, openUnnamed] = nodes.openSpaces.children.map(el => el.children[0]);
        const [closedUnnamed] = nodes.closedSpaces.children.map(el => el.children[0]);

        // textContent ignores markup, so this stays valid if the name or count
        // are later wrapped in spans or other elements.
        expect(openNamed.textContent).toBe('Finances (3)');
        expect(openUnnamed.textContent).toBe('Unnamed window (1)');
        expect(closedUnnamed.textContent).toBe('Old (0)');
    });
});
