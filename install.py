"""Apply shared Obsidian settings while preserving vault-specific data."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import shlex
import shutil
import tempfile
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def read_json(path, default=None):
    return json.loads(path.read_text()) if path.exists() else default


def encoded(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode()


def merge(current, shared):
    if isinstance(current, dict) and isinstance(shared, dict):
        result = dict(current)
        for key, value in shared.items():
            result[key] = merge(result.get(key), value)
        return result
    return shared


def bundle_files():
    manifest = read_json(ROOT / "bundle-manifest.json")
    if not manifest:
        raise ValueError("먼저 python3 build.py를 실행하세요.")
    files = {}
    for name, expected in manifest["files"].items():
        data = (ROOT / "bundle" / name).read_bytes()
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError(f"배포 파일 검증 실패: {name}. build.py를 다시 실행하세요.")
        files[name] = data
    for pid in read_json(ROOT / "config/community-plugins.json"):
        for name in ["main.js", "manifest.json"]:
            if f"plugins/{pid}/{name}" not in files:
                raise ValueError(f"배포 파일 누락: {pid}/{name}")
    return files


def plan_vault(vault, profile, bundle):
    vault = vault.expanduser().resolve()
    config = vault / ".obsidian"
    if not config.is_dir():
        raise ValueError(f"Obsidian 보관함이 아닙니다: {vault}")
    settings = {}
    if profile:
        path = ROOT / "profiles" / f"{profile}.json"
        if not path.is_file():
            raise ValueError(f"프로필이 없습니다: {profile}")
        settings = read_json(path)
    desired = dict(bundle)

    def update(name, values):
        current = json.loads(desired[name]) if name in desired else read_json(config / name, {})
        desired[name] = encoded(merge(current, values))

    for name in ["app.json", "hotkeys.json", "core-plugins.json", "appearance.json"]:
        shared = read_json(ROOT / "config" / name)
        if name == "appearance.json":
            current = read_json(config / name, {})
            shared["enabledCssSnippets"] = list(dict.fromkeys(
                current.get("enabledCssSnippets", []) + shared.get("enabledCssSnippets", [])))
        update(name, shared)
    enabled = read_json(config / "community-plugins.json", [])
    enabled += read_json(ROOT / "config/community-plugins.json")
    disabled = settings.get("disabled_plugins", [])
    desired["community-plugins.json"] = encoded([p for p in dict.fromkeys(enabled) if p not in disabled])
    for path in (ROOT / "config/plugin-settings").glob("*.json"):
        name = f"plugins/{path.stem}/data.json"
        shared = read_json(path)
        if path.stem == "editing-toolbar" and not read_json(config / name, {}).get("ai", {}).get("enabled", False):
            # The toolbar removes these buttons when that vault has AI disabled.
            for key in ["menuCommands", "followingCommands", "topCommands", "fixedCommands", "mobileCommands"]:
                shared[key] = [item for item in shared.get(key, []) if item.get("id") != "editing-toolbar:ai-tools"]
        update(name, shared)
    if platform.system() == "Darwin":
        folder = config / "plugins/vim-im-control"
        command = shlex.quote(str(folder / "im-select"))
        update("plugins/vim-im-control/data.json", {
            "macos": {"pathToIMControl": str(folder),
                      "cmdOnInsertLeave": f"{command} com.apple.keylayout.ABC",
                      "cmdOnInsertEnter": f"{command} {{{{im}}}}", "cmdGetCurrentIM": command},
            "isAsync": False, "isStatusBarEnabled": True})
    for name, values in settings.get("settings", {}).items():
        if Path(name).is_absolute() or ".." in Path(name).parts or not name.endswith(".json"):
            raise ValueError(f"잘못된 설정 경로: {name}")
        update(name, values)
    for path in (ROOT / "config/snippets").glob("*.css"):
        desired[f"snippets/{path.name}"] = path.read_bytes()
    changes = {}
    for name, data in desired.items():
        target = config / name
        old = target.read_bytes() if target.exists() else None
        equal = old == data
        if old is not None and name.endswith(".json"):
            equal = json.loads(old) == json.loads(data)
        if not equal:
            changes[name] = data
    return vault, changes


def atomic_write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    mode = path.stat().st_mode & 0o777 if path.exists() else 0o644
    if path.name == "im-select":
        mode = 0o755
    fd, temporary = tempfile.mkstemp(prefix=".shared-config-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as file:
            file.write(data)
        os.chmod(temporary, mode)
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)


def restore_backup(backup):
    for record in read_json(backup / "restore-manifest.json"):
        target = Path(record["target"])
        if record["saved"]:
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(backup / record["saved"], target)
        else:
            target.unlink(missing_ok=True)


def apply_plans(plans, backup_root):
    changes = [(vault, files) for vault, files in plans if files]
    if not changes:
        return None
    backup = backup_root / ("config-" + datetime.now().strftime("%Y%m%d-%H%M%S-%f"))
    records = []
    for index, (vault, files) in enumerate(changes):
        for name in files:
            target = vault / ".obsidian" / name
            saved = f"{index}/{name}"
            exists = target.exists()
            if exists:
                destination = backup / saved
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(target, destination)
                if target.read_bytes() != destination.read_bytes():
                    raise OSError(f"백업 검증 실패: {target}")
            records.append({"target": str(target), "saved": saved if exists else None})
    backup.mkdir(parents=True, exist_ok=True)
    (backup / "restore-manifest.json").write_bytes(encoded(records))
    try:
        for vault, files in changes:
            for name, data in files.items():
                atomic_write(vault / ".obsidian" / name, data)
    except Exception:
        restore_backup(backup)
        raise
    return backup


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("vault", nargs="*", type=Path)
    parser.add_argument("--all", action="store_true", help="vaults.local.json에 등록한 vault에 적용")
    parser.add_argument("--profile", help="vault별 경로 설정 프로필")
    parser.add_argument("--check", action="store_true", help="변경 없이 공통 설정과 비교")
    parser.add_argument("--restore", type=Path, help="설정 백업 복원 (Obsidian을 닫고 실행)")
    args = parser.parse_args()
    if args.restore:
        if args.vault or args.all or args.profile or args.check:
            parser.error("--restore는 다른 옵션과 함께 사용할 수 없습니다.")
        restore_backup(args.restore.expanduser().resolve())
        print("설정 백업을 복원했습니다.")
        return
    if args.all:
        if args.vault or args.profile:
            parser.error("--all은 vault 경로나 --profile과 함께 사용할 수 없습니다.")
        targets = read_json(ROOT / "vaults.local.json", [])
    else:
        targets = [{"path": str(v), "profile": args.profile} for v in args.vault]
    if not targets:
        parser.error("vault 경로 또는 --all을 지정하세요.")
    # Validate all targets before any backup or write.
    bundle = bundle_files()
    plans = [plan_vault(Path(t["path"]), t.get("profile"), bundle) for t in targets]
    if len({p for p, _ in plans}) != len(plans):
        parser.error("같은 vault를 두 번 지정할 수 없습니다.")
    for vault, files in plans:
        print(f"{vault.name}: {len(files)}개 파일 {'변경 필요' if files else '일치'}")
    if args.check:
        raise SystemExit(1 if any(files for _, files in plans) else 0)
    backup = apply_plans(plans, Path.home() / "Obsidian Backups")
    if backup:
        print(f"설정 백업: {backup}")
    print("적용 완료. Obsidian을 다시 열어주세요.")


if __name__ == "__main__":
    main()
