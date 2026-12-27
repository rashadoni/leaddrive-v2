"""Put the drawn icons of the program into the page: python3 build.py"""
import base64, json, pathlib
here = pathlib.Path(__file__).parent
icons = here.parents[2] / "public" / "icons"
use = {"pay": "kabinet/pay", "leave": "kabinet/leave", "sick": "modules/health", "over": "kabinet/clock", "exit": "documents/exit", "cal": "kabinet/tabel"}
data = {k: "data:image/svg+xml;base64," + base64.b64encode((icons / f"{v}.svg").read_bytes()).decode() for k, v in use.items()}
page = (here / "src.html").read_text().replace("/*ICONS*/{}", json.dumps(data))
(here / "index.html").write_text(page)
