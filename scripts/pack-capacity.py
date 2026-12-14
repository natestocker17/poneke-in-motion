"""Build the public geometry for the CapacityModelsAll CityEngine export.

Requires pyproj. The private input folder contains CapacityModelsAll.shp,
.dbf and .prj. Only compressed building faces and spatial counts leave it.
The sidecar database is never copied. Stop if this scenario's schema changes.
"""
import argparse
import collections
import gzip
import json
from pathlib import Path
import struct

from pyproj import Transformer

project = Transformer.from_crs(2193, 4326, always_xy=True).transform


def envelope(box):
    w, s, e, n = box
    x, y = zip(*(project(i, j) for i in (w, e) for j in (s, n)))
    return [min(x), min(y), max(x), max(y)]


def union(boxes):
    w, s, e, n = zip(*boxes)
    return min(w), min(s), max(e), max(n)


def records(path):
    if 'New_Zealand_Transverse_Mercator' not in path.with_suffix('.prj').read_text():
        raise ValueError('Expected the NZTM2000 CityEngine export.')
    with path.with_suffix('.shp').open('rb') as shp, path.with_suffix('.dbf').open('rb') as dbf:
        header = shp.read(100)
        if struct.unpack_from('<i', header, 32)[0] != 31:
            raise ValueError('Expected multipatches.')
        count, start, width = struct.unpack_from('<IHH', dbf.read(32), 4)
        fields = {}
        offset = 1
        while dbf.tell() < start - 1:
            f = dbf.read(32)
            fields[f[:11].split(b'\0')[0].decode()] = slice(offset, offset+f[16])
            offset += f[16]
        dbf.seek(start)
        seen = set()
        for i in range(count):
            row = dbf.read(width)
            key = row[fields['HBA_ID']].strip()
            if (len(row) != width or row[0] == 42 or not key or key in seen or
                    row[fields['DevType']].strip() != b'Comp Redev'):
                raise ValueError(f'Check scenario and unique sites at row {i+1}')
            seen.add(key)
            size = 2*struct.unpack('>ii', shp.read(8))[1]
            record = shp.read(size)
            t, _, _, _, _, m, n = struct.unpack_from('<i4dii', record)
            if t != 31 or len(record) != size:
                raise ValueError(f'Invalid multipatch at row {i+1}')
            idx = list(struct.unpack_from(f'<{m}i', record, 44))+[n]
            xy = struct.unpack_from(f'<{2*n}d', record, 44+8*m)
            z = struct.unpack_from(f'<{n}d', record, 44+8*m+16*n+16)
            # This export contains six closed quads per floor volume, plus
            # separate terrain polygons. The terrain has no shared walls.
            faces = []
            for a, b in zip(idx, idx[1:]):
                if b-a == 5:
                    face = [(xy[j*2], xy[j*2+1], z[j]) for j in range(a, b)]
                    if face[0] != face[-1]:
                        raise ValueError(f'Open quad at row {i+1}')
                    faces.append(face[:4])
            if len(faces) % 6:
                counts = collections.Counter(p[:2] for f in faces for p in f)
                faces = [f for f in faces if any(counts[p[:2]] > 1 for p in f)]
            if len(faces) % 6 or bool(faces) != (float(row[fields['DTotalFl_1']]) > 0):
                raise ValueError(f'Check building faces at row {i+1}')
            for k in range(0, len(faces), 6):
                if len({p[:2] for f in faces[k:k+6] for p in f}) != 4:
                    raise ValueError(f'Check floor geometry at row {i+1}')
                vertices = faces[k]+faces[k+1]
                expected = {(1,0,5,4), (0,3,6,5), (3,2,7,6), (2,1,4,7)}
                walls = {tuple(vertices.index(p) for p in f) for f in faces[k+2:k+6]}
                if len(set(vertices)) != 8 or walls != expected:
                    raise ValueError(f'Unexpected walls at row {i+1}')
            yield faces
        if shp.read(1):
            raise ValueError('Extra geometry after last DBF record.')


def pack(source, out):
    groups = collections.defaultdict(list)
    cells = collections.defaultdict(list)
    omitted = 0
    for faces in records(source):
        if not faces:
            omitted += 1
            continue
        # Store the eight original corners of each volume. Wall topology
        # is constant and verified above. Retain any stepped or sloping roofs.
        points = [p for j, face in enumerate(faces) if j%6 < 2 for p in face]
        xs, ys, _ = zip(*points)
        box = min(xs), min(ys), max(xs), max(ys)
        x = int((box[0]+box[2])/500)*250
        y = int((box[1]+box[3])/500)*250
        cells[x, y].append(box)
        # Centimetre NZTM XYZ. Each site has its own envelope so the browser
        # can skip out-of-view sites without triangulating their faces.
        data = struct.pack('<I4i', len(faces)//6, *(round(v*100) for v in box))
        data += struct.pack(f'<{3*len(points)}i', *(round(v*100) for p in points for v in p))
        groups[x//1500, y//1500].append((box, data))

    out.mkdir(parents=True, exist_ok=False)
    overview = []
    for (x, y), boxes in sorted(cells.items()):
        ring = [project(x+i, y+j) for i, j in [(0,0),(250,0),(250,250),(0,250),(0,0)]]
        w, s, e, n = union(boxes)
        overview.append(dict(ring=ring, center=project((w+e)/2, (s+n)/2), count=len(boxes)))
    tiles = []
    count = 0
    for _, sites in sorted(groups.items()):
        for start in range(0, len(sites), 1200):
            items = sites[start:start+1200]
            data = b''.join(item[1] for item in items)
            file = str(len(tiles))+'.bin'
            (out/file).write_bytes(gzip.compress(data, compresslevel=6, mtime=0))
            tiles.append(dict(file=file, first=count+1, count=len(items), bytes=len(data),
                              box=union(b for b, _ in items)))
            count += len(items)
    info = dict(version=1, count=count, omitted=omitted, cells=overview, tiles=tiles,
                bounds=envelope(union(t['box'] for t in tiles)))
    (out/'overview.json').write_text(json.dumps(info, separators=(',', ':')))
    print(count, 'modelled sites,', omitted, 'terrain only,', len(overview), 'cells,', len(tiles), 'tiles')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('shapefile', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    pack(args.shapefile, args.output)
