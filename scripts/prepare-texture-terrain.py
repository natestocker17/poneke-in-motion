"""Encode the 2025 Wellington ground model near the WCC textured scenes."""
from concurrent.futures import ThreadPoolExecutor
import importlib.util
import json
import math
from pathlib import Path
from tempfile import TemporaryDirectory

from osgeo import gdal
import numpy as np

spec = importlib.util.spec_from_file_location("elevation", Path(__file__).with_name("prepare-elevation.py"))
elevation = importlib.util.module_from_spec(spec)
spec.loader.exec_module(elevation)
DATA = elevation.prepare.OUT
HALF_WORLD = math.pi * 6378137
PILOT = (174.752, -41.311, 174.804, -41.267)


def tile_position(lon, lat, zoom):
    size = 2 ** zoom
    return int((lon + 180) / 360 * size), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * size)


def tiles():
    for zoom in (13, 14, 15):
        x1, y1 = tile_position(PILOT[0], PILOT[3], zoom)
        x2, y2 = tile_position(PILOT[2], PILOT[1], zoom)
        for x in range(x1, x2 + 1):
            for y in range(y1, y2 + 1):
                yield zoom, x, y


def encode_tile(ground, zoom, x, y):
    span = HALF_WORLD * 2 / 2**zoom
    west = x * span - HALF_WORLD
    south = HALF_WORLD - (y + 1) * span
    warped = gdal.Warp("", ground, format="MEM", dstSRS="EPSG:3857",
                       outputBounds=(west, south, west + span, south + span),
                       width=256, height=256, resampleAlg="bilinear", dstNodata=-9999)
    pixels = warped.GetRasterBand(1).ReadAsArray()
    keep = np.isfinite(pixels) & (pixels > -9999)
    if not keep.any():
        return None
    # Unmeasured cells in this small coastal subset are open water.
    colours = np.rint((np.where(keep, np.maximum(0, pixels), 0) + 32768) * 256).astype(np.int32)
    rgb = gdal.GetDriverByName("MEM").Create("", 256, 256, 3, gdal.GDT_Byte)
    for index, shift in enumerate((16, 8, 0), 1):
        rgb.GetRasterBand(index).WriteArray((colours >> shift) & 255)
    key = f"{zoom}/{x}/{y}"
    output = DATA / "high-elevation" / (key + ".png")
    output.parent.mkdir(parents=True, exist_ok=True)
    gdal.Translate(str(output), rgb, format="PNG", creationOptions=["ZLEVEL=7"]).FlushCache()
    return key


if __name__ == "__main__":
    with TemporaryDirectory() as temporary, ThreadPoolExecutor(max_workers=10) as pool:
        keys = [item for items in pool.map(elevation.stac_keys, elevation.ZONES) for item in items]
        items = pool.map(lambda key: json.loads(elevation.prepare.download(elevation.S3 + key)), keys)
        selected = [key.replace(".json", ".tiff") for key, item in zip(keys, items) if elevation.overlap(item)]
        scratch = Path(temporary)
        ground = gdal.BuildVRT(str(scratch / "ground.vrt"), list(pool.map(lambda key: elevation.fetch_raster(key, scratch), selected)))
        output = [key for zoom, x, y in tiles() if (key := encode_tile(ground, zoom, x, y))]
        elevation.prepare.save("high-elevation.json", output)
        ground = None
        print(f"{len(output)} LINZ 2025 ground tiles encoded", flush=True)
