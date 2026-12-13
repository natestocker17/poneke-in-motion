"""Prepare WCC/AAM 2022 scene tiles for the Wellington map (numpy, shapely 2, Pillow)."""
import gzip
import json
import math
import struct
import time
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen

import numpy as np
import shapely
from PIL import Image

DATA = Path(__file__).resolve().parents[1] / "dist" / "data"
OUT = DATA / "models"
ROOT = "https://tiles.arcgis.com/tiles/CPYspmTk3abe6d7i/arcgis/rest/services"
SCENES = {"central": "Wellington_Central", "te-aro": "Te_Aro"}
WORLD = math.tau * 6378137


def read(cache, district, resource):
    path = cache / (district + "-" + resource.split("?")[0].replace("/", "_"))
    if path.exists():
        return path.read_bytes()
    url = f"{ROOT}/{SCENES[district]}_3D_Buildings/SceneServer/layers/0/{resource}"
    for attempt in range(4):
        try:
            with urlopen(url, timeout=35) as response:
                data = response.read()
            if data.startswith(b"\x1f\x8b"):
                data = gzip.decompress(data)
            path.write_bytes(data)
            return data
        except OSError:
            if attempt == 3:
                raise
            time.sleep(attempt + 1)


def survey_nodes(cache, district, pool):
    def page(index):
        nodes = json.loads(read(cache, district, f"nodepages/{index}?f=json"))["nodes"]
        return {node["index"]: node for node in nodes}

    nodes = page(0)
    size = len(nodes)
    selected = [0]
    # WCC's seventh level has the same triangle and feature counts as the
    # finest mesh, with smaller photographic atlases for neighbourhood views.
    for _ in range(7):
        selected = [child for i in selected for child in nodes[i]["children"]]
        missing = {i // size for i in selected if i not in nodes}
        for records in pool.map(page, sorted(missing)):
            nodes.update(records)
    return [nodes[i] for i in selected]


def outlines():
    source = DATA / "central-buildings.geojson"
    if source.exists():
        features = json.loads(source.read_text())["features"]
    else:
        keys = json.loads((DATA / "buildings.json").read_text())
        features = (item for key, *_ in keys
                    for item in json.loads(gzip.decompress((DATA / "buildings" / (key+".bin")).read_bytes())))
    ids, roofs = [], []
    for item in features:
        lon, lat = item["geometry"]["coordinates"][0][0]
        if 174.764 < lon < 174.790 and -41.301 < lat < -41.276:
            ids.append(item["properties"]["building_id"])
            roofs.append(shapely.geometry.shape(item["geometry"]))

    def mercator(coords):
        return np.column_stack((coords[:, 0] * WORLD / 360,
                                np.arcsinh(np.tan(np.radians(coords[:, 1]))) * 6378137))

    roofs = shapely.make_valid(shapely.transform(roofs, mercator))
    return np.array(ids), roofs, shapely.STRtree(roofs)


def encode(cache, district, node, index):
    mesh = node["mesh"]
    assert mesh["geometry"]["definition"] == mesh["material"]["definition"] == 1
    geometry = read(cache, district, f"nodes/{mesh['geometry']['resource']}/geometries/0")
    jpeg = read(cache, district, f"nodes/{mesh['material']['resource']}/textures/0")
    width, height = Image.open(BytesIO(jpeg)).size
    n, features = struct.unpack_from("<II", geometry)
    assert n == mesh["geometry"]["vertexCount"] and n % 3 == 0
    assert len(geometry) == 8 + n * 44 + features * 16
    xyz = np.frombuffer(geometry, "<f4", 3*n, 8).reshape(-1, 3) + node["obb"]["center"]
    uv = np.frombuffer(geometry, "<f4", 2*n, 8+24*n).reshape(-1, 2)
    region = np.frombuffer(geometry, "<u2", 4*n, 8+36*n).reshape(-1, 4) / 65535.
    assert uv.min() >= -.001 and uv.max() <= 1.001
    atlas = region[:, :2] + uv * (region[:, 2:] - region[:, :2])

    # Match real triangle silhouettes, avoiding broad bounding boxes that also
    # hide neighbouring buildings, courtyards and unmapped structures.
    ids, roofs, grid = index
    triangles = shapely.polygons(xyz[:, :2].reshape((-1, 3, 2)))
    outline = shapely.union_all(triangles[shapely.area(triangles) > 0.005], grid_size=.04)
    candidates = grid.query(outline)
    area = shapely.area(shapely.intersection(roofs[candidates], outline))
    matches = ids[candidates[area > shapely.area(roofs[candidates]) * .30]]

    origin = xyz.min(axis=0)
    span = np.ptp(xyz, axis=0)
    local = (xyz - origin) / np.maximum(span, 1e-6)
    packed = np.rint(np.clip(np.column_stack((local, atlas)), 0, 1) * 65535).astype("<u2")
    key = f"{district}-{node['index']}"
    # A single fetch per tile. Each vertex has XYZ and UV as normalized ushort.
    raw = struct.pack("<I", n) + packed.tobytes() + jpeg
    (OUT / (key + ".bin")).write_bytes(gzip.compress(raw, compresslevel=5, mtime=0))
    west, south, _ = origin
    east, north, _ = origin + span
    to_lat = lambda y: math.degrees(math.atan(math.sinh(y / 6378137)))
    return {"key": key, "district": district, "count": features, "origin": origin.tolist(),
            "span": span.tolist(), "pixels": width * height,
            "bounds": [west*360/WORLD, to_lat(south), east*360/WORLD, to_lat(north)],
            "roofs": sorted(matches.tolist())}


def prepare(cache):
    OUT.mkdir(exist_ok=True)
    index = outlines()
    result = []
    with ThreadPoolExecutor(8) as pool:
        for district in SCENES:
            nodes = survey_nodes(cache, district, pool)
            tiles = list(pool.map(lambda node: encode(cache, district, node, index), nodes))
            print(district, len(tiles), "tiles,", sum(t["count"] for t in tiles), "features,",
                  len({r for tile in tiles for r in tile["roofs"]}), "overlapping roofs", flush=True)
            result.extend(tiles)
    (DATA / "textured-buildings.json").write_text(json.dumps(result, separators=(",", ":")))


if __name__ == "__main__":
    with TemporaryDirectory() as directory:
        prepare(Path(directory))
