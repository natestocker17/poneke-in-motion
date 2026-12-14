r"""Run in the ArcGIS Pro Python environment. Export a single scenario locally.

Example in an ArcGIS Pro notebook
    import arcpy, runpy
    export = runpy.run_path(r"C:\GIS\export-cityengine.py")["export"]
    layer = arcpy.mp.ArcGISProject("CURRENT").activeMap.listLayers("Capacity")[0]
    export(layer, r"C:\GIS\trial\capacity.shp", {"Site_ID":"SITE_ID", "NetUnits":"NET_UNITS"})

Select the trial sites in that layer first. Z values must already be in metres.

Whole scenario from a feature class (no selection required)
    city = runpy.run_path(r"C:\GIS\export-cityengine.py")["export_citywide"]
    city(r"C:\GIS\HBA.gdb\Capacity", r"C:\GIS\Feasible",
         {"Site_ID":"SITE_ID", "NetUnits":"NET_UNITS"})
"""
import os
import re
import arcpy


def export(source, output, fields, where=None):
    desc = arcpy.Describe(source)
    if desc.shapeType.lower() != "multipatch" or not desc.hasZ:
        raise ValueError("Choose a Z-enabled multipatch layer.")
    if not desc.spatialReference or desc.spatialReference.name == "Unknown":
        raise ValueError("Define the source coordinate system in ArcGIS Pro first.")
    if not getattr(desc, "FIDSet", None) and not (where and where.strip()):
        raise ValueError("Select sample features in the map layer or pass a SQL where clause.")
    if not output.lower().endswith(".shp") or arcpy.Exists(output):
        raise ValueError("Choose a new .shp path outside a geodatabase.")
    if not fields or len(set(name.upper() for name in fields.values())) != len(fields):
        raise ValueError("Provide source field names and distinct DBF names.")
    mapping = arcpy.FieldMappings()
    for key, name in fields.items():
        if not re.fullmatch("[A-Za-z][A-Za-z0-9_]{0,9}", name):
            raise ValueError("Use DBF names of at most ten characters.")
        item = arcpy.FieldMap()
        item.addInputField(source, key)
        target = item.outputField
        target.name = target.aliasName = name
        item.outputField = target
        mapping.addFieldMap(item)
    os.makedirs(os.path.dirname(os.path.abspath(output)), exist_ok=True)
    with arcpy.EnvManager(outputCoordinateSystem=arcpy.SpatialReference(2193),
                          outputZFlag="Enabled", overwriteOutput=False, extent=None,
                          addOutputsToMap=False):
        arcpy.conversion.ExportFeatures(source, output, where_clause=where or "",
                                        field_mapping=mapping)
        count = int(arcpy.management.GetCount(output)[0])
    out = arcpy.Describe(output)
    if not count or out.shapeType.lower() != "multipatch" or out.spatialReference.factoryCode != 2193:
        raise RuntimeError("Check the exported geometry type, feature count and NZTM projection.")
    files = [output[:-4]+ext for ext in (".shp", ".dbf", ".prj", ".shx", ".cpg")
             if os.path.isfile(output[:-4]+ext)]
    mb = sum(os.path.getsize(f) for f in files)/1048576
    print(f"{count:,} multipatches, {mb:.1f} MiB")
    print("Select the exported files together in Planning.")
    return files


def export_citywide(source, folder, fields, where=None, batch_size=2000):
    """Export one scenario to uniquely named batches in a new local folder.

    Use a geodatabase feature class path for full coverage. A layer can have
    a selection or a definition query, both of which limit what is exported.
    Set where to select one scenario when multiple options share a table.
    """
    if not isinstance(batch_size, int) or batch_size <= 0:
        raise ValueError("Use a positive number of records per batch.")
    desc = arcpy.Describe(source)
    if desc.shapeType.lower() != "multipatch" or not desc.hasZ or not desc.hasOID:
        raise ValueError("Choose a Z-enabled multipatch feature class with object IDs.")
    oid = arcpy.AddFieldDelimiters(source, desc.OIDFieldName)
    condition = (where or "").strip()
    with arcpy.EnvManager(extent=None):
        with arcpy.da.SearchCursor(source, ["OID@"], where_clause=condition or None) as cursor:
            ids = sorted(row[0] for row in cursor)
    if not ids or len(set(ids)) != len(ids):
        raise ValueError("Expected one or more unique source object IDs.")
    folder = os.path.abspath(folder)
    if os.path.exists(folder):
        raise ValueError("Use a new output folder so scenarios cannot be mixed.")
    # Publish the folder name only once every batch has passed its row check.
    staging = folder + "_incomplete"
    os.makedirs(staging)
    batches = (len(ids)+batch_size-1)//batch_size
    for number, start in enumerate(range(0, len(ids), batch_size), 1):
        batch = ids[start:start+batch_size]
        clause = f"{oid} >= {batch[0]} AND {oid} <= {batch[-1]}"
        if condition:
            clause = f"({condition}) AND ({clause})"
        output = os.path.join(staging, f"capacity_{number:05d}.shp")
        print(f"Batch {number} of {batches}")
        export(source, output, fields, clause)
        with arcpy.EnvManager(extent=None):
            actual = int(arcpy.management.GetCount(output)[0])
        if actual != len(batch):
            raise RuntimeError(f"Batch {number} expected {len(batch)} records, got {actual}.")
    arcpy.management.ClearWorkspaceCache(staging)
    os.rename(staging, folder)
    print(f"Complete. Load all {batches:,} batches together from {folder} ({len(ids):,} records).")
    return folder
