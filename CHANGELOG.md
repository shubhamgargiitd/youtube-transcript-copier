# Changelog

## [1.1.2](https://github.com/shubhamgargiitd/youtube-transcript-copier/compare/v1.1.1...v1.1.2) — 2027-01-02

### Changed
- Download the extension without a GitHub account. The installation guide and release links now point to the public repository.
- The source code and extension ZIP now include the MIT license.

Extension behavior and permissions are unchanged. If you already use 1.1.1, no update is required. To install this patch, replace the files in your extension folder and click **Reload** at `chrome://extensions`.

## [1.1.1](https://github.com/shubhamgargiitd/youtube-transcript-copier/compare/v1.1.0...v1.1.1) — 2026-12-19

### Added
- Downloadable Chrome extension ZIP with manifest.json at its root.
- Step-by-step installation, first-copy check, update instructions and troubleshooting.
- Repository instructions for testing, tagging and publishing future versions.

Extension behavior and permissions are unchanged from 1.1.0.

## [1.1.0](https://github.com/shubhamgargiitd/youtube-transcript-copier/compare/v1.0.0...v1.1.0) — 2026-12-19

### Added
- Search across captions, jump to matches and copy quotes with timestamped links.
- Paragraphs, Markdown, SRT and WebVTT exports, selectable text and optional source details.
- Auto-copy preference, keyboard shortcut and temporary session cache.

### Changed
- Replaced standing YouTube site access with active-tab access.
- Kept the previous transcript available when a language change fails.

### Fixed
- Restored correct start times from YouTube’s transcript panel and excluded timestamps from word counts.

## [1.0.0](https://github.com/shubhamgargiitd/youtube-transcript-copier/tree/v1.0.0) — 2026-12-19

### Added
- Original version imported into Git with one-click copying, language selection, optional timestamps and plain text downloads.
