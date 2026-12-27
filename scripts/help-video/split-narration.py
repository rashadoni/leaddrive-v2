#!/usr/bin/env python3
"""A lesson is spoken in one breath, so its tone is one; the film needs it scene by scene (owner, 2026-12-27: «озвучки в
разных тонах, в некоторых как робот, в некоторых на турецком даже»).

    python3 split-narration.py lessons.json <sound> <out>

lessons.json: {"<slug>.<lang>": [text of scene 1, …]}; <sound>/<slug>.<lang>.pcm — the whole lesson, 24 kHz mono PCM16.
<out>/<slug>.<lang>.scene-NN.pcm — the scenes. Where to cut is found by hearing: of all the pauses the ones are taken that
give every scene its own words. A lesson that cannot be cut so is named, nothing of it is written, and the run is red.

The table says what an ear would: how fast every scene is, how high the voice stands and which language it sounds like
(«az 0.93 tr 0.04»). A scene that sounds more like Turkish than Azerbaijani, or stands apart from its lesson, is marked.
"""
import difflib
import json
import re
import sys
import unicodedata
from functools import lru_cache
from pathlib import Path

import numpy as np

RATE, FRAME = 24_000, 480  # 20 ms
CLOSE_ENOUGH = {"az": 0.45, "ru": 0.6, "en": 0.6}
NEIGHBOUR = {"az": "tr", "ru": "uk", "en": "nl"}


def plain(text: str) -> str:
    text = text.lower().replace("ə", "e").replace("ı", "i")
    return re.sub(r"[^\w]+", " ", "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c))).strip()


def loudness(sound: np.ndarray) -> np.ndarray:
    frames = sound[: len(sound) // FRAME * FRAME].reshape(-1, FRAME).astype(np.float64)
    return 10 * np.log10(np.mean(frames**2, axis=1) + 1)


def pauses(sound: np.ndarray, shortest: float = 0.22) -> list[tuple[float, float]]:
    """The silences of the sound, in seconds."""
    loud = loudness(sound)
    quiet = loud < np.percentile(loud, 90) - 28
    out, start = [], None
    for i, silent in enumerate([*quiet, False]):
        if silent and start is None:
            start = i
        elif not silent and start is not None:
            if (i - start) * FRAME / RATE >= shortest:
                out.append((start * FRAME / RATE, i * FRAME / RATE))
            start = None
    return out


def cut(texts: list[str], heard: list[tuple[float, float, str]], silences: list[tuple[float, float]], length: float) -> tuple[list[tuple[float, float]], list[float]]:
    """The pauses that end the scenes, and how much every scene sounds like its own words."""
    ends = [(a + b) / 2 for a, b in silences if a > 0.3 and b < length - 0.3]
    points = [0.0, *ends, length]
    words = [((a + b) / 2, plain(word)) for a, b, word in heard]
    script = [plain(text) for text in texts]
    pace = length / max(1, sum(map(len, script)))

    @lru_cache(None)
    def alike(scene: int, i: int, j: int) -> float:
        said = " ".join(word for at, word in words if points[i] <= at < points[j])
        return difflib.SequenceMatcher(None, script[scene], said, autojunk=False).ratio()

    @lru_cache(None)
    def best(scene: int, i: int) -> tuple[float, tuple[int, ...]]:
        if scene == len(script) - 1:
            return alike(scene, i, len(points) - 1) * len(script[scene]), ()
        top: tuple[float, tuple[int, ...]] = (-1.0, ())
        expected = len(script[scene]) * pace
        for j in range(i + 1, len(points) - (len(script) - 1 - scene)):
            if points[j] - points[i] < expected * 0.55:
                continue
            if points[j] - points[i] > expected * 1.7 + 2:
                break
            rest, more = best(scene + 1, j)
            if rest < 0:
                continue
            gap = silences_of[j]
            score = alike(scene, i, j) * len(script[scene]) + rest + min(gap, 1.5)  # of two equal places the longer pause
            if score > top[0]:
                top = (score, (j, *more))
        return top

    silences_of = {k + 1: b - a for k, (a, b) in enumerate([(a, b) for a, b in silences if a > 0.3 and b < length - 0.3])}
    score, chosen = best(0, 0)
    if score < 0:
        return [], []
    marks = [0, *chosen, len(points) - 1]
    return [(points[a], points[b]) for a, b in zip(marks, marks[1:])], [alike(n, a, b) for n, (a, b) in enumerate(zip(marks, marks[1:]))]


def trimmed(sound: np.ndarray, start: float, end: float, margin: float = 0.12) -> np.ndarray:
    part = sound[int(start * RATE) : int(end * RATE)]
    loud = loudness(part)
    speech = np.flatnonzero(loud >= np.percentile(loud, 90) - 30)
    if not len(speech):
        return part
    keep = int(margin * RATE)
    return part[max(0, speech[0] * FRAME - keep) : min(len(part), (speech[-1] + 1) * FRAME + keep)]


def pitch(sound: np.ndarray) -> float:
    """How high the voice stands: the middle of what the voiced 40 ms pieces repeat at, 80–400 Hz."""
    size, found = RATE // 25, []
    lows, highs = RATE // 400, RATE // 80
    loud = np.sqrt(np.mean(sound.astype(np.float64) ** 2)) or 1
    for at in range(0, len(sound) - size - highs, size):
        a = sound[at : at + size].astype(np.float64)
        if np.sqrt(np.mean(a**2)) < loud * 0.5:
            continue
        a = a - a.mean()
        full = np.correlate(a, a, "full")[size - 1 :]
        lag = lows + int(np.argmax(full[lows:highs]))
        if full[0] > 0 and full[lag] / full[0] > 0.5:
            found.append(RATE / lag)
    return float(np.median(found)) if found else 0.0


def for_ear(sound: np.ndarray) -> np.ndarray:
    """16 kHz floats, as the recogniser wants them."""
    x = sound.astype(np.float32) / 32768
    at = np.arange(0, len(x) - 1, RATE / 16_000)
    return np.interp(at, np.arange(len(x)), x).astype(np.float32)


def languages(model, sound: np.ndarray, lang: str) -> dict[str, float]:
    _, _, every = model.detect_language(for_ear(sound))
    known = dict(every)
    return {one: known.get(one, 0.0) for one in (lang, NEIGHBOUR.get(lang, "tr"))}


def table(name: str, lang: str, model, parts: list[np.ndarray], texts: list[str], alike: list[float] | None = None) -> tuple[list[str], float]:
    rows = []
    for part, text in zip(parts, texts):
        length = len(part) / RATE
        rows.append((length, len(text) / max(length, 0.1), pitch(part), languages(model, part, lang)))
    pace, high = np.median([row[1] for row in rows]), np.median([row[2] for row in rows])
    odd = []
    for n, (length, fast, stands, sounds) in enumerate(rows, 1):
        own, other = sounds[lang], [v for k, v in sounds.items() if k != lang][0]
        marks = [word for word, wrong in (("ACCENT", other > own), ("PACE", abs(fast / pace - 1) > 0.22), ("TONE", high and abs(stands / high - 1) > 0.15)) if wrong]
        said = f" {alike[n - 1]:.0%} alike" if alike else ""
        print(f"{name} scene {n}: {length:.1f} s, {fast:.1f} letters a second, {stands:.0f} Hz, {' '.join(f'{k} {v:.2f}' for k, v in sounds.items())}{said} {' '.join(marks)}", flush=True)
        odd += [f"{name} scene {n}: {mark}" for mark in marks]
    print(f"{name}: {sum(row[0] for row in rows):.0f} s, {pace:.1f} letters a second, {high:.0f} Hz", flush=True)
    return odd, float(high)


def apart(heights: dict[str, float], limit: float = 0.12) -> list[str]:
    """Lessons whose voice stands higher or lower than in the rest of the same language: to a listener another person."""
    out = []
    for lang in sorted({name.split(".")[1] for name in heights}):
        own = {name: high for name, high in heights.items() if name.endswith(f".{lang}") and high}
        middle = np.median(list(own.values())) if own else 0
        out += [f"{name}: {high:.0f} Hz of {middle:.0f}" for name, high in own.items() if abs(high / middle - 1) > limit]
    return out


def main() -> None:
    from faster_whisper import WhisperModel

    lessons, sounds, out = json.loads(Path(sys.argv[1]).read_text()), Path(sys.argv[2]), Path(sys.argv[3])
    out.mkdir(parents=True, exist_ok=True)
    model, bad, odd = WhisperModel("large-v3-turbo", device="cpu", compute_type="int8"), [], []
    heights: dict[str, float] = {}
    for name, texts in lessons.items():
        lang = name.split(".")[1]
        sound = np.frombuffer((sounds / f"{name}.pcm").read_bytes(), dtype="<i2")
        length = len(sound) / RATE
        parts, _ = model.transcribe(for_ear(sound), language=lang, beam_size=5, word_timestamps=True)
        heard = [(word.start, word.end, word.word) for part in parts for word in part.words or []]
        places, alike = cut(texts, heard, pauses(sound), length)
        if not places or min(alike) < CLOSE_ENOUGH.get(lang, 0.6) * 0.7 or sum(alike) / len(alike) < CLOSE_ENOUGH.get(lang, 0.6):
            bad.append(name)
            print(f"!! {name}: {length:.0f} s cannot be cut into its {len(texts)} scenes ({', '.join(f'{a:.0%}' for a in alike)})\n   heard: {' '.join(word for *_, word in heard)[:1500]}", flush=True)
            continue
        scenes = [trimmed(sound, a, b) for a, b in places]
        marks, heights[name] = table(name, lang, model, scenes, texts, alike)
        odd += marks
        for n, scene in enumerate(scenes, 1):
            (out / f"{name}.scene-{n:02d}.pcm").write_bytes(scene.astype("<i2").tobytes())
    odd += [f"{one} — APART from the other lessons" for one in apart(heights)]
    print("\n".join(["TO HEAR AGAIN:", *odd]) if odd else "every scene is even", flush=True)
    if bad:
        sys.exit(f"::error::not cut: {', '.join(bad)}")


if __name__ == "__main__":
    main()
