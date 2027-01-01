"""Puts the program's own module pictures into source.html: python3 docs/mockups/country-setup/build.py"""
import base64, json, pathlib
here = pathlib.Path(__file__).parent; icons = here.parents[2] / "public/icons/modules"
names = "sales omni field warehouse finance accounting personnel boards meetings contracts pos manufacturing support".split()
data = {n: "data:image/svg+xml;base64," + base64.b64encode((icons / f"{n}.svg").read_bytes()).decode() for n in names}
(here / "index.html").write_text((here / "source.html").read_text().replace("/*ICONS*/{}", json.dumps(data)))
