"""Song language selection, independent of the UI locale."""
from functools import lru_cache
import re

# Region preferences survive saves. Whisper has a single token per language.
REGIONS = {"es-ES": "es", "es-MX": "es", "pt-PT": "pt", "pt-BR": "pt"}
LANGUAGES = frozenset("ru en uk es pt de fr it pl ja ko zh tr nl sv fi ar hi el he id vi cs ro hu da no".split())
EAST_ASIAN = {"zh", "ja", "ko"}
HAN = re.compile(r"[\u2f00-\u2fd5\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\U00020000-\U0002fa1f]")
KANA = re.compile(r"[ぁ-ゟァ-ヿｦ-ﾟ]")
HANGUL = re.compile(r"[가-힣ㄱ-ㅣᄀ-ᇿ]")


def preference(value):
    if isinstance(value, str) and (value in LANGUAGES or value in REGIONS):
        return value
    return "auto"


@lru_cache(maxsize=1)
def _profiles():
    from langdetect import DetectorFactory, PROFILES_DIRECTORY

    factory = DetectorFactory()
    factory.set_seed(0)
    factory.load_profile(PROFILES_DIRECTORY)
    return factory


@lru_cache(maxsize=32)
def _detect(text):
    if KANA.search(text):
        return "ja"
    if HANGUL.search(text):
        return "ko"
    if HAN.search(text):
        return "zh"
    if re.search("[іїєґ]", text):
        return "uk"
    for script, code in (("[א-ת]", "he"), ("[ء-ي]", "ar"), ("[Α-ω]", "el"), ("[ऀ-ॿ]", "hi")):
        if re.search(script, text):
            return code
    if re.search("[а-яё]", text):
        if re.search("[ыэёъ]", text) or len(text) < 40:
            return "ru"
        fallback = "ru"
    else:
        fallback = "en"
    if len(text) < 16 or not any(c.isalpha() for c in text):
        return fallback
    try:
        from langdetect.lang_detect_exception import LangDetectException
    except ImportError:
        return fallback
    try:
        detector = _profiles().create()
        detector.append(text)
        ranked = detector.get_probabilities()
    except (LangDetectException, OSError):
        return fallback
    if ranked and ranked[0].prob >= .65 and ranked[0].lang in LANGUAGES:
        lang = ranked[0].lang
        if (fallback == "ru") == (lang in {"ru", "uk"}):
            return lang
    return fallback


def language_for(text, choice="auto"):
    code = preference(choice)
    if code != "auto":
        return REGIONS.get(code, code)
    # Normalize whitespace and avoid caching entire recordings' lyrics.
    return _detect(re.sub(r"\s+", " ", text[:4000].casefold()).strip())


def from_lines(lines, choice="auto"):
    return language_for(" ".join(w[0] for row in lines for w in row), choice)
