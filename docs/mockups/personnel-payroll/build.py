"""Puts the CRM's own pictures inside the page, so the mock is one file: python3 build.py"""
import base64, json, pathlib
here = pathlib.Path(__file__).parent; icons = here.parents[2] / "public/icons"
names = {"cert": "documents/certificate", "clock": "kabinet/clock", "salary": "documents/salary", "signed": "documents/signed", "bank": "modules/finance",
         "pdf": "documents/pdf", "send": "kabinet/docs", "fin": "modules/accounting", "cal": "documents/deadline", "tax": "documents/settlement", "held": "documents/handover", "less": "kabinet/me"}
data = {key: "data:image/svg+xml;base64," + base64.b64encode((icons / f"{path}.svg").read_bytes()).decode() for key, path in names.items()}
page = (here / "src.html").read_text().replace("<script>\n{", "<script>\nconst IC=" + json.dumps(data) + ";\n{", 1)
(here / "index.html").write_text(page)
