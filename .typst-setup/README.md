# Typst setup

The Typst toolchain for this project. The library catalogue, [`docs/catalogue/catalogue.typ`](../docs/catalogue/catalogue.typ), is built with the compiler installed here. Install it once per machine. The commands below run in the project folder.

## 1. Install and check (once per machine)

| Step | Windows | macOS / Linux | What it does |
| --- | --- | --- | --- |
| 01 | `.typst-setup\windows\step01-install.bat` | `sh .typst-setup/unix/step01-install.sh` | Creates the Conda environment and installs the pinned Typst compiler |
| 02 | `.typst-setup\windows\step02-check.bat` | `sh .typst-setup/unix/step02-check.sh` | Confirms that the installed compiler is the pinned version |

Add `--editors` to step 01 to also install the **Tinymist Typst** extension for VS Code (needs VS Code's `code` command on PATH). Without it, install the extension that VS Code recommends when it opens this folder.

Step 01 needs Anaconda (or Miniconda) and an internet connection. It creates a Conda environment with Python 3.12 at `.typst-setup/.venv-typst/`, uses it to download the official Typst release pinned in `config/toolchain.json`, checks the release's SHA-256 digest, and puts the compiler in `.typst-setup/bin/`. No administrator rights or PATH changes are needed, and Git ignores both folders. Running step 01 again is safe: it reuses the environment and replaces the compiler.

The scripts find Conda through `CONDA_EXE`, PATH, or the usual Anaconda and Miniconda locations. For a custom installation, run them from Anaconda Prompt (Windows), initialise Conda in your terminal (macOS/Linux), or set `CONDA_EXE` to the conda executable. Every step runs through `conda run --prefix`, so there is nothing to activate by hand.

If `.typst-setup/.venv-typst/` exists but is not a working Conda environment, for example one copied from another computer, rename it and run step 01 again. Conda environments keep absolute paths, so on a new computer recreate the environment with step 01 rather than copying it.

## 2. Build the catalogue

| Build | In PowerShell | In VS Code |
| --- | --- | --- |
| Refresh the data and the PDF | `python tools/library_status.py --pdf` | Task **Catalogue: refresh data and build PDF** (`Ctrl+Shift+B`) |
| Rebuild the PDF while editing the layout | `.typst-setup\bin\typst.exe watch --root . docs/catalogue/catalogue.typ docs/catalogue/catalogue.pdf` | Task **Catalogue: watch and rebuild PDF** |

`tools/library_status.py` audits the practice library and writes `docs/catalogue/library-status.json` (metadata only); `catalogue.typ` reads that file. Run the first build after adding material, and the second while changing how the catalogue looks.

## Live preview

Open this project folder in VS Code so that it reads `.vscode/`. Then open `docs/catalogue/catalogue.typ` and run **Typst Preview: Preview Opened File** (or click the preview icon at the top right of the editor). The workspace uses one Typst extension, **Tinymist Typst**, set up in [`.vscode/settings.json`](../.vscode/settings.json).

- **The preview refreshes when you save** (Ctrl+S, Cmd+S on macOS), not on every keystroke; errors and warnings in the editor still update as you type. For live refresh, set `"tinymist.preview.refresh": "onType"` in your own settings.
- **Fonts**: the catalogue uses Segoe UI, with Arial as a fallback, and DejaVu Sans Mono, which Typst bundles. The preview and the build both use the system fonts.
- **If the whole VS Code window flashes blank** while a preview is open, the cause is VS Code's GPU rendering, not Typst. Run **Preferences: Configure Runtime Arguments**, set `"disable-hardware-acceleration": true`, and restart VS Code.
- **Do not run Megamist Typst next to Tinymist.** It recompiles after every keystroke and cannot read the files a document imports. `.vscode/extensions.json` marks it as unwanted; disable it for this workspace or uninstall it.

## Toolchain

`config/toolchain.json` pins **Typst 0.15.1** from [the official typst/typst repository](https://github.com/typst/typst/releases/tag/v0.15.1). Step 01 installs exactly that release and step 02 checks it. Windows, macOS and Linux are supported where an official x86-64 or ARM64 release exists. To change the version, edit `version` and `release` in `config/toolchain.json`, run step 01 again, and rebuild the catalogue.

```text
.typst-setup/
  README.md     this guide
  windows/      step01-install.bat and step02-check.bat, and run.bat, the Conda launcher they use
  unix/         the same steps as .sh scripts, for macOS and Linux
  scripts/      the cross-platform Python behind the steps: install.py (01) and check.py (02)
  config/       toolchain.json: the pinned Typst version
  bin/          ignored: the compiler, created by step 01
  .venv-typst/  ignored: the Conda environment, created by step 01
```

## Troubleshooting

| Message | What to do |
| --- | --- |
| `Anaconda was not found` | Run the step from Anaconda Prompt, or set `CONDA_EXE` to the conda executable |
| `Run step01-install.bat first` (or `.sh`), `Typst is missing` | Run step 01 |
| `Expected Typst 0.15.1, found ...` | Run step 01 again; it replaces the compiler in `bin/` |
| The catalogue comes out in a different font | Segoe UI is missing (it ships with Windows); Typst falls back to Arial, then its own fonts |
