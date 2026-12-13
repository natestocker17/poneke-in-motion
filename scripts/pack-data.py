"""Run after preparing the snapshots. Compress the timetable and group whole
roof polygons by neighbourhood, recording actual extents to avoid edge gaps.
"""
from collections import defaultdict
import gzip
import json
from pathlib import Path

data = Path(__file__).resolve().parents[1] / 'dist/data'
folder = data / 'buildings'
folder.mkdir(exist_ok=True)


def write(path, value):
    path.write_bytes(gzip.compress(json.dumps(value, separators=(',', ':')).encode(), mtime=0))


def points(coords):
    if isinstance(coords[0], (int, float)):
        yield coords
    else:
        for part in coords:
            yield from points(part)


roads = data / 'transit.json'
if roads.exists():
    write(data / 'transit.bin', json.loads(roads.read_text()))

source = data / 'central-buildings.geojson'
if source.exists():
    groups = defaultdict(list)
    for feature in json.loads(source.read_text())['features']:
        lon, lat = next(points(feature['geometry']['coordinates']))
        groups[(int((lon-174.7)*80), int((lat+41.4)*100))].append(feature)
    manifest = []
    for (i,j), features in sorted(groups.items()):
        key = f'{i}_{j}'
        x,y = zip(*(point for f in features for point in points(f['geometry']['coordinates'])))
        manifest.append([key, min(x), min(y), max(x), max(y)])
        write(folder / (key+'.bin'), features)
    (data / 'buildings.json').write_text(json.dumps(manifest, separators=(',',':')))
    print(len(groups), 'neighbourhood files')
