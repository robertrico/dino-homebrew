#!/usr/bin/env python3
"""`peripherals/dino_proto/dino_proto_fit_test.stl`: the proto card's fit-test slab.

    ~/.venvs/dino-cad/bin/python docs/notes/proto_fit_gen.py

The card's exact outline (body, tab, chamfers) from `proto_card_gen.outline`,
extruded 1.6 mm like the real board, no holes, no parts. Printed flat on
the Core One (250 x 220 mm bed) it proves the height above the socket, the
clearance along the mainboard and the tab in the Sullins socket before a
board is ordered. build123d lives in the dino-cad venv (see the Makefile).
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import proto_card_gen as pc  # noqa: E402

OUT = os.path.join(pc.PERIPHERALS, "dino_proto", "dino_proto_fit_test.stl")
THICKNESS = 1.6


def outline_points():
    """The outline's corners, y up, shifted to the origin."""
    pts = [a for a, _ in pc.outline(pc.finger_x(pc.REPO))]
    x0, y1 = min(x for x, _ in pts), max(y for _, y in pts)
    return [(x - x0, y1 - y) for x, y in pts]


def main():
    from build123d import Polygon, export_stl, extrude
    slab = extrude(Polygon(*outline_points(), align=None), amount=THICKNESS)
    export_stl(slab, OUT)
    print("wrote", OUT)


if __name__ == "__main__":
    main()
