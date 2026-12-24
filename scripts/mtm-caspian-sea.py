"""
Makes src/lib/mtm/caspian-sea.json: the Caspian off Azerbaijan (Astara to
Yalama) as one outline of the water, islands counted as sea, simplified to
about fifteen metres. A zone found by name is cut by it (src/lib/mtm/zone-land.ts).

Data: OpenStreetMap coastline (© OpenStreetMap contributors, ODbL).

  1. Fetch the coastline into <dir>/coast-az.json (Overpass API):
       [out:json][timeout:180];way["natural"="coastline"](38.2,48.5,42.0,51.2);out geom;
  2. python3 scripts/mtm-caspian-sea.py <dir>     (needs shapely)
  3. Copy <dir>/caspian.json to src/lib/mtm/caspian-sea.json and run
     src/__tests__/lib-mtm-zone-land.test.ts.
"""
import json, sys
from shapely.geometry import LineString, box, Polygon
from shapely.ops import polygonize, unary_union
from shapely import STRtree
D = sys.argv[1]
coast = json.load(open(f"{D}/coast-az.json"))
ways = [LineString([(p["lon"], p["lat"]) for p in e["geometry"]]) for e in coast["elements"] if len(e["geometry"]) > 1]
B = box(48.5, 38.2, 51.2, 42.0)
segs = []
for w in ways:
    c = list(w.coords)
    segs += [LineString([a, b]) for a, b in zip(c, c[1:])]
tree = STRtree(segs)
water = []
for f in polygonize(unary_union(ways + [B.boundary])):
    p = f.representative_point(); s = segs[tree.nearest(p)]
    (ax, ay), (bx, by) = s.coords
    if (bx - ax) * (p.y - ay) - (by - ay) * (p.x - ax) < 0: water.append(f)
W = unary_union(water)
polys = list(W.geoms) if hasattr(W, "geoms") else [W]
polys = [Polygon(p.exterior) for p in polys]  # islands count as sea: a zone keeps no islands
polys = [p for p in polys if p.area > 1e-5]
polys.sort(key=lambda p: -p.area)
out = []
for p in polys:
    s = p.simplify(0.00015, preserve_topology=True)
    s = Polygon(s.exterior)
    out.append([[round(x, 5), round(y, 5)] for x, y in s.exterior.coords])
print(len(polys), [len(r) for r in out], round(sum(Polygon(r).area for r in out), 3), file=sys.stderr)
json.dump(out, open(f"{D}/caspian.json", "w"), separators=(",", ":"))
