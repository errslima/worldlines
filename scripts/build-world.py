"""Build static/assets/world.json, the plane's world map, from world-atlas's countries-50m.json.

    python3 scripts/build-world.py countries-50m.json static/assets/world.json [ne_50m_lakes.geojson]

Natural Earth 1:50m via https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-50m.json (TopoJSON),
plus optional Natural Earth 1:50m lakes GeoJSON for major inland water bodies.
`borders` are the edges shared by two countries, minus the polygons' artificial edges (along and
across the antimeridian, and near the poles). Each line is a flat list [lon, lat, lon, lat, …]
rounded to 0.01° (about 1 km, finer than the 1:50m data).

`land` is the filled land, whose outline is the coastline: polygons as lists of rings (outer first,
then holes), each ring a flat list like the lines. world-atlas stitches polygons across the
antimeridian (and Antarctica around the South Pole), which a flat map can't fill, so those are cut
at ±180°.
"""
import json
import sys
from collections import Counter


def decode_arcs(topology):
    (sx, sy), (tx, ty) = topology['transform']['scale'], topology['transform']['translate']
    arcs = []
    for arc in topology['arcs']:
        x = y = 0
        points = []
        for dx, dy in arc:
            x, y = x + dx, y + dy
            points += [round(x * sx + tx, 2), round(y * sy + ty, 2)]
        arcs.append(points)
    return arcs


def artificial(x0, y0, x1, y1):
    """A segment along or across the antimeridian or near a pole, where Natural Earth cuts its polygons."""
    return (abs(x0) > 179.99 and abs(x1) > 179.99) or abs(x1 - x0) > 180 or abs(y0) > 85 or abs(y1) > 85


def real_runs(points):
    """Split a flat [lon, lat, …] line where it runs along an artificial edge."""
    runs, run = [], points[:2]
    for i in range(2, len(points), 2):
        if artificial(*points[i - 2:i + 2]):
            if len(run) >= 4:
                runs.append(run)
            run = []
        run += points[i:i + 2]
    if len(run) >= 4:
        runs.append(run)
    return runs


def ring_points(arcs, indexes):
    """A ring's [(lon, lat), …] from its arc indexes (~i is arc i reversed), without repeated joints."""
    points = []
    for index in indexes:
        arc = arcs[index] if index >= 0 else arcs[~index]
        pairs = list(zip(arc[::2], arc[1::2]))
        if index < 0:
            pairs.reverse()
        points += pairs[1:] if points else pairs
    return points


def unwrap(ring):
    """Make longitudes continuous across the antimeridian."""
    out, offset = [ring[0]], 0
    for (x0, _), (x1, y1) in zip(ring, ring[1:]):
        if x1 - x0 > 180:
            offset -= 360
        elif x0 - x1 > 180:
            offset += 360
        out.append((x1 + offset, y1))
    return out


def clip(ring, inside, cross):
    """Sutherland–Hodgman: keep the part of a ring on one side of a vertical line."""
    out = []
    for i, current in enumerate(ring):
        previous = ring[i - 1]
        if inside(current):
            if not inside(previous):
                out.append(cross(previous, current))
            out.append(current)
        elif inside(previous):
            out.append(cross(previous, current))
    return out


def at_x(x):
    def cross(a, b):
        return (x, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]))
    return cross


def flat(ring):
    return [round(v, 2) for point in ring for v in point]


def land_polygons(arcs, geometry):
    """Fillable polygons; ones crossing the antimeridian are cut into pieces within ±180°."""
    polygons = []
    for polygon in geometry['arcs']:
        outer = unwrap(ring_points(arcs, polygon[0]))
        # Winds around a pole (Antarctica runs from exactly -180° to 180°): close it along the pole.
        # Otherwise the fill closes in a straight line short of the map's edge and crosses the coast.
        if abs(outer[-1][0] - outer[0][0]) > 180:
            pole = -90 if sum(y for _, y in outer) < 0 else 90
            outer += [(outer[-1][0], pole), (outer[0][0], pole)]
        xs = [x for x, _ in outer]
        if min(xs) >= -180 and max(xs) <= 180:
            # Holes lying on a pole are only the pole's line, with no area, outside the closed ring.
            holes = [ring_points(arcs, ring) for ring in polygon[1:]]
            polygons.append([flat(outer)] + [flat(hole) for hole in holes if any(abs(y) < 90 for _, y in hole)])
            continue
        for k in range(-2, 3):
            low, high = k * 360 - 180, k * 360 + 180
            piece = clip(outer, lambda p: p[0] >= low, at_x(low))
            piece = clip(piece, lambda p: p[0] <= high, at_x(high))
            if len(piece) >= 3:
                polygons.append([flat([(x - k * 360, y) for x, y in piece])])
    return polygons


def rings(geometry):
    if geometry['type'] == 'Polygon':
        return geometry['arcs']
    if geometry['type'] == 'MultiPolygon':
        return [ring for polygon in geometry['arcs'] for ring in polygon]
    return []


def geojson_polygons(source):
    with open(source) as file:
        features = json.load(file)['features']
    polygons = []
    for feature in features:
        geometry = feature.get('geometry') or {}
        raw = geometry['coordinates'] if geometry.get('type') == 'MultiPolygon' else (
            [geometry['coordinates']] if geometry.get('type') == 'Polygon' else [])
        for poly in raw:
            outer = unwrap([(round(x, 2), round(y, 2)) for x, y, *_ in poly[0]])
            xs = [x for x, _ in outer]
            if min(xs) >= -180 and max(xs) <= 180 and len(outer) >= 4:
                polygons.append([flat(outer)] + [flat([(x, y) for x, y, *_ in hole]) for hole in poly[1:]])
    return polygons


def main(source, target, lakes_source=None):
    with open(source) as file:
        topology = json.load(file)
    arcs = decode_arcs(topology)
    uses = Counter()
    for geometry in topology['objects']['countries']['geometries']:
        uses.update({index if index >= 0 else ~index for ring in rings(geometry) for index in ring})
    world = {
        'source': 'Natural Earth 1:50m (public domain), via world-atlas 2.0.2',
        'borders': [run for i in sorted(uses) if uses[i] > 1 for run in real_runs(arcs[i])],
        'land': [polygon for geometry in topology['objects']['land']['geometries']
                 for polygon in land_polygons(arcs, geometry)],
    }
    if lakes_source:
        world['lakes'] = geojson_polygons(lakes_source)
    with open(target, 'w') as file:
        json.dump(world, file, separators=(',', ':'))
    extra = f", {len(world['lakes'])} lakes" if 'lakes' in world else ''
    print(f"{len(world['borders'])} borders, {len(world['land'])} land polygons{extra} -> {target}")


if __name__ == '__main__':
    main(*sys.argv[1:])
