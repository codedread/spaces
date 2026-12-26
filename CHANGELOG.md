# Changelog

All notable changes to this project will be documented in this file.

## [1.1.12] - 2026-12-26

- Spaces window now shows the number of open tabs and windows in the Open Spaces heading.
- Spaces window shows the number of tabs per space.
- Added `__spacesTiming()` DevTools diagnostic for first-use performance investigation (https://github.com/codedread/spaces/issues/35).

## [1.1.11] - 2026-10-02

### Changes

- Fixed [issue #34](https://github.com/codedread/spaces/issues/34): Spaces with file: tabs can be reopened again as placeholder pages.
- Added an extension icon for when Spaces is in development (unpacked) mode.
- Increased unit test coverage from 25.58% to 28.88%.

## [1.1.10] - 2026-08-25

### Changes

- Added a "Remove this tab" hover button to each active tab in the Spaces window, letting you remove a tab from a space (and close its browser tab, if open) without leaving the Spaces window.

## [1.1.9] - 2025-12-10

### Changes

- Fixed [issue #33](https://github.com/codedread/spaces/issues/33): Allow setting the Active space name from quick-switch mode.
- Increased unit test coverage from 23.62% to 23.91%.

## [1.1.8] - 2025-12-03

### Changes

- Fixed [issue #31](https://github.com/codedread/spaces/issues/31): Allow changing the capitalization of space names.
- Fixed [issue #25](https://github.com/codedread/spaces/issues/25): Restore window ids from lost sessions in the db.
- Increased unit test coverage from 16.17% to 23.62%.

## [1.1.7] - 2025-10-01

### Changes

- Fixed [issue #10](https://github.com/codedread/spaces/issues/10): Display space window bounds at their last known position and size.
- Fixed [issue #20](https://github.com/codedread/spaces/issues/20): Close browser windows from the Spaces window.
- Fixed [issue #29](https://github.com/codedread/spaces/issues/29): Provide a debug method to export anonymized Spaces DB for debugging.
- Fixed [issue #30](https://github.com/codedread/spaces/issues/30): Do not prompt twice to overwrite space name.
- Increased unit test coverage from 10.75% to 16.17%.

## [1.1.6] - 2025-09-17

### Changes

- Fixed [issue #22](https://github.com/codedread/spaces/issues/22): Filter out PWA from the Spaces window.
- Fixed [issue #16](https://github.com/codedread/spaces/issues/16): Stop duplicating tabs of a closed Space when tab is clicked from the Spaces window.
- Fixed [issue #14](https://github.com/codedread/spaces/issues/14): Open Spaces windows on the currently-active display.
- Increased unit test coverage from 8.11% to 10.75%.


## [1.1.5] - 2025-09-08

### Fixes

- [Issue #11](https://github.com/codedread/spaces/issues/11): Fix clicking other
  links in the Popup window to transform Popup window.
- [Issue #9](https://github.com/codedread/spaces/issues/9): Fix bolding logic
  when clicking a Space in the Spaces window.
- [Issue #7](https://github.com/codedread/spaces/issues/7): Opening a Space will
  mark the Space as open in the Spaces window.
- [Issue #6](https://github.com/codedread/spaces/issues/5): Remove duplicate
  temporary windows from the Spaces list.
- [Issue #5](https://github.com/codedread/spaces/issues/5): Stop infinite
  prompts when renaming a Space.
- [Issue #4](https://github.com/codedread/spaces/issues/4): Update the list in
  the Spaces window when a Space is renamed.
- [Issue #3](https://github.com/codedread/spaces/issues/3): Escaping HTML for
  all extension content.
- [Issue #2](https://github.com/codedread/spaces/issues/2): Show Unnamed windows
  in the Spaces window again.

### Changes

- Increased unit test coverage from 3.11% to 8.11%.

## [1.1.4] - 2025-09-03

### Changes

- Updated to support Chrome Extension Manifest V3.
- Updated all code to modern JavaScript and improved documentation.
- Increased unit test coverage from 0% to 3.11%.
