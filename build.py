"""Build custom plugins from pinned, unmodified sources."""
from pathlib import Path
import hashlib
import json
import platform
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent


def main():
    jobs = [
        ("spaced-repetition-anki", "obsidian-spaced-repetition", True),
        ("paste-mode-tables", "obsidian-paste-to-current-indentation", True),
        ("navigator-vim-keys", "notebook-navigator", False),
        ("outliner-vim-lists", "obsidian-outliner", False),
    ]
    with tempfile.TemporaryDirectory(prefix="obsidian-build-") as temporary:
        stage = Path(temporary)
        for source, pid, directory in jobs:
            output = stage / pid
            output.mkdir()
            subprocess.run([sys.executable, str(ROOT / "plugins" / source / "build.py"),
                            "--base", str(ROOT / "upstream" / pid / "main.js"),
                            "--output", str(output if directory else output / "main.js")], check=True)
        for pid, names in {
            "list-marker-input": ["main.js", "manifest.json"],
            "excalidraw-miro-tools": ["main.js", "manifest.json"],
            "navigator-vim-keys": ["main.js", "manifest.json", "styles.css"],
            "vim-im-control": ["main.js", "manifest.json", "LICENSE", "im-select-LICENSE", "im-select.m"],
        }.items():
            (stage / pid).mkdir(exist_ok=True)
            for name in names:
                shutil.copy2(ROOT / "plugins" / pid / name, stage / pid / name)
        miro = stage / "excalidraw-miro-tools/main.js"
        for module in ["markdown", "toolbar"]:
            source = (ROOT / f"plugins/excalidraw-miro-tools/{module}.js").read_text()
            miro.write_text(miro.read_text().replace(f'require("./{module}")',
                '(() => { const module = { exports: {} };\n' + source + '\nreturn module.exports; })()'))
        if platform.system() == "Darwin":
            prebuilt = ROOT / "platform/macos/im-select"
            if prebuilt.exists():
                shutil.copy2(prebuilt, stage / "vim-im-control/im-select")
            else:
                subprocess.run(["clang", "-framework", "Carbon", "-framework", "Foundation",
                                "-o", str(stage / "vim-im-control/im-select"),
                                str(stage / "vim-im-control/im-select.m")], check=True)
        for path in stage.glob("*/*"):
            if path.name in ["build-info.json", "navigator-build.json"]:
                continue
            destination = ROOT / "bundle/plugins" / path.relative_to(stage)
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, destination)
    files = {str(p.relative_to(ROOT / "bundle")): hashlib.sha256(p.read_bytes()).hexdigest()
             for p in sorted((ROOT / "bundle").rglob("*")) if p.is_file()}
    (ROOT / "bundle-manifest.json").write_text(json.dumps({"files": files}, indent=2) + "\n")
    print(f"Built {len(files)} distribution files")


if __name__ == "__main__":
    main()
