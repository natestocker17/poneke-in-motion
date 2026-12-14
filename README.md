# Pōneke in Motion

The static app lives in dist. No client build or runtime credentials are required.
Use Node 22 or newer and run `node scripts/check-map.mjs` to verify the packaged
data, polygon inspection, projection, picking and timetable interpolation.

## Refreshing the data

The scripts write to dist/data. Run them from a clean checkout and inspect
source dates, field names, licence terms and coverage before publishing changes.

- For a timetable update, run the transit preparation in prepare-data.py, then
  scripts/pack-data.py with the new transit.json. It writes transit.bin.
- For a roof refresh, prepare-elevation.py writes central-buildings.geojson.
  Run pack-data.py to rebuild the tiles and buildings.json. The two large
  intermediate JSON files can be removed after validating the compressed data.
- Run prepare-texture-terrain.py for the local 2025 DEM. For a change to the
  roof IDs or WCC models run prepare-textured-buildings.py, then prepare-oblique.py.
  These require Python, NumPy, Shapely 2, Pillow and ModernGL with EGL.
  The terrain and footprint scripts also need GDAL.
- The 2022 Wellington Central and Te Aro scenes are © Wellington City Council
  and AAM Ltd, CC BY 4.0. The web tiles use quantised Mercator vertices, UVs
  mapped to the supplied photographic atlases, and a small roof overlap index.
  The 2D alternative and model thumbnail are renders made from those scenes.
  Attribution and links are in the map and Data & sources.
- Files ending in .bin contain gzip data. Serve them as binary without setting
  an additional Content-Encoding header for the stored bytes. The client uses
  DecompressionStream. Model payloads start with a little-endian vertex count,
  then five normalised uint16 fields per vertex (XYZUV), then a JPEG atlas.

## Verification

In a WebGL2 browser, open the city model shortcut, rotate and tilt between
Wellington Central and Te Aro, select a roof, and compare with Height colouring.
Confirm an unavailable model tile leaves the simpler geometry visible. Check
History and Plan view hide the model and the shortcut restores it. Repeat
without WebGL2 to verify the labelled fixed-angle image, ground-level inspection
and timetable controls. The model survey and LiDAR estimates have different
dates. The plan snapshots are indicative and coverage is partial.

## Heritage and development potential

[Open the public map](https://natestocker17.github.io/poneke-in-motion/). Choose
**City → Building colour → Heritage** or enable schedule points and heritage
areas under Planning. Try searching for St James Theatre or SCHED1 67.1.

Run `python scripts/prepare-heritage.py` with Shapely 2 after updating the LINZ
roof files. The 14 December 2026 snapshot uses the WCC 2024 District Plan
MapServer layers 67, 68, 73 and 74. A schedule point must fall inside exactly
one roof. A mapped extent or area has to cover over half the roof. SCHED1
takes precedence. Unresolved area matches stay separate from explicit
non-heritage records. Unmatched buildings may still have legal protection.
Confirm against [the ePlan](https://eplan.wellington.govt.nz/).
The 2000 plan inventory is linked by reference and proximity for historical
context. Direct Wellington City Heritage links are curated in
`scripts/heritage-reports.json`. Verify links and dates when refreshing.

### Load a CityEngine scenario without publishing the files

1. In ArcGIS Pro select a few sites from one multipatch scenario. Keep Z values
   in metres. Use **Export Features** with a folder output such as
   `capacity.shp`, NZTM2000 (EPSG 2193) and Z enabled. Alternatively see
   [the ArcPy helper](scripts/export-cityengine.py). Only export fields you need.
2. Use short DBF names such as SITE_ID, SCENARIO, NET_UNITS and GFA_M2. Keep
   numeric fields numeric. Check for null substitutions and duplicated totals
   if one development is split across several multipatches.
3. Under **Planning → Development potential**, select SHP, DBF, PRJ, SHX and
   CPG together. The reader expects MultiPatch type 31 and assumes NZTM if
   PRJ is absent. The limit is 40 MiB and 1.2 million triangles per import.
4. For absolute survey heights keep sea-level mode, turn terrain on and select
   High. For Z coordinates relative to ground choose height above ground.
   This adds one terrain sample at the first vertex of each feature. It does
   not convert vertical datums. Check slopes and known sites before analysis.
5. Toggle Show capacity to compare with existing buildings. Select at ground
   level for attributes. Outlines and picking use approximate convex hulls,
   including in courtyards. The sum counts each numeric record once. Remove
   clears the import. Reloading also discards it.

Models are processed locally in a worker. Basemaps and terrain still make
requests for the area being viewed. Imported files are not committed, saved
or shared with other viewers. Only geometry and DBF data are supported.

Test with `python scripts/check-capacity.py` (pyshp, pyproj, Node). Pass an
existing folder to keep the synthetic two-building test fixture. The bundled
projection and triangulation module uses proj4 2.23.0 and earcut 3.2.4, bundled
with esbuild 0.28.2 as ES modules. Licences are in dist/vendor/geo-licenses.txt.
