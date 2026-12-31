"""Build the unsigned phone/TV APK using the Android SDK and JDK 17+."""
from pathlib import Path
import os
import subprocess
import shutil
import tempfile
import zipfile

root = Path(__file__).resolve().parents[1]
app_version = (root / "VERSION").read_text(encoding="ascii").strip()
sdk = Path(os.environ.get("ANDROID_HOME",root/".work"))
tools = sdk/("build-tools/35.0.0" if (sdk/"build-tools/35.0.0").is_dir() else "build-tools/android-15")
jar = sdk/"platforms/android-35/android.jar"
java = Path(os.environ["JAVA_HOME"])/"bin" if "JAVA_HOME" in os.environ else None
out = root/"dist/unsigned.apk"
out.parent.mkdir(exist_ok=True)


def run(tool, *args):
    folder = java if tool in {"java","javac"} else tools
    cmd = folder / (tool + (".exe" if os.name == "nt" else "")) if folder else tool
    subprocess.run([cmd, *args], check=True)


with tempfile.TemporaryDirectory() as td:
    tmp = Path(td)
    if os.name == "nt" and not str(jar).isascii():
        jar = shutil.copy2(jar,tmp/"android.jar")
    assets = tmp/"assets"
    shutil.copytree(root/"android/assets",assets)
    for src in ("demo.mp3","fonts/Manrope.ttf","fonts/OFL.txt"):
        shutil.copy2(root/"web"/src,assets)
    icons = tmp/"res/drawable-nodpi"
    icons.mkdir(parents=True)
    shutil.copy2(root/"tools/app.png",icons/"icon.png")
    shutil.copy2(root/"tools/banner.png",icons)
    classes, dex = tmp/"classes", tmp/"dex"
    classes.mkdir()
    dex.mkdir()
    run("aapt2","compile","--dir",tmp/"res","-o",tmp/"res.zip")
    run("aapt2","link","-o",tmp/"app.apk","--manifest",root/"android/AndroidManifest.xml",
        "--version-name",app_version,
        "-I",jar,"-A",assets,"-0","mp3",tmp/"res.zip")
    run("javac","-encoding","UTF-8","--release","8","-classpath",jar,"-d",classes,*sorted((root/"android/src").glob("*.java")))
    run("java","-cp",tools/"lib/d8.jar","com.android.tools.r8.D8","--release","--min-api","26",
        "--lib",jar,"--output",dex,*sorted(classes.rglob("*.class")))
    with zipfile.ZipFile(tmp/"app.apk","a") as z:
        z.write(dex/"classes.dex","classes.dex")
    run("zipalign","-f","4",tmp/"app.apk",out)
    run("zipalign","-c","4",out)
    print(out.name,out.stat().st_size)
