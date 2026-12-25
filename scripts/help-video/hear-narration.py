#!/usr/bin/env python3
"""What the voice says, next to what the script says (AGENTS.md: check the voice, not the text).

    python3 hear-narration.py az,ru,en personnel-reports [slug...]

Reads video/.tmp-guides/audio/<slug>.<lang>/scene-NN.mp3 with speech recognition and prints both texts. It decides
nothing about the words: recognition mishears Azerbaijani too, so a person reads the pairs. A scene that sounds like
almost none of its words is named, because that is a phrase cut short or spoken in another language; one with a word too
many is heard again by the larger model, because a voice does stumble. One thing does stop the take: a
word that must not be heard at all. The English voice says the Azerbaijani name Nigar as a slur (2026-12-26) — leave that
name out of an English text.
"""
import difflib
import json
import re
import subprocess
import sys
from pathlib import Path

from faster_whisper import WhisperModel

ROOT = Path(__file__).resolve().parents[2]
TEXTS = """
import { sceneTexts } from './scripts/help-video/narrate.mjs'
const all = (await import('./video/scenarios/overrides.mjs')).default
console.log(JSON.stringify(sceneTexts(all[process.argv[1]], process.argv[1], process.argv[2])))
"""


def words(text: str) -> list[str]:
    return re.findall(r"\w+", text.lower())


NEVER = re.compile(r"\bnigg", re.IGNORECASE)


def extra(text: str, heard: str) -> list[str]:
    """Words the recording has between two words of the script: a misheard word stands in another's place, not beside it."""
    said = words(heard)
    moves = difflib.SequenceMatcher(None, words(text), said, autojunk=False).get_opcodes()
    return [word for tag, _, _, start, end in moves if tag == "insert" for word in said[start:end] if len(word) > 3 and not word.isdigit()]


def listen(model: WhisperModel, sound: Path, lang: str) -> str:
    parts, _ = model.transcribe(str(sound), language=lang, beam_size=5)
    return " ".join(part.text.strip() for part in parts)


def main() -> None:
    langs, slugs = sys.argv[1].split(","), sys.argv[2:]
    model, larger, bad = WhisperModel("large-v3-turbo", device="cpu", compute_type="int8"), None, []
    for slug in slugs:
        for lang in langs:
            said = json.loads(subprocess.run(["node", "--input-type=module", "-e", TEXTS, slug, lang], cwd=ROOT, check=True, capture_output=True, text=True).stdout)
            for number, text in enumerate(said, 1):
                sound = ROOT / f"video/.tmp-guides/audio/{slug}.{lang}/scene-{number:02d}.mp3"
                heard = listen(model, sound, lang)
                close = difflib.SequenceMatcher(None, words(text), words(heard)).ratio()
                print(f"{'!!' if close < 0.35 else 'ok'} {slug}.{lang} scene {number}: {close:.0%} alike\n   script: {text}\n   heard:  {heard}", flush=True)
                again = ""
                if odd := extra(text, heard):
                    larger = larger or WhisperModel("large-v3", device="cpu", compute_type="int8")
                    again = listen(larger, sound, lang)
                    print(f"   not in the script: {', '.join(odd)}\n   again:  {again}", flush=True)
                if NEVER.search(f"{heard} {again}"):
                    bad.append(f"{slug}.{lang} scene {number}")
    if bad:
        sys.exit(f"::error::a word nobody may hear: {', '.join(bad)}. Say the sentence without that name")


main()
