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

### Citywide CityEngine capacity

Use one scenario at a time. The viewer reads your local NZTM2000 multipatch
shapefiles. If you already have those, skip the ArcGIS export.

#### From a geodatabase

Download [export-cityengine.py](scripts/export-cityengine.py) and run this
example in an ArcGIS Pro notebook. Replace the paths and the source field names
on the left with yours. Use a new output folder outside the geodatabase.

```python
import runpy

city = runpy.run_path(r"C:\GIS\export-cityengine.py")["export_citywide"]
city(
    r"C:\GIS\HBA.gdb\Capacity",
    r"C:\GIS\Feasible",
    {"Site_ID": "SITE_ID", "NetUnits": "NET_UNITS", "FloorArea": "GFA_M2"},
    # where="Scenario = 'Feasible'",  # if multiple scenarios share the layer
    batch_size=2000,
)
```

Use a feature class path to include the entire layer. A map layer can have an
active selection or definition query. The helper walks disjoint object ID
ranges and checks the output record count for each batch. Keep the source
unchanged while exporting. If a batch approaches the
[2 GB shapefile component limit](https://pro.arcgis.com/en/pro-app/latest/tool-reference/appendices/geoprocessing-considerations-for-shapefile-output.htm),
use fewer records per batch. Only load the completed folder. A failed run
leaves its partial files in a separate folder ending in `_incomplete`.

Alternatively, use **Export Features** with a folder output such as
`capacity.shp`, NZTM2000 (EPSG 2193) and Z enabled in metres. Include a
site ID and the measures to analyse. Keep DBF names to ten characters, use
numeric fields for measures, and check how null values were exported.

#### Explore a scenario

1. In **Planning → Development potential** use the file picker to select
   **all** batches for one scenario at once (Ctrl+A in its folder).
   Include the matching SHP, DBF, PRJ, SHX and CPG files. Each batch needs a
   unique base name. A missing PRJ implies NZTM2000. Without a DBF only
   geometry and counts are available.
2. Under **Map and total**, choose a field such as NET_UNITS. The citywide
   overview assigns each multipatch once to the 250 m NZTM cell containing
   its bounding box centre. The shading shows the cell sum or record count.
   The full-scenario total stays fixed as you move. Repeated site attributes
   are added for every record. Reconcile the count and sum with ArcGIS
   before interpreting them as dwellings or floor area.
3. Select a cell for its total and a closer view. At zoom 15 or above the
   viewer reads the original model faces for the current map bounds. Dense
   views stay on the grid until you zoom closer. Select at ground level for
   the original file, row, Z range and attributes. 2D outlines and picking
   use approximate convex hulls. Textures are omitted.
4. For absolute elevations use sea-level mode with terrain enabled and High
   quality. For relative heights choose height above ground. This adds one
   terrain sample at the first vertex of each feature. No vertical datum
   conversion is applied. Check slopes and known sites before analysis.
5. Use **View full scenario** to return, **Show capacity** to compare with
   existing buildings, or **Remove** to release the files and index.

The worker scans SHP headers in 4 MiB windows and streams DBF rows. Initial
indexing time depends on total file size. The index grows with record count.
Per view, detailed rendering is limited to 2,000 records, 450,000 input points
and 32 MiB of shape records. A single feature larger than this needs splitting.
Null shapes and deleted records are excluded. A record with no renderable
faces can still contribute to the indexed total. Verify model geometry in Pro.

Files remain local and are discarded on reload. Basemaps and terrain still
make requests for the area being viewed. Other visitors cannot see your import.

Run `python scripts/check-citywide.py` (pyshp, pyproj, Node) for a synthetic
102,400-record test across two files, including the small fixture in
`scripts/check-capacity.py`. Pass an empty folder to retain test files.
The projection and triangulation module uses proj4 2.23.0 and earcut 3.2.4,
bundled with esbuild 0.28.2. Licences are in dist/vendor/geo-licenses.txt.
