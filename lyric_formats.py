"""Convert downloaded TTML and LyricsPlus subtitles to NaBis enhanced LRC."""
from __future__ import annotations

import math
import re
from xml.etree import ElementTree as ET

import lyrics


def clock(value):
    """TTML clock, offset time, or a numeric track length in seconds."""
    if value is None:
        return None
    try:
        text = str(value).strip()
        if text.endswith("ms"):
            seconds = float(text[:-2]) / 1000
        else:
            seconds = 0.0
            for part in text.removesuffix("s").split(":"):
                seconds = seconds * 60 + float(part)
        return seconds if 0 <= seconds < 86400 else None
    except ValueError:
        return None


def _words(parts, text):
    # A boundary is a space before or after a syllable. Never substitute a
    # partial word stream for the full text or let it break later alignment.
    words = []
    separated = True
    for part, start, end in parts:
        token = part.strip()
        if not token:
            separated = True
            continue
        if start is None or end is None or not 0 <= start < end or len(token.split()) > 1:
            return []
        if words and words[-1][2] > start + .025:
            return []
        if separated or part[0].isspace() or re.search(r"[\u3040-\u9fff]", token):
            if words:
                words[-1][2] = min(words[-1][2], start)
            words.append([token, start, end])
        else:
            words[-1][0] += token
            words[-1][2] = end
        separated = part[-1].isspace()
    if "".join(w[0] for w in words) != "".join(text.split()):
        return []
    return words if all(b - a >= .025 for _, a, b in words) else []


def _encode(lines):
    out = []
    lines.sort(key=lambda row: row[0])
    for i, (start, end, text, parts) in enumerate(lines):
        text = " ".join(text.split())
        if not text or lyrics.GAP.fullmatch(text):
            continue
        following = lines[i+1][0] if i+1 < len(lines) else math.inf
        words = _words(parts, text)
        if words and abs(words[0][1] - start) < .8 and words[-1][2] <= following + .02:
            out.append(lyrics.lrc([words]).strip())
        else:
            out.append(f"[{lyrics.stamp(start)}]{text}")
        if end is not None and start + .1 < end < following - .1:
            out.append(f"[{lyrics.stamp(end)}]")
    return "\n".join(out)


def ttml(raw):
    if not raw or len(raw) > 1_500_000 or re.search(
            r"<!\s*(?:DOCTYPE|ENTITY)", raw, re.I):
        return ""
    root = ET.fromstring(raw)
    lines = []

    def fragments(node, begin=None, end=None, depth=0):
        if depth > 16:
            raise ValueError("Too many nested TTML spans")
        role = next((v for k, v in node.attrib.items() if k.split("}")[-1] == "role"), "")
        if role in ("x-bg", "x-translation", "x-roman", "x-transliteration"):
            return
        if node.tag.split("}")[-1] == "span" and "begin" in node.attrib:
            begin, end = clock(node.get("begin")), clock(node.get("end"))
        if node.text:
            yield node.text, begin, end
        for child in node:
            if child.tag.split("}")[-1] == "span":
                yield from fragments(child, begin, end, depth + 1)
            if child.tail:
                yield child.tail, begin, end

    for p in root.iterfind(".//{*}body//{*}p"):
        parts = list(fragments(p))
        start = clock(p.get("begin"))
        if start is None:
            start = next((a for _, a, _ in parts if a is not None), None)
        if start is not None:
            lines.append((start, clock(p.get("end")), "".join(t for t, _, _ in parts), parts))
    return _encode(lines)


def lyricsplus(data):
    lines = []
    for row in data.get("lyrics") or []:
        if not isinstance(row, dict) or row.get("time") is None:
            continue
        start = float(row["time"]) / 1000
        if not 0 <= start < 86400:
            continue
        end = start + float(row.get("duration") or 0) / 1000
        parts = []
        for s in row.get("syllabus") or []:
            if not isinstance(s, dict) or s.get("time") is None:
                continue
            t = float(s["time"]) / 1000
            parts.append((s.get("text") or "", t, t + float(s.get("duration") or 0) / 1000))
        text = row.get("text") or "".join(t for t, _, _ in parts)
        lines.append((start, end, text, parts))
    return _encode(lines)
