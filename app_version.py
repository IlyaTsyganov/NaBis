"""Public NaBis version shared by the UI, diagnostics and build scripts."""
from pathlib import Path
import re


VERSION = Path(__file__).with_name("VERSION").read_text(encoding="ascii").strip()
if not re.fullmatch(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}", VERSION):
    raise ValueError("VERSION must contain three decimal numbers, e.g. 1.0.0")
