"""Test song for offline searches and karaoke preparation."""


def demo():
    # Original lines timed to the 120 bpm instrumental.
    phrases = [
        (2, "Сегодня|весь|город|поёт", [0, 1, 1.5, 2.5]),
        (6, "И|окна|горят|до|утра", [0, 0.25, 1.25, 2, 2.5]),
        (10, "Пускай|этот|дождь|подождёт", [0, 1, 1.5, 2.25]),
        (14, "Нам|сцена|сегодня|мала", [0, 0.5, 1.5, 2.5]),
        (18, "Пой|со|мной|во|весь|голос", [0, 0.75, 1, 2, 2.25, 2.75]),
        (22, "Слышишь,|нам|вторит|весь|город", [0, 1, 1.5, 2.5, 2.75]),
        (26, "Ещё|раз,|ещё|на|бис", [0, 0.75, 1.5, 2.25, 2.75]),
        (30, "Три,|два,|один!", [0, 0.5, 1]),
    ]
    lines = []
    for start, phrase, marks in phrases:
        times = [start + 0.06 + x for x in marks] + [min(31.87, start + 3.68)]
        lines.append(
            [[word, times[i], times[i + 1] - 0.05] for i, word in enumerate(phrase.split("|"))]
        )
    return {
        "id": "demo",
        "title": "Весь город поёт",
        "artist": "На бис",
        "album": "Демо",
        "duration": 32,
        "created": 0,
        "source": "Демо",
        "audio": "Студийный минус",
        "timing": "Метки слов",
        "lines": lines,
        "notes": [],
        "video": [],
    }
