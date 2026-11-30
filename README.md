# MDViewerByAli

A fast, 100% offline Windows desktop **Markdown**, **KaTeX Math**, **Mermaid** and **JSON** viewer built with Rust (`tao` + `wry` WebView2 + `pulldown-cmark`). Ships as a single standalone `.exe` with zero runtime dependencies.

## Key Features

- **100% Offline & Single Binary** — Embedded Markdown parser (`pulldown-cmark`), syntax highlighting (`highlight.js`), Mermaid diagrams (`mermaid.js`), and offline **KaTeX** (`$inline$` and `$$display$$`) math rendering with all fonts bundled.
- **Unlimited File Size & Fast Startup** — Instant native splash reveal, deferred lazy asset loading, and smooth rendering for large technical documents.
- **Native BiDi & Arabic Support** — Per-block `dir="auto"` and `unicode-bidi: plaintext` so Arabic, English, and mixed RTL/LTR documents read naturally.
- **Multi-Tab Workspace & Session Restore** — Unlimited tabs with horizontal scrolling, scroll position memory, window size/maximized state persistence, and clean empty-tab start.
- **File Tree & Outline Sidebar** — Toggleable sidebar switching between **Outline** (interactive ToC with scroll sync) and **Files** (`Ctrl+Shift+O` folder browser with live filter, collapsible directories, and drag-and-drop folders).
- **Folder-Wide Search (`Ctrl+Shift+F`)** — Search every Markdown file in the open folder from the sidebar, with results grouped by file and matches shown in context. Arabic-aware: ignores diacritics (tashkeel) and tatweel, and treats أ/إ/آ/ا, ى/ي and ة/ه alike. Click a result to open the file at that match.
- **JSON Viewer** — Open `.json` files as a collapsible, color-coded tree: key order, duplicate keys and big numbers are shown exactly as written; large arrays load in steps; click any item to see and copy its path (`$.users[0].name`) or value; the Outline lists top-level keys; `Ctrl+F` expands collapsed branches to reach matches; invalid JSON shows the exact line and column of the error.
- **Recent Files & Folders** — The new-tab page lists recently opened files and folders (newest first, missing ones hidden) for one-click reopening; remove single entries or clear the list.
- **Standalone HTML Export** — Export the rendered document as a single `.html` file that opens anywhere, offline and without JavaScript: math, Mermaid diagrams, code highlighting, the chosen reader font and local images are all embedded.
- **Rich Markdown & Table UX** — GitHub Alerts/Callouts (`[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`), sticky table headers (`position: sticky`), bare URL autolinking, internal `#anchor` & relative `.md` link navigation.
- **Interactive Zoom Lightbox** — Click any Mermaid diagram or image to open a full-screen pan/zoom lightbox.
- **Live Reload, Print & PDF Studio (`Ctrl+P` / `Ctrl+Shift+P`)** — Automatic reload on external file edits (`notify`), Dark/Light themes with Windows DWM titlebar sync, and a branded Print & PDF Export Studio modal with instant paper preview, Dark/Light print appearance, zero browser headers/footers, Windows printer selection, silent printing, direct PDF export, and persistent saved print settings.
- **Inline Split Editor (`Ctrl+E`) & Live Preview** — Side-by-side Markdown editing with draggable split divider, formatting toolbar, proportional scroll sync, dirty indicator, and `Ctrl+S` Save / Save As.
- **Offline Arabic & English Fonts + Typography Controls** — Bundled offline font switcher (`IBM Plex Sans Arabic`, `Cairo`, `Tajawal`, `Amiri`, `Inter`, `Merriweather`, `System Default`, `Monospace`) and Line Spacing (`Compact`, `Normal`, `Relaxed`), persisted across sessions and mirrored into printing/PDF export.
- **GitHub Markdown Parity** — YAML Frontmatter metadata table, fenced ```` ```math ```` / ```` ```latex ```` blocks, GitHub-style ```` ```diff ```` highlighting, ~140 offline `:emoji:` shortcodes, heading `#` anchor links, bare email autolinking, `#gh-dark-mode-only` / `#gh-light-mode-only` image variants, Raw view (`Ctrl+U`) with Copy Raw, and persistent Wide reading mode.
- **Single-Instance Tab Handoff** — Opening `.md`/`.mermaid` files from Windows File Explorer opens them as new tabs inside the running window instead of spawning duplicate windows.
- **Refined Eye-Comfort UI** — Compact icon-driven toolbar, softer Dark/Light palettes, file-tree & tab icons, and floating rounded ToC highlights.
- **Windows File Associations** — Dedicated icons and Open With registration for `.md`, `.markdown`, `.mmd`, and `.mermaid`.

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + O` | Open file(s) |
| `Ctrl + Shift + O` | Open folder in File Tree |
| `Ctrl + T` | New tab |
| `Ctrl + W` | Close current tab |
| `Ctrl + B` | Toggle Sidebar (Outline / Files) |
| `Ctrl + E` | Toggle Inline Split Editor |
| `Ctrl + S` | Save file (when editing) |
| `Ctrl + U` | Toggle Raw Markdown view |
| `Ctrl + F` | Find in document |
| `Ctrl + Shift + F` | Search all files in the open folder |
| `Ctrl + P` | Print / Export PDF |
| `Ctrl + Shift + P` | Print / Export PDF (quick PDF mode) |
| `Ctrl + +` / `Ctrl + -` / `Ctrl + 0` | Zoom in / out / reset |

## Download & Install

Download the latest Windows installer (`MDViewerByAli-0.5.0-Setup.exe`) from the [Releases](https://github.com/aliteleb/MDViewerByAli/releases) page.

## Build from Source

### Prerequisites
- Windows 10/11 (x64) with Microsoft Edge WebView2 Runtime (pre-installed on Windows 10/11)
- [Rust toolchain](https://rustup.rs/) (`edition = "2024"`) & Windows 10/11 SDK (`rc.exe`)
- Optional: [Inno Setup 6](https://jrsoftware.org/isinfo.php) to build the Windows installer

### Commands

```powershell
# Run unit tests
cargo test

# Build release standalone binary (target\release\mdviewer-by-ali.exe)
cargo build --release

# Or run tests + release build + Inno Setup installer (dist\MDViewerByAli-0.5.0-Setup.exe)
.\scripts\build-installer.ps1
```

## License

Licensed under the [MIT License](LICENSE).
