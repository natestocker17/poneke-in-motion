"""Warp the LINZ historical colour/monochrome surveys into aligned web images."""
from concurrent.futures import ThreadPoolExecutor
import importlib.util
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import xml.etree.ElementTree as ET

from osgeo import gdal, osr
import numpy as np

spec = importlib.util.spec_from_file_location("prepare", Path(__file__).with_name("prepare-data.py"))
prepare = importlib.util.module_from_spec(spec)
spec.loader.exec_module(prepare)
gdal.UseExceptions()

S3 = "https://nz-imagery.s3.amazonaws.com/"
BOUNDS = (174.739, -41.342, 174.839, -41.249)
SHEETS = ("BQ31", "BQ32")
SURVEYS = [
    ("1979–80", "1979-80", "wellington_sn5497_1979-1980_0.4m", "SN5497"),
    ("1991", "1991", "wellington_sn11776_1991_0.75m", "SN11776"),
    ("2000", "2000", "wellington_snc25047_2000_0.75m", "SNC25047"),
]


def transform(code):
    crs = osr.SpatialReference()
    crs.ImportFromEPSG(code)
    crs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    return crs


mercator = osr.CoordinateTransformation(transform(4326), transform(3857))


def keys(folder):
    for sheet in SHEETS:
        data = ET.fromstring(prepare.download(S3, {"list-type": 2, "prefix": folder + sheet, "max-keys": 1000}))
        yield from (n.text for n in data.iter("{http://s3.amazonaws.com/doc/2006-03-01/}Key") if n.text.endswith(".json"))


def intersects(item):
    w, s, e, n = item["bbox"]
    x0, y0, x1, y1 = BOUNDS
    return e > x0 and w < x1 and n > y0 and s < y1


def list_assets(folder, pool):
    names = list(keys(folder))
    items = pool.map(lambda key: json.loads(prepare.download(S3 + key)), names)
    return [key.rsplit("/", 1)[0] + "/" + item["assets"]["visual"]["href"].removeprefix("./")
            for key, item in zip(names, items) if intersects(item)]


def fetch(key, scratch):
    path = scratch / key.rsplit("/", 1)[-1]
    path.write_bytes(prepare.download(S3 + key))
    return str(path)


def render(survey, pool):
    label, slug, item, survey_id = survey
    folder = f"wellington/{item}/rgb/2193/"
    metadata = json.loads(prepare.download(S3 + folder + "collection.json"))
    licensors = [provider["name"] for provider in metadata["providers"] if "licensor" in provider["roles"]]
    assets = list_assets(folder, pool)
    print(label, len(assets), "overlapping tiles", flush=True)
    with TemporaryDirectory() as temp:
        scratch = Path(temp)
        inputs = list(pool.map(lambda asset: fetch(asset, scratch), assets))
        vrt = gdal.BuildVRT(str(scratch / "mosaic.vrt"), inputs)
        w, s = mercator.TransformPoint(*BOUNDS[:2])[:2]
        e, n = mercator.TransformPoint(*BOUNDS[2:])[:2]
        warped = gdal.Warp("", vrt, format="MEM", dstSRS="EPSG:3857", outputBounds=(w, s, e, n),
                           width=2300, height=2850, resampleAlg="bilinear", dstAlpha=True)
        pixels = warped.ReadAsArray()
        alpha = pixels[-1]
        if (alpha > 0).mean() < .25:
            raise RuntimeError(f"{label} has insufficient image coverage")
        # The 1979–80 and 1991 surveys are monochrome. WebP expects RGB(A).
        rgb = pixels[:3] if pixels.shape[0] >= 4 else np.repeat(pixels[:1], 3, axis=0)
        rgba = gdal.GetDriverByName("MEM").Create("", warped.RasterXSize, warped.RasterYSize, 4, gdal.GDT_Byte)
        for band, array in enumerate([*rgb, alpha], 1):
            rgba.GetRasterBand(band).WriteArray(array)
        path = prepare.OUT / f"aerial-{slug}.webp"
        result = gdal.Translate(str(path), rgba, format="WEBP", creationOptions=["QUALITY=84"])
        result = None
        warped = None
        vrt = None
    print(label, round((alpha > 0).mean() * 100, 1), "% coverage", path.stat().st_size, flush=True)
    return {"label": label, "url": f"./data/{path.name}", "survey": survey_id,
            "credit": ", ".join(licensors)}


if __name__ == "__main__":
    with ThreadPoolExecutor(max_workers=13) as downloads, ThreadPoolExecutor(max_workers=3) as mosaics:
        imagery = list(mosaics.map(lambda survey: render(survey, downloads), SURVEYS))
    prepare.save("historical.json", {"bounds": BOUNDS, "surveys": imagery})
