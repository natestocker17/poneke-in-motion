"""Rebuild citywide zoning and southern heritage roofs. Requires Shapely 2."""
import json
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

from shapely.geometry import mapping, shape

DATA = Path(__file__).resolve().parents[1] / 'dist/data'
ZONES = 'https://services1.arcgis.com/CPYspmTk3abe6d7i/arcgis/rest/services/Zones_Minister_Decision/FeatureServer/2/query'
ROOFS = 'https://services.arcgis.com/xdsHIIxuCWByZiCB/arcgis/rest/services/LINZ_NZ_Building_Outlines/FeatureServer/0/query'


def query(url, **options):
    params = dict(where='1=1', outSR=4326, geometryPrecision=6, f='geojson')
    params.update(options)
    with urlopen(url+'?'+urlencode(params), timeout=90) as response:
        return json.load(response)


def save(name, features):
    obj = dict(type='FeatureCollection', features=features)
    (DATA / name).write_text(json.dumps(obj, separators=(',', ':'), ensure_ascii=False))
    print(name, len(features))


def zoning():
    count = query(ZONES, returnCountOnly='true', f='json')['count']
    rows = []
    for offset in range(0, count, 500):
        page = query(ZONES, outFields='OBJECTID,DPZone,DPZoneCode,Status,StatusNote',
                     orderByFields='OBJECTID ASC', resultOffset=offset, resultRecordCount=500)
        rows.extend(page['features'])
    if len(rows) != count or len({f['id'] for f in rows}) != count:
        raise ValueError('Incomplete zoning snapshot')
    features = []
    for f in rows:
        if not f['geometry']:
            continue
        g = shape(f['geometry']).simplify(.000006)
        if not g.is_valid:
            g = g.buffer(0)
        if g.is_empty:
            continue
        f['geometry'] = mapping(g)
        f.pop('id')
        f['properties'].pop('OBJECTID', None)
        features.append(f)
    save('zoning.geojson', features)


def coastal():
    # These two areas lie beyond the packaged LiDAR snapshot.
    features = []
    for f in json.loads((DATA / 'heritage-areas.geojson').read_text())['features']:
        ref = f['properties']['DPRef']
        if ref not in ('38', '39'):
            continue
        area = shape(f['geometry'])
        data = query(ROOFS, geometry=','.join(str(round(i, 7)) for i in area.bounds),
                     geometryType='esriGeometryEnvelope', spatialRel='esriSpatialRelIntersects',
                     inSR=4326, resultRecordCount=2000, outFields='building_id,name')
        for roof in data['features']:
            g = shape(roof['geometry'])
            if area.intersection(g).area > g.area * .5:
                p = dict(building_id=roof['properties']['building_id'], area=ref,
                         height=4.5, method='illustrative', heritageKind='uncertain')
                features.append(dict(type='Feature', geometry=roof['geometry'], properties=p))
    save('heritage-coastal.geojson', features)


if __name__ == '__main__':
    zoning()
    coastal()
