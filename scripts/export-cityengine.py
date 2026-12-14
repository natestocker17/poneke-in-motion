r"""Run in the ArcGIS Pro Python environment. Export a single scenario locally.

Example in an ArcGIS Pro notebook
    import arcpy, runpy
    export = runpy.run_path(r"C:\GIS\export-cityengine.py")["export"]
    layer = arcpy.mp.ArcGISProject("CURRENT").activeMap.listLayers("Capacity")[0]
    export(layer, r"C:\GIS\trial\capacity.shp", {"Site_ID":"SITE_ID", "NetUnits":"NET_UNITS"})

Select the trial sites in that layer first. Z values must already be in metres.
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
                          outputZFlag="Enabled", overwriteOutput=False, extent=None):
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
    print("Export a smaller selection." if mb > 40 else "Select these files together in Planning.")
    return files
