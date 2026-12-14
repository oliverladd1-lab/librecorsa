"""Port a Sketchfab GLB with identifiable wheel nodes or tyre materials to LibreCorsa's car rig.

usage: python -P scripts/cars/port_sketchfab_car.py <source.glb> <out.glb> [--settings <car.json>]
"""
import argparse
import json
import os
import re
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from port_sketchfab_gt3 import (
    GlbWriter,
    SourceGlb,
    copy_and_downscale_materials,
    local_matrix,
    subset_prim,
    transform_prim,
)

CORNERS = ("LF", "RF", "LR", "RR")
WHEEL_ALIASES = {
    "LF": ("wheel_lf", "3dwheel front l", "front left wheel", "wheel front left"),
    "RF": ("wheel_rf", "3dwheel front r", "front right wheel", "wheel front right"),
    "LR": ("wheel_lr", "3dwheel rear l", "rear left wheel", "wheel rear left"),
    "RR": ("wheel_rr", "3dwheel rear r", "rear right wheel", "wheel rear right"),
}
TYRE_NAME = re.compile(r"(?:tyre|tire)", re.IGNORECASE)
RIM_NAME = re.compile(r"(?:rim|wheel)", re.IGNORECASE)
FIXED_NAME = re.compile(r"(?:brake|caliper|calliper|disc)", re.IGNORECASE)


def canonical_corner(name):
    value = name.strip().lower()
    for corner, aliases in WHEEL_ALIASES.items():
        if value in aliases:
            return corner
    return None


def read_settings(path):
    if not path:
        return {}
    with open(path, encoding="utf-8") as f:
        settings = json.load(f)
    if not isinstance(settings, dict):
        raise ValueError(f"{path}: settings must be a JSON object")
    if settings.get("format") not in (None, 1):
        raise ValueError(f"{path}: unsupported settings format")
    return settings


def walk_nodes(src, settings):
    nodes = src.j.get("nodes", [])
    by_name = {}
    for i, node in enumerate(nodes):
        name = node.get("name")
        if name and name not in by_name:
            by_name[name] = i

    configured_root = settings.get("rootNode")
    if configured_root is not None and (not isinstance(configured_root, str) or not configured_root):
        raise ValueError("settings rootNode must be a non-empty node name")
    root_name = configured_root or ("RootNode" if "RootNode" in by_name else None)
    if root_name:
        if root_name not in by_name:
            raise ValueError(f"settings name missing rootNode {root_name!r}")
        roots = [by_name[root_name]]
        root_matrix = np.eye(4, dtype=np.float64)
    else:
        scene = src.j.get("scenes", [{}])[src.j.get("scene", 0)]
        roots = scene.get("nodes", [])
        root_matrix = np.eye(4, dtype=np.float64)

    scale = settings.get("scale", 1.0)
    if isinstance(scale, bool) or not isinstance(scale, (int, float)) or not np.isfinite(scale) or scale <= 0 or scale > 1000:
        raise ValueError("settings scale must be a number greater than 0 and at most 1000")
    root_matrix[:3, :3] *= scale

    world = {}

    def walk(index, parent):
        if index in world:
            raise ValueError("the GLB node tree contains a cycle or a node referenced more than once")
        world[index] = parent @ local_matrix(nodes[index])
        for child in nodes[index].get("children", []):
            walk(child, world[index])

    for root in roots:
        walk(root, root_matrix)
    return world, by_name


def wheel_roots(src, settings, by_name):
    configured = settings.get("wheelNodes")
    found = {}
    if configured is not None:
        if not isinstance(configured, dict):
            raise ValueError("settings wheelNodes must map LF, RF, LR and RR to node names")
        for corner in CORNERS:
            names = configured.get(corner)
            if isinstance(names, str):
                names = [names]
            if not isinstance(names, list) or not names or not all(isinstance(n, str) for n in names):
                raise ValueError(f"settings wheelNodes.{corner} must be a node name or non-empty list of names")
            missing = [n for n in names if n not in by_name]
            if missing:
                raise ValueError(f"settings wheelNodes.{corner}: node {missing[0]!r} was not found")
            found[corner] = [by_name[n] for n in names]
        return found

    for name, index in by_name.items():
        corner = canonical_corner(name)
        if corner and corner not in found:
            found[corner] = [index]
    return found if len(found) == 4 else {}


def descendants(nodes, roots):
    found = set()

    def visit(index):
        if index in found:
            return
        found.add(index)
        for child in nodes[index].get("children", []):
            visit(child)

    for root in roots:
        visit(root)
    return found


def material_name(src, primitive):
    index = primitive.get("material")
    materials = src.j.get("materials", [])
    return materials[index].get("name", "") if index is not None and index < len(materials) else ""


def parts_for(src, world):
    parts = []
    nodes = src.j.get("nodes", [])
    meshes = src.j.get("meshes", [])
    for index, node in enumerate(nodes):
        if index not in world or "mesh" not in node:
            continue
        for primitive in meshes[node["mesh"]].get("primitives", []):
            if primitive.get("mode", 4) != 4:
                raise ValueError(f"{node.get('name', 'unnamed mesh')}: only triangle meshes can be imported")
            pos, nrm, uv0, _, tris = transform_prim(src, primitive, world[index])
            if len(pos) == 0 or len(tris) == 0:
                continue
            parts.append({
                "node": index,
                "name": node.get("name", f"node_{index}"),
                "material": material_name(src, primitive),
                "matIndex": primitive.get("material", 0),
                "pos": pos,
                "nrm": nrm,
                "uv": uv0,
                "tris": tris,
            })
    if not parts:
        raise ValueError("the GLB has no triangle meshes in its active scene")
    return parts


def selectors(settings, key):
    values = settings.get(key, [])
    if not isinstance(values, list) or not all(isinstance(value, str) and value.strip() for value in values):
        raise ValueError(f"settings {key} must be a list of non-empty material-name fragments")
    return [value.strip().lower() for value in values] or None


def bounds_centre(parts):
    pos = np.concatenate([p["pos"] for p in parts])
    return 0.5 * (pos.min(0) + pos.max(0))


def tyre_parts_for_roots(corner, parts, root_nodes, nodes, settings):
    inside = descendants(nodes, root_nodes)
    wheel = [part for part in parts if part["node"] in inside]
    if not wheel:
        raise ValueError(f"wheel {corner}: its configured nodes contain no mesh")
    selected_materials = selectors(settings, "tyreMaterials")
    tyres = [p for p in wheel if (any(x in p["material"].lower() for x in selected_materials) if selected_materials else TYRE_NAME.search(p["material"]))]
    if tyres:
        tyre = max(tyres, key=lambda p: len(p["tris"]))
        rims = [p for p in wheel if p is not tyre and not FIXED_NAME.search(p["name"] + " " + p["material"])]
    else:
        tyre = max(wheel, key=lambda p: float(np.ptp(p["pos"], axis=0).max()))
        rims = [p for p in wheel if p is not tyre and not FIXED_NAME.search(p["name"] + " " + p["material"])]
    fixed = [p for p in wheel if FIXED_NAME.search(p["name"] + " " + p["material"])]
    return tyre, rims, fixed, inside


def split_near_wheels(part, centres, radius):
    tri_pos = part["pos"][part["tris"]]
    centroids = tri_pos.mean(axis=1)
    distance = np.stack([
        np.hypot(centroids[:, 0] - centre[0], centroids[:, 2] - centre[2])
        for centre in centres
    ])
    corner_index = distance.argmin(axis=0)
    out = []
    for index, centre in enumerate(centres):
        mask = (corner_index == index) & (distance[index] <= max(radius[index] * 1.35, 0.18))
        if not mask.any():
            continue
        pos, nrm, uv, _, tris = subset_prim(
            part["pos"], part["nrm"], part["uv"], None, part["tris"], mask
        )
        out.append((index, pos, nrm, uv, tris, part["matIndex"]))
    return out


def port(src_path, dst_path, settings):
    src = SourceGlb(src_path)
    nodes = src.j.get("nodes", [])
    world, by_name = walk_nodes(src, settings)
    parts = parts_for(src, world)
    roots = wheel_roots(src, settings, by_name)
    all_wheel_nodes = set()
    tyre_sources = {}
    rim_sources = {corner: [] for corner in CORNERS}
    fixed_parts = []

    if roots:
        for corner in CORNERS:
            tyre, rims, fixed, inside = tyre_parts_for_roots(corner, parts, roots[corner], nodes, settings)
            tyre_sources[corner] = tyre
            all_wheel_nodes.update(inside)
            rim_sources[corner].extend(rims)
            fixed_parts.extend(fixed)
    else:
        selected_materials = selectors(settings, "tyreMaterials")
        tyres = [
            p for p in parts
            if (any(x in p["material"].lower() for x in selected_materials) if selected_materials else TYRE_NAME.search(p["material"]))
        ]
        if not tyres:
            raise ValueError("no wheels found; add wheelNodes or tyreMaterials to a matching .json settings file")
        centres = [bounds_centre([p]) for p in tyres]
        if len(centres) < 4:
            raise ValueError("fewer than four tyre meshes found; add wheelNodes to the settings file")
        # A tyre part's centre lands in one of four distinct axle corners in the source car's +X-left, +Z-forward axes.
        selected = {}
        for corner in CORNERS:
            x_sign = 1 if corner[0] == "L" else -1
            z_sign = 1 if corner[1] == "F" else -1
            matches = [p for p, c in zip(tyres, centres) if c[0] * x_sign > 0 and c[2] * z_sign > 0]
            if not matches:
                raise ValueError(f"could not locate the {corner} tyre; add wheelNodes to the settings file")
            selected[corner] = max(matches, key=lambda p: len(p["tris"]))
        tyre_sources = selected
        selected_tyre_ids = {id(part) for part in selected.values()}
        all_tyre_ids = {id(part) for part in tyres}
        wheel_centres = [bounds_centre([tyre_sources[c]]) for c in CORNERS]
        wheel_radii = [
            float(np.hypot(np.ptp(tyre_sources[c]["pos"][:, 1]) / 2, np.ptp(tyre_sources[c]["pos"][:, 2]) / 2))
            for c in CORNERS
        ]
        for part in parts:
            if id(part) in all_tyre_ids:
                if id(part) not in selected_tyre_ids:
                    for index, pos, nrm, uv, tris, mat_idx in split_near_wheels(part, wheel_centres, wheel_radii):
                        rim_sources[CORNERS[index]].append({
                            "name": part["name"], "material": part["material"], "matIndex": mat_idx,
                            "pos": pos, "nrm": nrm, "uv": uv, "tris": tris,
                        })
                continue
            if FIXED_NAME.search(part["name"] + " " + part["material"]):
                fixed_parts.append(part)
                continue
            if RIM_NAME.search(part["name"] + " " + part["material"]):
                for index, pos, nrm, uv, tris, mat_idx in split_near_wheels(
                    part, wheel_centres, wheel_radii,
                ):
                    rim_sources[CORNERS[index]].append({
                        "name": part["name"], "material": part["material"], "matIndex": mat_idx,
                        "pos": pos, "nrm": nrm, "uv": uv, "tris": tris,
                    })

    centres = {corner: bounds_centre([tyre_sources[corner]]) for corner in CORNERS}
    if centres["LF"][0] <= centres["RF"][0] or centres["LF"][2] <= centres["LR"][2]:
        raise ValueError("wheel orientation is not +X left and +Z forward; set rootNode or correct the source model axes")

    floor = min(float(p["pos"][:, 1].min()) for p in parts)
    x_mid = float(np.mean([centres[c][0] for c in CORNERS]))
    offset = np.array([x_mid, floor, 0.0], dtype=np.float64)
    for centre in centres.values():
        centre -= offset
    for part in parts:
        part["pos"] -= offset
    for corner in CORNERS:
        for part in rim_sources[corner]:
            part["pos"] -= centres[corner] if roots else offset + centres[corner]

    writer = GlbWriter()
    copy_and_downscale_materials(src, writer, max_base_tex=2048, max_aux_tex=1024, jpeg_quality=90)
    body_children = []
    fixed_ids = {id(part) for part in fixed_parts}
    tyre_ids = {id(part) for part in tyre_sources.values()}
    rim_ids = {id(part) for parts_for_corner in rim_sources.values() for part in parts_for_corner}
    for part in parts:
        if id(part) in tyre_ids or id(part) in rim_ids:
            continue
        if id(part) in fixed_ids:
            prim = writer.add_primitive(part["pos"], part["nrm"], part["uv"], part["tris"], part["matIndex"])
            body_children.append(writer.add_mesh_node(part["name"], [prim]))
            continue
        if part["node"] in all_wheel_nodes:
            continue
        if not roots and RIM_NAME.search(part["name"] + " " + part["material"]):
            continue
        prim = writer.add_primitive(part["pos"], part["nrm"], part["uv"], part["tris"], part["matIndex"])
        body_children.append(writer.add_mesh_node(part["name"], [prim]))

    wheel_nodes = []
    wheel_centres = {}
    tyre_radius = {}
    tyre_half_width = {}
    for corner in CORNERS:
        centre = centres[corner]
        tyre = tyre_sources[corner]
        local_pos = tyre["pos"] - centre
        tyre_prim = writer.add_primitive(local_pos, tyre["nrm"], tyre["uv"], tyre["tris"], tyre["matIndex"])
        tyre_node = writer.add_mesh_node(f"WHEEL_{corner}_TYRE", [tyre_prim])
        children = [tyre_node]
        for part in rim_sources[corner]:
            rim_prim = writer.add_primitive(part["pos"], part["nrm"], part["uv"], part["tris"], part["matIndex"])
            children.append(writer.add_mesh_node(f"WHEEL_{corner}_RIM_PART", [rim_prim]))
        child_nodes = children
        wheel_centres[f"WHEEL_{corner}"] = [float(v) for v in centre]
        tyre_radius[corner] = float(np.hypot(local_pos[:, 1], local_pos[:, 2]).max())
        tyre_half_width[corner] = float(np.ptp(local_pos[:, 0]) / 2)
        wheel_nodes.append(writer.add_node(f"WHEEL_{corner}", children=child_nodes, translation=centre))

    lf, rf = centres["LF"], centres["RF"]
    lr, rr = centres["LR"], centres["RR"]
    max_y = max(float(p["pos"][:, 1].max()) for p in parts)
    mid_z = float((lf[2] + lr[2]) / 2)
    cameras = {
        "cockpit": {"pos": [0.0, min(max_y * 0.68, 1.25), mid_z + 0.2], "pitchDeg": -4, "fov": 60},
        "tcam": {"pos": [0.0, max_y + 0.22, mid_z], "pitchDeg": -7, "fov": 58},
        "dash": {"pos": [0.0, min(max_y * 0.62, 1.1), mid_z + 0.35], "pitchDeg": -3, "fov": 58},
        "bumper": {"pos": [0.0, max_y * 0.55, lf[2] + 0.8], "pitchDeg": -3, "fov": 60},
        "nearChase": {"pos": [0.0, max_y + 0.8, lr[2] - 4.5], "pitchDeg": -10, "fov": 60},
        "farChase": {"pos": [0.0, max_y + 1.3, lr[2] - 6.5], "pitchDeg": -10, "fov": 60},
    }
    extras = {
        "wheelCentres": wheel_centres,
        "tyreRadius": tyre_radius,
        "tyreHalfWidth": tyre_half_width,
        "wheelbaseM": float(lf[2] - lr[2]),
        "trackWidthM": {"front": float(lf[0] - rf[0]), "rear": float(lr[0] - rr[0])},
        "cameras": cameras,
        "source": {
            **src.j.get("asset", {}).get("extras", {}),
            "converted": "scripts/cars/port_sketchfab_car.py",
        },
    }
    body = writer.add_node("BODY", children=body_children)
    root = writer.add_node("CAR", children=[body, *wheel_nodes], extras=extras)
    writer.j["scenes"][0]["nodes"] = [root]
    writer.j["asset"]["extras"] = extras["source"]
    writer.save(dst_path)
    return extras


def main():
    parser = argparse.ArgumentParser(description="Port a Sketchfab GLB car to LibreCorsa's car rig.")
    parser.add_argument("source")
    parser.add_argument("output")
    parser.add_argument("--settings")
    args = parser.parse_args()
    with np.errstate(all="ignore"):
        extras = port(args.source, args.output, read_settings(args.settings))
    print(f"wrote {args.output}")
    print(f"wheelbase: {extras['wheelbaseM']:.3f} m; tyre radii: {extras['tyreRadius']}")


if __name__ == "__main__":
    main()
