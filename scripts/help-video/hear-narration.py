#!/usr/bin/env python3
"""What the voice says, next to what the script says (AGENTS.md: check the voice, not the text).

    python3 hear-narration.py az,ru,en personnel-reports [slug...]

Reads video/.tmp-guides/audio/<slug>.<lang>/scene-NN.mp3 with speech recognition and prints both texts. It decides
nothing: recognition mishears Azerbaijani too, so a person reads the pairs. A scene that sounds like almost none of
its words is named, because that is a phrase cut short or spoken in another language.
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


def main() -> None:
    langs, slugs = sys.argv[1].split(","), sys.argv[2:]
    model = WhisperModel("large-v3-turbo", device="cpu", compute_type="int8")
    for slug in slugs:
        for lang in langs:
            said = json.loads(subprocess.run(["node", "--input-type=module", "-e", TEXTS, slug, lang], cwd=ROOT, check=True, capture_output=True, text=True).stdout)
            for number, text in enumerate(said, 1):
                sound = ROOT / f"video/.tmp-guides/audio/{slug}.{lang}/scene-{number:02d}.mp3"
                parts, _ = model.transcribe(str(sound), language=lang, beam_size=5)
                heard = " ".join(part.text.strip() for part in parts)
                close = difflib.SequenceMatcher(None, words(text), words(heard)).ratio()
                print(f"{'!!' if close < 0.35 else 'ok'} {slug}.{lang} scene {number}: {close:.0%} alike\n   script: {text}\n   heard:  {heard}", flush=True)


main()
