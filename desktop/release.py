"""Build self-contained downloads. Run the macOS target on a Mac with Xcode tools."""
import argparse
import hashlib
import hmac
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tarfile
import tempfile
import time
from urllib.request import Request, urlopen
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
NODE = "22.24.0"
CHECKSUMS = {
    "darwin-arm64.tar.gz": "3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b",
    "darwin-x64.tar.gz": "c31d8e8e0312aa534472f9bbc08745cc00df11ec32038a29a52c34a486478741",
    "win-x64.zip": "4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366",
}


def runtime(platform, target, scratch):
    name = f"node-v{NODE}-{platform}"
    archive = scratch / name
    with urlopen(f"https://nodejs.org/dist/v{NODE}/{name}", timeout=90) as source, archive.open("wb") as out:
        shutil.copyfileobj(source, out)
    with archive.open("rb") as source:
        digest = hashlib.sha256()
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
        if digest.hexdigest() != CHECKSUMS[platform]:
            raise ValueError(f"Node.js checksum mismatch for {name}")
    target.mkdir(parents=True)
    if platform.endswith(".zip"):
        with ZipFile(archive) as files:
            folder = name.removesuffix(".zip")
            for filename in ("node.exe", "LICENSE"):
                with files.open(f"{folder}/{filename}") as source, (target / filename).open("wb") as out:
                    shutil.copyfileobj(source, out)
    else:
        with tarfile.open(archive) as files:
            folder = name.removesuffix(".tar.gz")
            for filename in ("bin/node", "LICENSE"):
                with files.extractfile(f"{folder}/{filename}") as source, (target / Path(filename).name).open("wb") as out:
                    shutil.copyfileobj(source, out)
        (target / "node").chmod(0o755)


def zip_folder(source, archive, prefix=""):
    with ZipFile(archive, "w", compression=ZIP_DEFLATED) as output:
        for file in sorted(source.rglob("*")):
            if file.is_file():
                output.write(file, Path(prefix) / file.relative_to(source))


def smoke(command, tmp):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = {**os.environ, "PORT": str(port), "PROMPT_KEEPER_HOST": "127.0.0.1", "PROMPT_KEEPER_DATA_DIR": str(tmp / "smoke-data")}
    process = subprocess.Popen(command, env=env)
    try:
        base = f"http://127.0.0.1:{port}"
        for attempt in range(100):
            try:
                key = (tmp / "smoke-data" / f".local-access-{port}.key").read_bytes()
                token = hmac.new(key, b"Prompt Keeper local control v1", "sha256").hexdigest()
                with urlopen(Request(base + "/api/state", headers={"X-Prompt-Keeper-Access": token}), timeout=2) as response:
                    state = json.load(response)
                break
            except OSError:
                if process.poll() is not None or attempt == 99:
                    raise
                time.sleep(0.1)
        expected = json.loads((ROOT / "package.json").read_text())
        assert state["meta"]["release"] == {"version": expected["version"], "build": expected["buildNumber"]}
        assert any(p["title"] == "Reconnect Desktop Commander" for p in state["store"]["prompts"])
        if state["meta"]["canQuit"]:
            request = Request(base + "/api/quit", data=b"{}", headers={"Content-Type":"application/json",
                              "X-Prompt-Keeper-Access":token, "X-Prompt-Keeper-Token":state["meta"]["sessionToken"]})
            with urlopen(request, timeout=5) as response:
                assert json.load(response)["closed"]
            assert process.wait(timeout=12) == 0
    finally:
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=12)


def windows(tmp, out):
    folder = tmp / "Prompt Keeper"
    folder.mkdir()
    runtime("win-x64.zip", folder / "runtime", tmp)
    for asset in (ROOT / "desktop/web-files.txt").read_text().splitlines():
        dest = folder / "app" / asset
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / asset, dest)
    shutil.copytree(ROOT / "extension", folder / "Browser Extension")
    launcher = folder / "Prompt Keeper.exe"
    subprocess.run(["go", "build", "-trimpath", "-ldflags", "-s -w -H windowsgui", "-o", str(launcher),
                    str(ROOT / "desktop/windows-launcher.go")], check=True,
                   env={**os.environ, "GOOS":"windows", "GOARCH":"amd64", "CGO_ENABLED":"0"})
    certificate = os.environ.get("PROMPT_KEEPER_WINDOWS_CERT_SHA1")
    if certificate:
        subprocess.run(["signtool", "sign", "/sha1", certificate, "/fd", "SHA256", "/tr",
                        "http://timestamp.digicert.com", "/td", "SHA256", launcher], check=True)
        subprocess.run(["signtool", "verify", "/pa", launcher], check=True)
    if os.name == "nt":
        smoke([str(launcher), "--no-browser"], tmp)
    zip_folder(folder, out / "Prompt-Keeper-Windows-x64.zip", folder.name)


def macos(tmp, out):
    runtime("darwin-arm64.tar.gz", tmp / "arm64", tmp)
    runtime("darwin-x64.tar.gz", tmp / "x64", tmp)
    subprocess.run(["lipo", "-create", tmp / "arm64/node", tmp / "x64/node", "-output", tmp / "node"], check=True)
    shutil.copyfile(tmp / "arm64/LICENSE", tmp / "LICENSE")
    subprocess.run(["zsh", ROOT / "desktop/package-macos.zsh", tmp / "mac"], check=True,
                   env={**os.environ, "PROMPT_KEEPER_BUNDLED_NODE": str(tmp / "node"), "PROMPT_KEEPER_UNIVERSAL":"1"})
    bundle = tmp / "mac/Prompt Keeper.app"
    resources = bundle / "Contents/Resources"
    for binary in (bundle / "Contents/MacOS/Prompt Keeper", resources / "runtime/node"):
        architectures = subprocess.check_output(["lipo", "-archs", binary], text=True).split()
        if set(architectures) != {"arm64", "x86_64"}:
            raise ValueError(f"Expected Apple silicon and Intel in {binary.name}, found {architectures}")
    identity = os.environ.get("PROMPT_KEEPER_DEVELOPER_ID")
    profile = os.environ.get("PROMPT_KEEPER_NOTARY_PROFILE")
    if identity or profile:
        if not identity or not profile:
            raise ValueError("Both Developer ID and a notary keychain profile are required.")
        sign = ["codesign", "--force", "--options", "runtime", "--timestamp", "--sign", identity]
        subprocess.run([*sign, "--entitlements", ROOT / "desktop/node.entitlements", resources / "runtime/node"], check=True)
        subprocess.run([*sign, bundle], check=True)
        subprocess.run(["codesign", "--verify", "--deep", "--strict", bundle], check=True)
        submission = tmp / "notarize.zip"
        subprocess.run(["ditto", "-c", "-k", "--keepParent", bundle, submission], check=True)
        subprocess.run(["xcrun", "notarytool", "submit", submission, "--keychain-profile", profile, "--wait"], check=True)
        subprocess.run(["xcrun", "stapler", "staple", bundle], check=True)
        subprocess.run(["spctl", "--assess", "--type", "execute", bundle], check=True)
    smoke([resources / "runtime/node", resources / "prompt-keeper/server.mjs"], tmp)
    subprocess.run(["ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", bundle,
                    out / "Prompt-Keeper-macOS-universal.zip"], check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", choices=["macos", "windows", "extension"])
    parser.add_argument("--output", type=Path, default=ROOT / "build/release")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as temp:
        if args.target == "extension":
            zip_folder(ROOT / "extension", args.output / "Prompt-Keeper-Browser-Extension.zip")
        else:
            {"macos":macos, "windows":windows}[args.target](Path(temp), args.output)
