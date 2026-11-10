import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import install


class InstallTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.vault = self.root / "Test Vault"
        self.config = self.vault / ".obsidian"
        self.config.mkdir(parents=True)
        self.bundle = install.bundle_files()

    def write(self, relative, value):
        path = self.config / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(install.encoded(value))

    def test_keeps_vault_paths_and_review_history(self):
        self.write("app.json", {"newFileFolderPath": "My notes", "vimMode": False})
        self.write("plugins/obsidian-spaced-repetition/data.json", {
            "buryList": ["keep"], "scheduleData": {"card": 42},
            "settings": {"privateExtension": "keep"}})
        self.write("plugins/notebook-navigator/data.json", {"vaultTitle": "Mine", "homepage": "Start.md"})
        note = self.vault / "note.md"
        note.write_text("private note")
        self.write("plugins/ical/data.json", {"secretKey": "private-local-test-value"})
        plan = install.plan_vault(self.vault, None, self.bundle)
        install.apply_plans([plan], self.root / "backups")
        app = install.read_json(self.config / "app.json")
        self.assertEqual(app["newFileFolderPath"], "My notes")
        self.assertTrue(app["vimMode"])
        sr = install.read_json(self.config / "plugins/obsidian-spaced-repetition/data.json")
        self.assertEqual(sr["buryList"], ["keep"])
        self.assertEqual(sr["scheduleData"], {"card": 42})
        self.assertEqual(sr["settings"]["privateExtension"], "keep")
        nav = install.read_json(self.config / "plugins/notebook-navigator/data.json")
        self.assertEqual(nav["homepage"], "Start.md")
        self.assertEqual(note.read_text(), "private note")
        self.assertEqual(install.read_json(self.config / "plugins/ical/data.json")["secretKey"], "private-local-test-value")

    def test_repeat_install_is_noop_and_json_formatting_does_not_matter(self):
        install.apply_plans([install.plan_vault(self.vault, "basic-note", self.bundle)], self.root / "backups")
        app = install.read_json(self.config / "app.json")
        (self.config / "app.json").write_text(json.dumps(app))
        self.assertEqual(install.plan_vault(self.vault, "basic-note", self.bundle)[1], {})
        self.assertEqual(app["newFileFolderPath"], "Rough Notes")
        self.assertEqual(app["attachmentFolderPath"], "Sorce")
        self.assertEqual(install.read_json(self.config / "daily-notes.json")["template"], "DailyNote/DailyNote")
        enabled = install.read_json(self.config / "community-plugins.json")
        self.assertNotIn("ical", enabled)
        self.assertNotIn("obsidian-git", enabled)

    def test_restore_removes_new_files_and_restores_old(self):
        self.write("app.json", {"vimMode": False})
        original = (self.config / "app.json").read_bytes()
        backup = install.apply_plans([install.plan_vault(self.vault, None, self.bundle)], self.root / "backups")
        install.restore_backup(backup)
        self.assertEqual((self.config / "app.json").read_bytes(), original)
        self.assertFalse((self.config / "hotkeys.json").exists())

    def test_write_failure_restores_all_targets(self):
        self.write("app.json", {"vimMode": False})
        plan = (self.vault, {"app.json": b'{"vimMode": true}', "new.json": b'{}'})
        real_write = install.atomic_write
        def fail_second(path, data):
            if path.name == "new.json":
                raise OSError("simulated disk error")
            real_write(path, data)
        with patch.object(install, "atomic_write", fail_second):
            with self.assertRaises(OSError):
                install.apply_plans([plan], self.root / "backups")
        self.assertEqual(install.read_json(self.config / "app.json"), {"vimMode": False})
        self.assertFalse((self.config / "new.json").exists())

    def test_unknown_profile_fails_before_writes(self):
        with self.assertRaises(ValueError):
            install.plan_vault(self.vault, "missing", self.bundle)
        self.assertEqual(list(self.config.iterdir()), [])

    def test_vim_helper_targets_each_vault(self):
        changes = install.plan_vault(self.vault, None, self.bundle)[1]
        vim = json.loads(changes["plugins/vim-im-control/data.json"])
        self.assertIn(str(self.config), vim["macos"]["cmdGetCurrentIM"])
        self.assertNotIn("회계사", vim["macos"]["cmdGetCurrentIM"])

    def test_toolbar_respects_vault_local_ai_enablement(self):
        name = "plugins/editing-toolbar/data.json"
        for enabled in [True, False]:
            self.write(name, {"ai": {"enabled": enabled, "privateLocalValue": "preserve"}})
            changes = install.plan_vault(self.vault, None, self.bundle)[1]
            toolbar = json.loads(changes[name])
            buttons = [item["id"] for item in toolbar["menuCommands"]]
            self.assertEqual("editing-toolbar:ai-tools" in buttons, enabled)
            self.assertEqual(toolbar["ai"]["privateLocalValue"], "preserve")


if __name__ == "__main__":
    unittest.main()
