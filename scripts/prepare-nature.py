"""Prepare the harbour mask and illustrative tree placements for the map."""
from concurrent.futures import ThreadPoolExecutor
import importlib.util
import json
from math import pi, sqrt
from pathlib import Path
from tempfile import TemporaryDirectory

from osgeo import gdal, ogr, osr
import numpy as np

spec = importlib.util.spec_from_file_location("elevation", Path(__file__).with_name("prepare-elevation.py"))
elevation = importlib.util.module_from_spec(spec)
spec.loader.exec_module(elevation)
prepare = elevation.prepare
COAST_SERVICE = "https://services3.arcgis.com/fp1tibNcN9mbExhG/arcgis/rest/services/NZ_Coastlines_and_Islands_Polygons_Topo_1_50k/FeatureServer"
HARBOUR_BOUNDS = (174.756, -41.362, 174.959, -41.184)


def harbour():
    layer = json.loads(prepare.download(COAST_SERVICE, {"f": "json"}))["layers"][0]["id"]
    query = {
        "f": "geojson", "where": "1=1", "inSR": 4326, "outSR": 4326,
        "geometry": ",".join(map(str, HARBOUR_BOUNDS)), "geometryType": "esriGeometryEnvelope",
        "spatialRel": "esriSpatialRelIntersects", "geometryPrecision": 6,
        "outFields": "OBJECTID", "maxAllowableOffset": 0.000025,
    }
    land = json.loads(prepare.download(f"{COAST_SERVICE}/{layer}/query", query))
    harbour_mask = ogr.CreateGeometryFromWkt(
        "POLYGON ((174.756 -41.184,174.959 -41.184,174.959 -41.358,"
        "174.848 -41.347,174.818 -41.337,174.756 -41.322,174.756 -41.184))"
    )
    for feature in land["features"]:
        geom = ogr.CreateGeometryFromJson(json.dumps(feature["geometry"]))
        if not geom.IsValid():
            geom = geom.MakeValid()
        harbour_mask = harbour_mask.Difference(geom)
    # Keep the connected body of water that contains the inner harbour.
    center = ogr.CreateGeometryFromWkt("POINT (174.834 -41.269)")
    if harbour_mask.GetGeometryName() == "MULTIPOLYGON":
        harbour_mask = next(g.Clone() for g in harbour_mask if g.Contains(center))
    if not harbour_mask.Contains(center):
        raise RuntimeError("The LINZ shoreline mask did not capture the inner harbour")
    data = {"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {},
            "geometry": json.loads(harbour_mask.ExportToJson())}]}
    prepare.save("harbour.geojson", data)
    print("Harbour mask prepared", flush=True)


def sample_above_ground(ground, surface, x, y):
    metres = []
    for raster in (ground, surface):
        left, _, _, top, _, _ = raster.GetGeoTransform()
        col, row = int(x - left), int(top - y)
        if not (0 <= col < raster.RasterXSize and 0 <= row < raster.RasterYSize):
            return None
        value = float(raster.ReadAsArray(col, row, 1, 1)[0, 0])
        if not np.isfinite(value) or value < -100:
            return None
        metres.append(value)
    return metres[1] - metres[0]


def place_trees(ground, surface):
    canopy = json.loads((prepare.OUT / "trees.geojson").read_text())["features"]
    reverse = osr.CoordinateTransformation(elevation.nztm, elevation.wgs)
    trees = []
    for feature in canopy:
        polygon = ogr.CreateGeometryFromJson(json.dumps(feature["geometry"]))
        polygon.Transform(elevation.transform)
        parts = list(polygon) if polygon.GetGeometryName() == "MULTIPOLYGON" else [polygon]
        for part in parts:
            area = part.GetArea()
            if area < 23:
                continue
            point = part.PointOnSurface()
            if not point or point.IsEmpty():
                continue
            x, y = point.GetX(), point.GetY()
            x0, x1, y0, y1 = part.GetEnvelope()
            # Sampling polygon interiors places individual crowns in larger woodland patches.
            step = max(11, sqrt(area / 32))
            points = [(x, y)]
            if area > 190:
                for gy in np.arange(y0 + step / 2, y1, step):
                    for gx in np.arange(x0 + step / 2, x1, step):
                        if (gx - x) ** 2 + (gy - y) ** 2 < 48:
                            continue
                        candidate = ogr.Geometry(ogr.wkbPoint)
                        candidate.AddPoint_2D(gx, gy)
                        if part.Contains(candidate):
                            points.append((gx, gy))
            for rank, (x, y) in enumerate(points):
                height = sample_above_ground(ground, surface, x, y)
                if height is None or not 2.5 <= height < 44:
                    continue
                radius = min(6.8, max(1.55, min(0.38 * height, 0.86 * sqrt(area / pi))))
                lon, lat, _ = reverse.TransformPoint(x, y)
                trees.append([round(lon, 6), round(lat, 6), round(height, 1), round(radius, 1), rank])
    if len(trees) < 1000:
        raise RuntimeError(f"Only {len(trees)} tree locations")
    prepare.save("tree-instances.json", trees)
    print(f"{len(trees)} visually modelled trees from WCC canopy and LINZ LiDAR", flush=True)


def trees():
    with ThreadPoolExecutor(max_workers=12) as pool:
        keys = [item for items in pool.map(elevation.stac_keys, elevation.ZONES) for item in items]
        items = pool.map(lambda key: json.loads(prepare.download(elevation.S3 + key)), keys)
        selected = [key.replace(".json", ".tiff") for key, item in zip(keys, items) if elevation.overlap(item)]
        with TemporaryDirectory() as scratch:
            folder = Path(scratch)
            ground_files = list(pool.map(lambda key: elevation.fetch_raster(key, folder), selected))
            surface_files = list(pool.map(lambda key: elevation.fetch_raster(key.replace("/dem_1m/", "/dsm_1m/"), folder), selected))
            ground = gdal.BuildVRT(str(folder / "ground.vrt"), ground_files)
            surface = gdal.BuildVRT(str(folder / "surface.vrt"), surface_files)
            place_trees(ground, surface)
            ground = None
            surface = None


if __name__ == "__main__":
    with ThreadPoolExecutor(max_workers=2) as pool:
        jobs = [pool.submit(harbour), pool.submit(trees)]
        for job in jobs:
            job.result()
