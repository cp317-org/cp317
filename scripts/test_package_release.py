import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import tarfile
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import zipfile

spec = importlib.util.spec_from_file_location("package_release", Path(__file__).with_name("package-release.py"))
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


class PackageTests(unittest.TestCase):
    def setUp(self):
        self.directory = self.enterContext(TemporaryDirectory())
        self.root = Path(self.directory) / "repo"
        self.root.mkdir()
        subprocess.run(["git", "init", "-q", str(self.root)], check=True)
        release.git(self.root, "config", "user.name", "Release test")
        release.git(self.root, "config", "user.email", "release@example.invalid")
        (self.root / ".gitignore").write_text(".env\n")
        (self.root / ".env").write_text("private-fixture-value")
        (self.root / "documentation").mkdir()
        (self.root / "documentation/aws-handoff.md").write_text("Reviewed operator steps")
        release.git(self.root, "add", ".")
        release.git(self.root, "commit", "-qm", "Release fixture")

    def test_dirty_source_stops_before_build(self):
        (self.root / "unreviewed.py").write_text("uncommitted")
        with patch.object(release, "build_frontend") as build, self.assertRaises(ValueError):
            release.package(self.root, Path(self.directory) / "output")
        build.assert_not_called()

    def test_archive_excludes_ignored_secrets_and_manifest_matches_artifacts(self):
        def build(checkout):
            self.assertFalse((checkout / ".env").exists())
            dist = checkout / "frontend/dist"
            dist.mkdir(parents=True)
            (dist / "index.html").write_text("<main>Reviewed build</main>")
        with patch.object(release, "build_frontend", side_effect=build):
            target = release.package(self.root, Path(self.directory) / "output")
        manifest = json.loads((target / "manifest.json").read_text())
        self.assertEqual(manifest["commit"], release.git(self.root, "rev-parse", "HEAD"))
        for name, details in manifest["files"].items():
            self.assertEqual(hashlib.sha256((target / name).read_bytes()).hexdigest(), details["sha256"])
        with tarfile.open(next(target.glob("*.tar.gz"))) as archive:
            self.assertNotIn(".env", archive.getnames())
        with zipfile.ZipFile(next(target.glob("*.zip"))) as archive:
            self.assertEqual(archive.namelist(), ["index.html"])

    def test_frontend_build_does_not_inherit_vite_overrides(self):
        with patch.dict("os.environ", {"VITE_API_BASE_URL": "https://unreviewed.invalid"}), \
                patch.object(release.subprocess, "run") as run:
            release.build_frontend(self.root)
        for call in run.call_args_list:
            self.assertNotIn("VITE_API_BASE_URL", call.kwargs["env"])
