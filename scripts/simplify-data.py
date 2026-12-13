"""Clip broad source polygons and simplify display geometry for web delivery."""
import json
from pathlib import Path
import sys

from osgeo import gdal, ogr

gdal.PushErrorHandler("CPLQuietErrorHandler")
DATA = Path(__file__).resolve().parents[1] / "dist" / "data"
AREA = (174.727, -41.347, 174.845, -41.234)
WKT = "POLYGON (({a} {b},{c} {b},{c} {d},{a} {d},{a} {b}))".format(**dict(zip("abcd", AREA)))
CLIP = ogr.CreateGeometryFromWkt(WKT)
TOLERANCE = {"zoning": .000018, "height": .000012, "heritage": .000008, "flood": .000033, "tsunami": .000022, "trees": .000017}


def clean_coordinates(value):
    if value and isinstance(value[0], (float, int)):
        return [round(coord, 6) for coord in value[:2]]
    return [clean_coordinates(member) for member in value]


def polygons(geometry):
    if geometry.GetGeometryName() == "POLYGON":
        return [geometry]
    if geometry.GetGeometryName() == "MULTIPOLYGON" or geometry.GetGeometryName() == "GEOMETRYCOLLECTION":
        return [polygon for i in range(geometry.GetGeometryCount()) for polygon in polygons(geometry.GetGeometryRef(i))]
    return []


def prepare_layer(layer):
    path = DATA / (layer + ".geojson")
    data = json.loads(path.read_text())
    clean = []
    for feature in data["features"]:
        if layer == "trees" and feature["properties"].get("Shape__Area", 0) < 40:
            continue
        geometry = ogr.CreateGeometryFromJson(json.dumps(feature["geometry"]))
        if not geometry:
            continue
        geometry = geometry.SimplifyPreserveTopology(TOLERANCE[layer])
        if not geometry or geometry.IsEmpty():
            continue
        if not geometry.IsValid():
            geometry = geometry.MakeValid()
        geometry = geometry.Intersection(CLIP) if geometry else None
        if not geometry or geometry.IsEmpty():
            continue
        parts = polygons(geometry)
        if not parts:
            continue
        out = ogr.Geometry(ogr.wkbMultiPolygon)
        for part in parts:
            out.AddGeometry(part)
        obj = json.loads(out.ExportToJson())
        obj["coordinates"] = clean_coordinates(obj["coordinates"])
        feature["geometry"] = obj
        clean.append(feature)
    data["features"] = clean
    path.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False))
    print(layer, len(clean), path.stat().st_size, flush=True)


for name in sys.argv[1:]:
    prepare_layer(name)
