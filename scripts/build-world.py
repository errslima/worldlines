"""Build static/assets/world.json, the plane's world outlines, from world-atlas's countries-50m.json.

    python3 scripts/build-world.py countries-50m.json static/assets/world.json

Natural Earth 1:50m via https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-50m.json (TopoJSON).
An edge shared by two countries is a border; an edge used by one country is a coastline. The
polygons' artificial edges (along the antimeridian and at the poles) are dropped. Each line is a flat
list [lon, lat, lon, lat, …] rounded to 0.001°.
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
            points += [round(x * sx + tx, 3), round(y * sy + ty, 3)]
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


def rings(geometry):
    if geometry['type'] == 'Polygon':
        return geometry['arcs']
    if geometry['type'] == 'MultiPolygon':
        return [ring for polygon in geometry['arcs'] for ring in polygon]
    return []


def main(source, target):
    with open(source) as file:
        topology = json.load(file)
    arcs = decode_arcs(topology)
    uses = Counter()
    for geometry in topology['objects']['countries']['geometries']:
        uses.update({index if index >= 0 else ~index for ring in rings(geometry) for index in ring})
    world = {
        'source': 'Natural Earth 1:50m (public domain), via world-atlas 2.0.2',
        'borders': [run for i in sorted(uses) if uses[i] > 1 for run in real_runs(arcs[i])],
        'coasts': [run for i in sorted(uses) if uses[i] == 1 for run in real_runs(arcs[i])],
    }
    with open(target, 'w') as file:
        json.dump(world, file, separators=(',', ':'))
    print(f"{len(world['borders'])} borders, {len(world['coasts'])} coastlines -> {target}")


if __name__ == '__main__':
    main(*sys.argv[1:])
