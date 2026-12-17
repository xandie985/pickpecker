# PickPecker

![PickPecker: Peck, pick, PDF.](docs/cover.png)

*Peck, pick, PDF.* A Chrome extension that saves only the parts of a web page you want as a clean PDF, images included.

[Website](https://xandie985.github.io/pickpecker/) · [Privacy policy](https://xandie985.github.io/pickpecker/privacy.html) · [Report an issue](https://github.com/xandie985/pickpecker/issues)

## Install (developer)
Requires Chrome 102 or later.

1. Open `chrome://extensions`, enable **Developer mode**.
2. **Load unpacked** → choose this folder. (After updating the files, click the reload icon on the extension.)
3. Right-click the extension → **Options** to set the default folder and paper size.

## Step 1 - pick (click the toolbar icon)
- A draggable **PickPecker** panel opens (drag by its header; position is remembered; **?** shows help).
- Click a block to add it, or drag a box to select several at once.
- Click inside a selected block to remove that part; click a removed part to add it back.
- **Up / Down** arrows grow or shrink the highlight, **Esc** cancels, **Auto** picks the main content.
- Optional subfolder; empty = default folder only.
- **Remember for this site** (site or section) re-applies your picks and removals on similar pages.
- **Continue** opens the editor.

## Step 2 - edit (new tab)
- Margins (default 5 mm, max 25% of page width per side), paper size, landscape.
- Edit text, drag to reorder, move, split or delete blocks, remove elements, Undo.
- **Page breaks** at headings; **Clean empty lines** for a more compact document.
- **Save PDF** (Ctrl+S) saves to `Downloads/<default folder>/<subfolder>/<name>.pdf`, named after the main heading.
- Very large PDFs (over about 40 MB, or a lower limit you set) are split into Part I, Part II, and so on.

## Notes
- Chrome extensions can only save inside the Downloads folder. For Google Drive, set Chrome's download location
  to your Drive for Desktop folder.
- PDF rendering uses the `debugger` permission; Chrome shows a "started debugging this browser" banner briefly.
- Doesn't work on `chrome://` pages, the Web Store, or the built-in PDF viewer.
- Pages that wrap their content in an iframe (Hugging Face Spaces, Gradio/Streamlit apps, embedded readers) open the
  picker inside that frame; the panel's **Use outer page / Use embedded page** button switches frames.
- Web components (shadow DOM), KaTeX/MathJax math (saved as MathML), layered charts such as Plotly, collapsed
  `<details>`, CSS background images and embedded iframes (same-origin copied, others linked; YouTube as a thumbnail)
  are captured.
- Saved configs match by CSS path first, then by the element's own tag + classes; pages with very different
  structure may not match (you'll see a message).

## Contributing and license
Issues and pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md). Merges require the owner's approval.

Source-available, **all rights reserved**: you may not copy, redistribute or republish this project without written
permission. See [LICENSE](LICENSE).
