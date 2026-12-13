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
