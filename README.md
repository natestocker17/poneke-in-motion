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

### Built-in citywide development potential

Open **Planning → CityEngine models** to compare the comprehensive
redevelopment scenario with existing buildings in Island Bay. **Citywide
view** opens a 250 m grid. Select a cell to inspect its buildings or use
**Explore a block** to return to Island Bay. The existing buildings layer
remains independently controlled in the City tab.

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
