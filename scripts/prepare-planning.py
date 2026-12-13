"""Snapshot the Wellington City Council public ArcGIS planning layers."""
from concurrent.futures import ThreadPoolExecutor
import json

from pathlib import Path
import importlib.util

spec = importlib.util.spec_from_file_location("prepare", Path(__file__).with_name("prepare-data.py"))
prepare = importlib.util.module_from_spec(spec)
spec.loader.exec_module(prepare)

WCC_AGOL = "https://services1.arcgis.com/CPYspmTk3abe6d7i/arcgis/rest/services/"
LAYERS = {
    "zoning": ("Zones_Minister_Decision", ("zone", "status")),
    "height": ("Height_Control_Area_Minister_Decision", ("height", "label", "zone", "name", "status")),
    "heritage": ("HeritageBuildingExtent_MinisterDecision", ("name", "herit", "status")),
    "flood": ("Inundation_Area", ("hazard", "name", "status")),
    "tsunami": ("Medium_Coastal_Tsunami_Hazard_Overlay", ("hazard", "name", "status")),
    "trees": ("EM_Hackathon_WCC_Layers", ("height", "area")),
}

def item(key, config):
    service, keywords = config
    root = WCC_AGOL + service + "/FeatureServer"
    info = json.loads(prepare.download(root, {"f": "json"}))
    layers = info["layers"]
    selected = next(x for x in layers if x["id"] == 22) if key == "trees" else layers[0]
    url = root + "/" + str(selected["id"])
    metadata = json.loads(prepare.download(url, {"f": "json"}))
    names = [f["name"] for f in metadata["fields"] if any(word in f["name"].lower() for word in keywords)]
    oid = metadata["objectIdField"]
    features = []
    for offset in range(0, 18000 if key == "trees" else 8000, 1000):
        page = prepare.query(url + "/query", prepare.CENTRAL if key == "trees" else prepare.CITY, ",".join(names[:14]) or oid, 1000, offset, oid + " ASC")
        features.extend(f for f in page["features"] if f["geometry"])
        if len(page["features"]) < 1000:
            break
    if not features:
        raise ValueError(f"No features: {key}")
    prepare.save(key + ".geojson", {"type": "FeatureCollection", "features": features})
    print(key, len(features), selected["name"], names, flush=True)

with ThreadPoolExecutor(max_workers=6) as pool:
    pending = {key: pool.submit(item, key, config) for key, config in LAYERS.items()}
    for key, result in pending.items():
        try:
            result.result()
        except Exception as exc:
            print(key, "failed", repr(exc), flush=True)
