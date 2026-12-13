"""Build the public-data snapshot used by the Wellington viewer."""
import bisect
import csv
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
import io
import json
from pathlib import Path
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen
import zipfile

OUT = Path(__file__).resolve().parents[1] / "dist" / "data"
WCC = "https://gis.wcc.govt.nz/arcgis/rest/services"
FOOTPRINTS = WCC + "/PropertyAndBoundaries/BuildingFootprints/MapServer/0/query"
PLAN = WCC + "/2024DistrictPlan/2024DistrictPlan/MapServer"
GTFS = "https://static.opendata.metlink.org.nz/v1/gtfs/full.zip"
CITY = (174.727, -41.341, 174.844, -41.234)
CENTRAL = (174.756, -41.315, 174.803, -41.266)
ROUTES = {"1", "2", "3", "4", "7", "14", "18", "20", "21", "22", "23", "24", "25", "29", "AX", "CCL", "WHF", "HVL", "JVL", "KPL", "MEL", "WRL"}


def download(url, params=None):
    if params:
        url += "?" + urlencode(params)
    for attempt in range(3):
        try:
            with urlopen(Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=32) as connection:
                return connection.read()
        except OSError:
            if attempt == 2:
                raise
            time.sleep(1.5 * (attempt + 1))


def save(filename, content):
    (OUT / filename).write_text(json.dumps(content, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")


def query(url, bounds, fields, limit, offset=0, order_by=None):
    args = {
        "where": "1=1",
        "geometry": ",".join(map(str, bounds)),
        "geometryType": "esriGeometryEnvelope",
        "inSR": 4326,
        "outSR": 4326,
        "spatialRel": "esriSpatialRelIntersects",
        "outFields": fields,
        "geometryPrecision": 6,
        "resultRecordCount": limit,
        "resultOffset": offset,
        "f": "geojson",
    }
    if order_by:
        args["orderByFields"] = order_by
    data = json.loads(download(url, args))
    if "features" not in data:
        raise ValueError(str(data)[:500])
    return data


def buildings():
    all_features = {}
    for offset in range(0, 16000, 2000):
        page = query(FOOTPRINTS, CENTRAL, "objectid,approx_hei,base_elev", 2000, offset, "objectid ASC")
        for feature in page["features"]:
            prop = feature["properties"]
            height = prop.get("approx_hei")
            if feature.get("geometry") and height and height > 0:
                feature["properties"] = {"height": round(height, 2)}
                all_features[feature.get("id", prop.get("objectid"))] = feature
        if len(page["features"]) < 2000:
            break
    if len(all_features) < 1000:
        raise ValueError(f"Only {len(all_features)} buildings returned")
    save("central-buildings.geojson", {"type": "FeatureCollection", "features": list(all_features.values())})
    print("Buildings:", len(all_features), flush=True)


def layer(key, layer_id, keywords):
    metadata = json.loads(download(f"{PLAN}/{layer_id}", {"f": "json"}))
    names = [f["name"] for f in metadata.get("fields", []) if any(word in f["name"].lower() for word in keywords)]
    oid = next((f["name"] for f in metadata.get("fields", []) if f["type"] == "esriFieldTypeOID"), None)
    features = []
    for offset in range(0, 6000, 1000):
        page = query(f"{PLAN}/{layer_id}/query", CITY, ",".join(names[:14]) or oid or "*", 1000, offset, (oid + " ASC") if oid else None)
        features.extend(f for f in page["features"] if f.get("geometry"))
        if len(page["features"]) < 1000:
            break
    if features:
        save(key + ".geojson", {"type": "FeatureCollection", "features": features})
    print(key, len(features), names, flush=True)


def hms(value):
    h, m, s = map(int, value.split(":"))
    return h * 3600 + m * 60 + s


def parse_day(value):
    return date(int(value[:4]), int(value[4:6]), int(value[6:8]))


def transit():
    raw = zipfile.ZipFile(io.BytesIO(download(GTFS)))

    def rows(filename):
        with raw.open(filename + ".txt") as stream:
            yield from csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8-sig"))

    routes = {}
    for r in rows("routes"):
        mode = {"0": "cable", "2": "train", "3": "bus", "4": "ferry", "5": "cable", "100": "train", "700": "bus", "900": "cable", "1000": "ferry"}.get(r["route_type"], "bus")
        code = r["route_short_name"]
        if code in ROUTES or mode in {"ferry", "cable"}:
            routes[r["route_id"]] = [code, mode, r["route_long_name"]]
    trips = {r["trip_id"]: r for r in rows("trips") if r["route_id"] in routes and r["shape_id"]}
    wanted = {r["shape_id"] for r in trips.values()}
    paths = defaultdict(list)
    for r in rows("shapes"):
        if r["shape_id"] in wanted:
            paths[r["shape_id"]].append((int(r["shape_pt_sequence"]), float(r["shape_pt_lon"]), float(r["shape_pt_lat"]), float(r.get("shape_dist_traveled") or 0)))
    paths = {k: sorted(v) for k, v in paths.items() if len(v) >= 2}
    timepoints = defaultdict(list)
    referenced_stops = set()
    for r in rows("stop_times"):
        if r["trip_id"] in trips and r["arrival_time"] and r["departure_time"]:
            distance = r.get("shape_dist_traveled")
            timepoints[r["trip_id"]].append((int(r["stop_sequence"]), hms(r["arrival_time"]), hms(r["departure_time"]), float(distance) if distance else None, r["stop_id"]))
            referenced_stops.add(r["stop_id"])
    stops = {}
    for r in rows("stops"):
        if r["stop_id"] in referenced_stops and r["stop_lon"] and r["stop_lat"]:
            stops[r["stop_id"]] = (float(r["stop_lon"]), float(r["stop_lat"]), r["stop_name"])
    info = next(rows("feed_info"), {})
    calendar = defaultdict(set)
    days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
    for r in rows("calendar"):
        start, end = parse_day(r["start_date"]), parse_day(r["end_date"])
        for offset in range((end - start).days + 1):
            day = start + timedelta(days=offset)
            if r[days[day.weekday()]] == "1":
                calendar[day.isoformat()].add(r["service_id"])
    for r in rows("calendar_dates"):
        entry = calendar[parse_day(r["date"]).isoformat()]
        if r["exception_type"] == "1":
            entry.add(r["service_id"])
        else:
            entry.discard(r["service_id"])

    max_index_ids = {}
    geometry = []
    records = []
    for tid, trip in trips.items():
        shape_id = trip["shape_id"]
        stamps = sorted(timepoints.get(tid, []))
        if shape_id not in paths or len(stamps) < 2:
            continue
        path = paths[shape_id]
        axis = [row[3] for row in path]
        rows_for_trip = []
        cursor = 0
        for _, arrival, departure, distance, stop_id in stamps:
            if distance is not None and axis[-1] > 0:
                right = max(1, min(len(axis) - 1, bisect.bisect_right(axis, distance)))
                left = right - 1
                gap = axis[right] - axis[left]
                index = left + (min(1, max(0, (distance - axis[left]) / gap)) if gap > 0 else 0)
            elif stop_id in stops:
                x, y, _ = stops[stop_id]
                index = min(range(cursor, len(path)), key=lambda ix: ((path[ix][1] - x) * .75) ** 2 + (path[ix][2] - y) ** 2)
                cursor = index
            else:
                continue
            rows_for_trip.append([arrival, departure, round(max(index, rows_for_trip[-1][2] if rows_for_trip else 0), 2)])
        if len(rows_for_trip) < 2:
            continue
        if shape_id not in max_index_ids:
            max_index_ids[shape_id] = len(geometry)
            geometry.append([[round(p[1], 6), round(p[2], 6)] for p in path])
        records.append([trip["route_id"], trip["service_id"], max_index_ids[shape_id], trip.get("trip_headsign", ""), rows_for_trip])
    save("transit.json", {"routes": routes, "shapes": geometry, "trips": records, "days": {k: sorted(v) for k, v in sorted(calendar.items()) if v}, "publisher": info.get("feed_publisher_name", "Metlink")})
    print("Transit:", len(routes), "routes,", len(records), "trips,", len(geometry), "shapes", flush=True)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    tasks = [
        ("buildings", buildings, ()),
        ("zoning", layer, ("zoning", 122, ("zone", "status", "district"))),
        ("height", layer, ("height", 124, ("height", "id", "status"))),
        ("heritage", layer, ("heritage", 68, ("name", "herit", "schedule", "status"))),
        ("tsunami", layer, ("tsunami", 53, ("hazard", "name", "status"))),
        ("flood", layer, ("flood", 61, ("hazard", "name", "status"))),
        ("transit", transit, ()),
    ]
    with ThreadPoolExecutor(max_workers=6) as pool:
        pending = [(name, pool.submit(fn, *args)) for name, fn, args in tasks]
        for name, task in pending:
            try:
                task.result()
            except Exception as error:
                print(name, "failed:", repr(error), flush=True)
