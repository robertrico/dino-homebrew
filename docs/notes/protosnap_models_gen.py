#!/usr/bin/env python3
"""Generic 3D parts for the layout tool and its Claude Design prototype.

    ~/.venvs/dino-cad/bin/python docs/notes/protosnap_models_gen.py [outdir]

Writes one STL per part into `docs/superpowers/specs/assets/` (default):
generic_dip14/16/20/40.stl, header_1x6.stl, disc_cap.stl, disc_cap_p2_5.stl,
oscillator_half_can.stl, dip_switch8.stl, resistor_axial_p10.stl.
Pin 1 is at the origin, z = 0 is the board face, pins point down (-z) 3 mm
into the board. The numbers are typical package sizes, not a datasheet.
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, "..", "superpowers", "specs", "assets"))
PITCH = 2.54
LEG = 3.0                 # pin below the board face

# The page colours these by region (protosnap/src/parts3d.js repeats the numbers; the tests hold the two together).
SW_SLIDER_TOP_Z = 6.05    # above this height a face of the DIP switch is a slider, below it the body
RES_AXIS_Z = 1.55         # the resistor's axis: it lies flat, just above the board
RES_BANDS = [-2.0, -0.9, 0.2, 2.4]      # colour bands' centres along the body, from the middle of the pads


def dip_pin_positions(n, width):
    """[(x, y)] for pins 1..n: down the left column, back up the right."""
    half = n // 2
    return [(0.0, i * PITCH) for i in range(half)] + [(float(width), (half - 1 - i) * PITCH) for i in range(half)]


def disc_cap_pin_positions(pitch):
    return [(0.0, 0.0), (float(pitch), 0.0)]


def dip_switch_pin_positions(n=8):
    """An n-way DIP switch has 2n pins on a DIP's grid: 7.62 mm rows, down the left, back up the right."""
    return dip_pin_positions(2 * n, 7.62)


def axial_pin_positions(pitch):
    return [(0.0, 0.0), (float(pitch), 0.0)]


def oscillator_pin_positions():
    """KiCad's Oscillator_DIP-8: pads 1, 4, 5, 8."""
    return {"1": (0.0, 0.0), "4": (7.62, 0.0), "5": (7.62, -7.62), "8": (0.0, -7.62)}


def _pin(x, y, top=1.0):
    from build123d import Box, Pos
    return Pos(x, y, (top - LEG) / 2) * Box(0.5, 0.5, top + LEG)


def dip(n, width):
    """A socketed DIP: black body with a notch, silver pins."""
    from build123d import Box, Cylinder, Pos
    pins = dip_pin_positions(n, width)
    length = (n // 2 - 1) * PITCH + 2.0
    body_w = width - 1.8 if width > 10 else 6.3
    body = Pos(width / 2, (n // 2 - 1) * PITCH / 2, 1.0 + 2.2) * Box(body_w, length, 4.4)
    notch = Pos(width / 2, -0.9, 1.0 + 4.4) * Cylinder(1.0, 1.0)
    out = body - notch
    for x, y in pins:
        out = out + _pin(x, y, top=3.2)
    return out


def header(count):
    """1xN pin header: black 2.54 mm strip, gold pin, 6 mm above the strip."""
    from build123d import Box, Pos
    strip = Pos(0, (count - 1) * PITCH / 2, 1.2) * Box(2.54, count * PITCH, 2.4)
    out = strip
    for i in range(count):
        out = out + Pos(0, i * PITCH, (8.5 - LEG) / 2 + 1.2) * Box(0.64, 0.64, 8.5 + LEG - 2.4)
    return out


def disc_cap(pitch=5.0, radius=5.0):
    """A disc capacitor: a flat orange-ish disc on two leads (the default is the 10 mm disc on 5.00 mm leads)."""
    from build123d import Box, Cylinder, Pos, Rot
    centre = 8.0 if radius >= 5.0 else 4.0 + radius * 0.6          # a small disc sits low on its leads
    disc = Pos(pitch / 2, 0, centre) * Rot(90, 0, 0) * Cylinder(radius, 2.5)
    out = disc
    for x, y in disc_cap_pin_positions(pitch):
        out = out + Pos(x, y, (4.0 - LEG) / 2) * Box(0.5, 0.5, 4.0 + LEG)
    return out


def dip_switch(n=8, width=7.62):
    """An n-way DIP switch (KiCad SW_DIP_SPSTx08: 9.78 x 22.5 mm body): a red body, a recessed slot a
    switch with its white slider thrown to one side, and silver pins on a DIP's grid."""
    from build123d import Box, Pos
    body_w, length, body_h = 9.78, 22.5, 5.0
    top = 1.0 + body_h
    out = Pos(width / 2, (n - 1) * PITCH / 2, 1.0 + body_h / 2) * Box(body_w, length, body_h)
    for i in range(n):
        y = i * PITCH
        out = out - Pos(width / 2, y, top - 0.2) * Box(5.4, 1.7, 0.6)
        out = out + Pos(width / 2 + 1.2, y, top + 0.3) * Box(1.8, 1.4, 0.7)       # the slider, standing above the body
    for x, y in dip_switch_pin_positions(n):
        out = out + _pin(x, y, top=1.2)
    return out


def resistor_axial(pitch=10.16, length=6.3, d=2.5):
    """A 1/4 W axial resistor laid flat: a tan body with four colour bands, wire leads to the two pads."""
    from build123d import Box, Cylinder, Pos, Rot
    zc = RES_AXIS_Z
    cx = pitch / 2
    out = Pos(cx, 0, zc) * Rot(0, 90, 0) * Cylinder(d / 2, length)
    for off in RES_BANDS:
        out = out + Pos(cx + off, 0, zc) * Rot(0, 90, 0) * Cylinder(d / 2 + 0.06, 0.55)
    for x, y in axial_pin_positions(pitch):
        end = cx + (length / 2 if x > cx else -length / 2)
        out = out + Pos((x + end) / 2, 0, zc) * Box(abs(end - x), 0.5, 0.5)         # the lead along to the body
        out = out + _pin(x, y, top=zc + 0.25)                                       # and down into the board
    return out


def oscillator():
    """A half-size oscillator can: a silver box, four pins."""
    from build123d import Box, Pos
    can = Pos(3.81, -3.81, 1.0 + 2.5) * Box(13.0, 13.0, 5.0)
    out = can
    for _, (x, y) in oscillator_pin_positions().items():
        out = out + _pin(x, y, top=1.0)
    return out


PARTS = {
    "generic_dip14.stl": lambda: dip(14, 7.62),
    "generic_dip16.stl": lambda: dip(16, 7.62),
    "generic_dip20.stl": lambda: dip(20, 7.62),
    "generic_dip40.stl": lambda: dip(40, 15.24),
    "header_1x6.stl": lambda: header(6),
    "disc_cap.stl": lambda: disc_cap(5.0),
    "disc_cap_p2_5.stl": lambda: disc_cap(2.5, radius=2.5),
    "dip_switch8.stl": lambda: dip_switch(8),
    "resistor_axial_p10.stl": lambda: resistor_axial(10.16),
    "oscillator_half_can.stl": oscillator,
}


def write_all(outdir=OUT):
    from build123d import export_stl
    os.makedirs(outdir, exist_ok=True)
    for name, make in PARTS.items():
        export_stl(make(), os.path.join(outdir, name))
    return list(PARTS)


if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else OUT
    print("wrote", write_all(out), "to", out)
