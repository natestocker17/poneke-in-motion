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

In a WebGL2 browser, select High graphics quality and City model colouring,
rotate and tilt between Wellington Central and Te Aro, select a roof, and
compare with Height colouring. Confirm an unavailable model tile leaves the
simpler geometry visible. Check that Plan view hides the model. Repeat
without WebGL2 to verify the labelled fixed-angle image, ground-level inspection
and timetable controls. The model survey and LiDAR estimates have different
dates. The plan snapshots are indicative and coverage is partial.

## Heritage and development potential

[Open the public map](https://natestocker17.github.io/poneke-in-motion/). Choose
**City → Building colour → Heritage** or enable schedule points and heritage
areas under Planning. Try searching for St James Theatre or SCHED1 67.1.
The area dropdown in City and Planning filters existing buildings and schedule
points. It includes roofs matched by area overlap or by a SCHED3 point.
Check that Cuba Street shows 138 matched roofs, Red Rocks six and Dixon
Street Steps only its boundary. All buildings clears the filter. The 2022
textured tiles are hidden while filtering because a tile spans many buildings.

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

### Built-in citywide development potential

Open **Planning → Development capacity models** at any position. The layer
keeps the current camera and the existing buildings setting. **Citywide view**
opens a 250 m grid. Select a cell to inspect its buildings or use **Explore
a block** to visit Island Bay. **Zones** applies the District Plan palette to
each model using the centre of its bounds. Unmatched models remain blue.
The overview grid always represents site counts.

Run `python scripts/prepare-map-filters.py` with Shapely 2 after refreshing
planning and heritage data to restore citywide coverage from WCC's Zones
Minister Decision layer and supplementary LINZ roofs at Red Rocks and
Mestanes Bay. The latter have illustrative 4.5 m heights.

The supplied CapacityModelsAll export contains 56,771 unique HBA site IDs
with DevType `Comp Redev`. 54,883 have modelled building geometry. The other
1,888 contain ground surfaces only. Each site is assigned once to the grid
cell containing the centre of its model bounds. These counts cannot be used
as dwelling yields. One record can include multiple buildings or homes.
No feasibility, consent or construction status is inferred.

Aerial imagery is the default basemap. The overview downloads on first use.
At zoom 14 and above a worker streams intersecting tiles and decodes matching
sites. Model opacity defaults to 55% and is adjustable in Planning. The 3D
renderer draws instanced floor volumes and blends only the nearest surface,
so internal floors do not obscure the aerial. The 2D outlines are convex hulls,
also used for selection at ground level. Model base elevations differ from
the displayed elevation data, especially in the hills. Each site is shifted
vertically to the map terrain at the centre of its bounds, retaining relative
heights within the site. This approximation can clip on slopes.

#### Preparing a replacement release

Keep the source SHP, PRJ and DBF outside the repository. With Python and
pyproj, run the following against the supplied export format, using a new
version directory for each release.

```sh
python scripts/pack-capacity.py /private/CapacityModelsAll.shp dist/data/capacity/redevelopment-2
```

The converter checks the scenario, projection, site IDs and six-face floor
geometry, cross-checking ground-only rows against DTotalFl_1. It rejects
unexpected geometry. Adapt those checks before using a different model.
Only geometry and counts are included. No DBF columns, addresses, valuations,
parcel identifiers or source archives are needed in the public site.

Update `dist/data/capacity/scenarios.json` with the display name and relative
path to the new overview. Check the data and credits in index.html. Run
`node scripts/check-published-capacity.mjs` and `node scripts/check-map.mjs`.
Test the citywide grid, navigation and 3D mesh in a browser before deploying
the dist directory.

Each gzip-compressed binary tile stores contiguous sites. Each site begins
with a little-endian unsigned 32-bit volume count and four signed 32-bit
NZTM bounds in centimetres. Each volume contains eight XYZ corners as
signed 32-bit centimetres, with fixed wall topology checked against the
source. The renderer reconstructs the six faces. Serve the .bin files as
binary without a Content-Encoding header. The bundled projection and
triangulation module uses proj4 and earcut. See dist/vendor/geo-licenses.txt.
