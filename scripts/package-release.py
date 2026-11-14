#!/usr/bin/env python3
"""Package the exact clean commit and build its frontend without local env files."""

from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory
import zipfile


def git(repo, *args):
    return subprocess.check_output(["git", *args], cwd=repo, text=True).strip()


def build_frontend(checkout):
    # Frontend deployments must keep the reviewed same-origin /api contract.
    environment = {key: value for key, value in os.environ.items() if not key.startswith("VITE_")}
    subprocess.run(["npm", "ci", "--include=dev"], cwd=checkout, env=environment, check=True)
    subprocess.run(["npm", "run", "build"], cwd=checkout, env=environment, check=True)


def package(repo, destination):
    if git(repo, "status", "--porcelain", "--untracked-files=normal"):
        raise ValueError("Commit or set aside source changes before packaging a release.")
    commit = git(repo, "rev-parse", "HEAD")
    target = destination / commit[:12]
    target.mkdir(parents=True, exist_ok=False)
    try:
        source = target / f"cp317-{commit[:12]}.tar.gz"
        subprocess.run(["git", "archive", "--format=tar.gz", f"--output={source}", commit], cwd=repo, check=True)
        with TemporaryDirectory(prefix="cp317-release-build-") as directory:
            checkout = Path(directory)
            with tarfile.open(source) as archive:
                archive.extractall(checkout, filter="data")
            build_frontend(checkout)
            dist = checkout / "frontend/dist"
            if not (dist / "index.html").is_file():
                raise ValueError("Frontend build did not produce index.html.")
            frontend = target / f"cp317-frontend-{commit[:12]}.zip"
            with zipfile.ZipFile(frontend, "w", compression=zipfile.ZIP_DEFLATED) as archive:
                for path in sorted(dist.rglob("*")):
                    if path.is_symlink():
                        raise ValueError("Frontend output must not contain symbolic links.")
                    if path.is_file():
                        archive.write(path, path.relative_to(dist))
            shutil.copyfile(checkout / "documentation/aws-handoff.md", target / "AWS-HANDOFF.md")
        files = {path.name: {"sha256": hashlib.sha256(path.read_bytes()).hexdigest(), "bytes": path.stat().st_size}
                 for path in sorted(target.iterdir())}
        (target / "manifest.json").write_text(json.dumps({
            "commit": commit, "created_at": datetime.now(timezone.utc).isoformat(), "files": files,
            "status": "Packaged locally; not deployed. Run check-release.sh and follow AWS-HANDOFF.md.",
        }, indent=2) + "\n")
        return target
    except BaseException:
        shutil.rmtree(target)
        raise


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    try:
        result = package(root, root / "output/release")
    except (ValueError, FileExistsError, subprocess.CalledProcessError) as error:
        print(f"Release packaging stopped: {error}", file=sys.stderr)
        sys.exit(1)
    print(f"Release package: {result}")
