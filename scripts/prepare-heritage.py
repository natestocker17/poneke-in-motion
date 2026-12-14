"""Join WCC ePlan schedule geometry to current LINZ roofs. Requires Shapely 2."""
import gzip, json, sys
from pathlib import Path
from urllib.request import urlopen
from collections import defaultdict, Counter
from shapely import STRtree, make_valid
from shapely.geometry import shape, mapping

data = Path(__file__).resolve().parents[1] / 'dist/data'
reports = json.loads(Path(__file__).with_name('heritage-reports.json').read_text())
base = 'https://gis.wcc.govt.nz/arcgis/rest/services/'
current = base+'2024DistrictPlan/2024DistrictPlan/MapServer/'
legacy = base+'DistrictPlan/DistrictPlan/MapServer/28'

def query(number):
    url = legacy if number == 'legacy' else current+str(number)
    if len(sys.argv)>1:
        raw=(Path(sys.argv[1])/('legacy' if number=='legacy' else 'q'+str(number))).read_bytes()
    else:
        raw=urlopen(url+'/query?where=1%3D1&outFields=*&outSR=4326&f=geojson',timeout=60).read()
    fc=json.loads(raw)
    assert not fc.get('exceededTransferLimit') and fc['features']
    return [(f['properties'],make_valid(shape(f['geometry']))) for f in fc['features']]

def save(name,obj):
    (data/name).write_text(json.dumps(obj,separators=(',',':'),ensure_ascii=False))

roofs, ids = [], []
for key,*_ in json.loads((data/'buildings.json').read_text()):
    for f in json.loads(gzip.decompress((data/'buildings'/(key+'.bin')).read_bytes())):
        ids.append(f['properties']['building_id'])
        roofs.append(make_valid(shape(f['geometry'])))
tree=STRtree(roofs)
old=defaultdict(list)
for p,g in query('legacy'):
    old[p['SYM_REF'].replace('/','.')].append((p,g))

areas={}
outlines=[]
hits=defaultdict(lambda:dict(records=[],areas=[]))
for p,g in query(73):
    ref=p['DPRef']
    areas[ref]=p['Name']
    outlines.append(dict(type='Feature',properties=dict(Name=p['Name'],DPRef=ref,Status=p['Status']),geometry=mapping(g.simplify(.000002))))
    for i in tree.query(g,predicate='intersects'):
        if g.intersection(roofs[i]).area>roofs[i].area*.5:
            hits[ids[i]]['areas'].append(ref)
save('heritage-areas.geojson',dict(type='FeatureCollection',features=outlines))
records=[]
listed={}
def link(i,r):
    a=hits[ids[i]]['records']
    if r not in a:a.append(r)
for layer in [67,74]:
    for p,g in query(layer):
        ref=p['DPRef']
        kind={'Contributing Building':'contributing','Non-heritage Building':'excluded','Heritage Building':'listed'}[p['Type']]
        item=dict(kind=kind,ref=ref,name=p['Name'],status=p['Status'],xy=[round(g.x,7),round(g.y,7)])
        r=len(records)
        if layer==67:
            listed[ref]=r
            item.update(address=p['FullAddress'],scope=p['ProtectionRequired'],hnz=p['HNZPTRef'],report=reports.get(ref))
            # Match the legacy inventory by reference AND proximity. Never use it for current protection.
            match=sorted(old[ref],key=lambda pair:g.distance(pair[1]))
            if match and g.distance(match[0][1])<.00035:
                h=match[0][0]
                item.update(year=h['DATE_BUILT'] or None,inventory=h['URL'].replace('http://','https://'))
        elif ref in areas:
            item['name']=areas[ref]
        records.append({k:v for k,v in item.items() if v})
        candidates=tree.query(g,predicate='within')
        if len(candidates)==1:link(candidates[0],r)
for p,g in query(68):
    for i in tree.query(g,predicate='intersects'):
        if g.intersection(roofs[i]).area>roofs[i].area*.5 and p['DPRef'] in listed:
            link(i,listed[p['DPRef']])
for h in hits.values():
    kinds={records[i]['kind'] for i in h['records']}
    h['kind']='listed' if 'listed' in kinds else next(iter(kinds)) if len(kinds)==1 else 'uncertain'
    if h['kind']!='listed' and h['records'] and h['areas'] and not any(records[i]['ref'] in h['areas'] for i in h['records']):
        h['kind']='uncertain'
print(Counter(h['kind'] for h in hits.values()),len(records),len(areas),sum('year' in p for p in records),sum('report' in p for p in records))
save('heritage-index.json',dict(areas=areas,records=records,roofs=hits))
