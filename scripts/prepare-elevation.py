"""Measure indicative rooftop heights against the 2025 LINZ ground/surface grids."""
from concurrent.futures import ThreadPoolExecutor
import importlib.util
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlencode
import xml.etree.ElementTree as ET

from osgeo import gdal, ogr, osr
import numpy as np

spec = importlib.util.spec_from_file_location("prepare", Path(__file__).with_name("prepare-data.py"))
prepare = importlib.util.module_from_spec(spec)
spec.loader.exec_module(prepare)
gdal.UseExceptions()
LINZ = "https://services.arcgis.com/xdsHIIxuCWByZiCB/arcgis/rest/services/LINZ_NZ_Building_Outlines/FeatureServer/0/query"
S3 = "https://nz-elevation.s3.amazonaws.com/"
FOLDER = "wellington/wellington-city_2025/"
ZONES = ("BQ31", "BQ32", "BR31", "BR32")
BBOX = (174.735, -41.346, 174.843, -41.247)


def stac_keys(sheet):
    prefix = FOLDER + "dem_1m/2193/" + sheet
    xml = ET.fromstring(prepare.download(S3, {"list-type": 2, "prefix": prefix, "max-keys": 1000}))
    return [n.text for n in xml.iter("{http://s3.amazonaws.com/doc/2006-03-01/}Key") if n.text.endswith(".json")]


def overlap(raster):
    x0, y0, x1, y1 = raster["bbox"]
    return x1 > BBOX[0] and y1 > BBOX[1] and x0 < BBOX[2] and y0 < BBOX[3]


def fetch_raster(key, directory):
    target = directory / key.split("/")[-3] / key.split("/")[-1]
    target.parent.mkdir(exist_ok=True)
    target.write_bytes(prepare.download(S3 + key))
    return str(target)


def building_features():
    # Partition the ArcGIS request so an individual transient failure has a small retry footprint.
    x0, y0, x1, y1 = BBOX
    areas = [(x0 + (x1 - x0) * i / 4, y0 + (y1 - y0) * j / 4,
              x0 + (x1 - x0) * (i + 1) / 4, y0 + (y1 - y0) * (j + 1) / 4) for i in range(4) for j in range(4)]

    def page_area(bbox):
        for offset in range(0, 8000, 2000):
            data = prepare.query(LINZ, bbox, "OBJECTID,building_id,name", 2000, offset, "OBJECTID ASC")
            yield from data["features"]
            if len(data["features"]) < 2000:
                break

    with ThreadPoolExecutor(max_workers=4) as pool:
        chunks = pool.map(lambda area: list(page_area(area)), areas)
        return list({f["properties"]["building_id"]: f for chunk in chunks for f in chunk}.values())


def estimate_height(feature, ground, surface):
    geometry = ogr.CreateGeometryFromJson(json.dumps(feature["geometry"]))
    if not geometry:
        return None
    geometry.Transform(transform)
    x0, x1, y0, y1 = geometry.GetEnvelope()
    gx, _, _, gy, _, _ = ground.GetGeoTransform()
    sx, _, _, sy, _, _ = surface.GetGeoTransform()
    x0, x1 = int(np.floor(x0)), int(np.ceil(x1))
    y0, y1 = int(np.floor(y0)), int(np.ceil(y1))
    width, height = x1 - x0, y1 - y0
    if not (0 < width < 2000 and 0 < height < 2000):
        return None
    ax, ay = int(x0 - gx), int(gy - y1)
    bx, by = int(x0 - sx), int(sy - y1)
    if min(ax, ay, bx, by) < 0 or ax + width > ground.RasterXSize or ay + height > ground.RasterYSize or bx + width > surface.RasterXSize or by + height > surface.RasterYSize:
        return None
    a = ground.ReadAsArray(ax, ay, width, height)
    b = surface.ReadAsArray(bx, by, width, height)
    if a is None or b is None:
        return None
    if width * height <= 25:
        pixels = np.ones((height, width), dtype=bool)
    else:
        mask = gdal.GetDriverByName("MEM").Create("", width, height, 1, gdal.GDT_Byte)
        mask.SetGeoTransform((x0, 1, 0, y1, 0, -1))
        mask.SetProjection(nztm.ExportToWkt())
        vector = ogr.GetDriverByName("Memory").CreateDataSource("")
        layer = vector.CreateLayer("roof", nztm)
        shape = ogr.Feature(layer.GetLayerDefn())
        shape.SetGeometry(geometry)
        layer.CreateFeature(shape)
        gdal.RasterizeLayer(mask, [1], layer, burn_values=[1])
        pixels = mask.ReadAsArray() > 0
    usable = pixels & np.isfinite(a) & np.isfinite(b) & (a > -100) & (b > -100)
    if not usable.any():
        return None
    value = float(np.percentile((b - a)[usable], 80))
    return round(value, 1) if 1.3 <= value <= 200 else None


wgs = osr.SpatialReference()
wgs.ImportFromEPSG(4326)
wgs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
nztm = osr.SpatialReference()
nztm.ImportFromEPSG(2193)
nztm.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
transform = osr.CoordinateTransformation(wgs, nztm)

if __name__ == "__main__":
    with ThreadPoolExecutor(max_workers=12) as pool:
        footprints_job = pool.submit(building_features)
        keys = [item for items in pool.map(stac_keys, ZONES) for item in items]
        print("Checking raster tiles:", len(keys), flush=True)
        items = pool.map(lambda key: json.loads(prepare.download(S3 + key)), keys)
        selected = [key.replace(".json", ".tiff") for key, item in zip(keys, items) if overlap(item)]
        print("Elevation raster pairs:", selected, flush=True)
        with TemporaryDirectory(dir="/tmp") as scratch:
            directory = Path(scratch)
            ground_files = list(pool.map(lambda key: fetch_raster(key, directory), selected))
            surface_files = list(pool.map(lambda key: fetch_raster(key.replace("/dem_1m/", "/dsm_1m/"), directory), selected))
            ground = gdal.BuildVRT(str(directory / "ground.vrt"), ground_files)
            surface = gdal.BuildVRT(str(directory / "surface.vrt"), surface_files)
            features = footprints_job.result()
            measured = 0
            for feature in features:
                p = feature["properties"]
                height = estimate_height(feature, ground, surface) if feature["geometry"] else None
                measured += height is not None
                feature["properties"] = {"building_id": p["building_id"], "name": p.get("name") or "",
                                         "height": height if height is not None else 4.5,
                                         "method": "lidar" if height is not None else "illustrative"}
            if measured < 500:
                raise RuntimeError(f"Only {measured} roofs with LiDAR heights")
            prepare.save("central-buildings.geojson", {"type": "FeatureCollection", "features": [f for f in features if f["geometry"]]})
            ground = None
            surface = None
            print(f"{measured} modelled heights from LiDAR across {len(features)} rooftops.", flush=True)
