"""Build from a clean x64 Windows virtualenv installed from requirements.txt."""
import importlib.metadata
from pathlib import Path
import shutil
import tempfile
import os
import subprocess
import sys
import zipfile

root = Path(__file__).resolve().parents[1]
base = Path(sys.base_prefix)
site = Path(sys.prefix) / "Lib/site-packages"
version = f"{sys.version_info.major}{sys.version_info.minor}"
output = root / "dist/NaBis-1.6.1-Windows-x64.zip"
kim_source = os.environ.get("NABIS_KIM_SOURCE")
if kim_source:
    output = root / "dist/NaBis-Kim-Vocal-2-Windows-x64.zip"


def build(dst):
    runtime = dst / "runtime"
    app = dst / "app"
    app.mkdir(parents=True)
    runtime.mkdir()
    for path in (root / "tools/smoke.py", *root.glob("*.py")):
        shutil.copy2(path, app)
    shutil.copytree(root / "web", app / "web")
    if kim_source:
        from kim_model import bundle

        bundle(Path(kim_source), app)
    shutil.copy2(root / "README.md", dst)
    if (app / "backing_library.py").is_file():
        shutil.copy2(root / "Check-Backing.cmd", dst)
    for path in (base / "python.exe", base / "LICENSE.txt", *base.glob("*.dll")):
        shutil.copy2(path, runtime)
    for name in ("Lib", "DLLs"):
        shutil.copytree(base / name, runtime / name, ignore=shutil.ignore_patterns(
            "site-packages", "__pycache__", "test", "tests", "idlelib", "tkinter", "*.pyc", "*.pdb"))
    for dist in importlib.metadata.distributions(path=[str(site)]):
        if dist.name.lower().replace("_", "-") in {"pip", "setuptools", "wheel", "yandex-music"}:
            continue
        for entry in dist.files or []:
            if (".." in entry.parts or entry.is_absolute() or "__pycache__" in entry.parts
                    or entry.name in {"direct_url.json", "RECORD"} or entry.suffix == ".pyc"):
                continue
            src = site / entry
            if not src.is_file():
                continue
            dest = runtime / "Lib/site-packages" / entry
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, dest)
    (runtime / f"python{version}._pth").write_text(
        ".\nLib\nDLLs\nLib/site-packages\n../app\n", encoding="ascii")
    csc = Path(os.environ["SystemRoot"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    sdk = Path(os.environ.get("WEBVIEW2_SDK", Path.home() / ".nuget/packages/microsoft.web.webview2/1.0.4314.35"))
    refs = []
    for lib in ("Core", "WinForms"):
        dll = sdk / f"lib/net462/Microsoft.Web.WebView2.{lib}.dll"
        shutil.copy2(dll, dst)
        refs.append("/reference:" + str(dll))
    shutil.copy2(sdk / "runtimes/win-x64/native/WebView2Loader.dll", dst)
    for name in ("NOTICE.txt", "LICENSE.txt"):
        shutil.copy2(sdk / name, dst / ("WebView2-" + name))
    subprocess.run([csc, *refs, "/nologo", "/target:winexe", "/platform:x64", "/codepage:65001",
                    "/optimize+", "/win32icon:app.ico", "/out:" + str(dst / "NaBis.exe"),
                    "windows.cs"], check=True, cwd=root / "tools")
    subprocess.run([runtime / "python.exe", "-B", "-X", "utf8", app / "smoke.py"], check=True, cwd=app)


if __name__ == "__main__":
    if sys.prefix == sys.base_prefix or sys.platform != "win32" or sys.maxsize < 2**32:
        raise SystemExit("Use the project's virtual environment on Windows x64")
    output.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="nabis-win-") as tmp:
        folder = Path(tmp) / "NaBis"
        build(folder)
        with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED, compresslevel=5) as z:
            for path in sorted(folder.rglob("*")):
                if path.is_file():
                    z.write(path, path.relative_to(tmp))
    with zipfile.ZipFile(output) as z:
        assert z.testzip() is None
    print(output.name, output.stat().st_size)
