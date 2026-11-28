"""Check that the installed Typst compiler is the version pinned in config/toolchain.json."""
from pathlib import Path
import argparse
import json
import os
import shutil
import subprocess
import sys

SETUP = Path(__file__).resolve().parents[1]

def compiler():
    binary = "typst.exe" if os.name == "nt" else "typst"
    local = SETUP / "bin" / binary
    found = str(local) if local.is_file() else shutil.which("typst")
    if not found:
        raise RuntimeError("Typst is missing. Run step01-install in .typst-setup/windows or .typst-setup/unix.")
    expected = json.loads((SETUP / "config" / "toolchain.json").read_text())["version"]
    actual = subprocess.check_output([found, "--version"], text=True).split()[1]
    if actual != expected:
        raise RuntimeError(f"Expected Typst {expected}, found {actual}. Rerun step01-install in .typst-setup/windows or .typst-setup/unix.")
    return found

def main():
    argparse.ArgumentParser(description=__doc__).parse_args()
    try:
        print(subprocess.check_output([compiler(), "--version"], text=True).strip())
    except RuntimeError as error:
        sys.exit(str(error))

if __name__ == "__main__":
    main()
