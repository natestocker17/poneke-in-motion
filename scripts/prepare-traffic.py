"""Build traffic survey markers from the WTAU WCC workbook."""
from collections import defaultdict
import json
from pathlib import Path
import sys

from openpyxl import load_workbook

SOURCE = "https://wellingtontransportanalytics.co.nz/traffic-count-dashboard/"
DATA = Path(__file__).resolve().parents[1] / "dist" / "data"


def intervals(workbook):
    counts = defaultdict(lambda: defaultdict(lambda: defaultdict(dict)))
    for survey_id, _, direction, when, start, end, total in workbook["Counts"].iter_rows(min_row=2, values_only=True):
        if not when or start is None or end is None or total is None:
            continue
        minute = start.hour * 60 + start.minute
        duration = (end.hour * 60 + end.minute - minute) % 1440
        if duration > 0 and minute + duration <= 1440:
            counts[survey_id][when.date()][direction][minute] = (duration, total)
    return counts


def complete_days(survey_counts, start, end):
    days = []
    if not survey_counts:
        return days
    directions = {d for day in survey_counts.values() for d in day}
    for when, by_direction in sorted(survey_counts.items()):
        if when < start or when > end or set(by_direction) != directions:
            continue
        total = 0
        complete = True
        for samples in by_direction.values():
            minute = 0
            for time, (duration, count) in sorted(samples.items()):
                if time != minute:
                    complete = False
                    break
                minute += duration
                total += count
            if minute != 1440:
                complete = False
        if complete:
            days.append((when, total))
    return days


def average(values):
    return round(sum(values) / len(values)) if values else None


if __name__ == "__main__":
    book = load_workbook(sys.argv[1], read_only=True, data_only=True)
    counts = intervals(book)
    newest = {}
    for site, survey_id, name, start, end, authority, lat, lon, _ in book["Surveys"].iter_rows(min_row=2, values_only=True):
        if authority != "WCC" or lat is None or lon is None or start is None or end is None:
            continue
        days = complete_days(counts.get(survey_id, {}), start.date(), end.date())
        if not days or (site in newest and newest[site]["properties"]["end"] >= days[-1][0].isoformat()):
            continue
        totals = [total for _, total in days]
        weekday = [total for date, total in days if date.weekday() < 5]
        weekend = [total for date, total in days if date.weekday() >= 5]
        newest[site] = {"type": "Feature", "geometry": {"type": "Point", "coordinates": [round(lon, 6), round(lat, 6)]},
                        "properties": {"name": name.strip(), "site": site, "daily": average(totals),
                                       "weekday": average(weekday), "weekend": average(weekend), "days": len(days),
                                       "start": days[0][0].isoformat(), "end": days[-1][0].isoformat()}}
    book.close()
    if len(newest) < 50:
        raise RuntimeError(f"Only {len(newest)} count sites have complete days")
    data = {"type": "FeatureCollection", "features": list(newest.values()), "source": SOURCE}
    (DATA / "traffic.geojson").write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    print(f"{len(newest)} WCC traffic survey sites from the 2026 workbook")
