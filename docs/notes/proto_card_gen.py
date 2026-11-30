#!/usr/bin/env python3
"""`peripherals/dino_proto/`: the prototype slot card, drawn. .git/sdd/PROTO_CARD.md.

    python3 docs/notes/proto_card_gen.py --write      the project, unrouted
    python3 docs/notes/proto_card_gen.py --route      Freerouting the fixed
                                                      block, DRC after
    python3 docs/notes/proto_card_gen.py --interface  ProtoSnap's library and
                                                      starter, board untouched

One table of parts and one of placements. From them, like bus_gen.py did
for card zero: the schematic (every pin on a global label, no wires), the
project file, the library tables, a project footprint library (the rows-
numbered 2x25 header, the rail hole strips, the perfboard grid) and the
PCB: outline with the finger tab, every footprint placed and netted, the
50 finger-to-J2 tracks, the rail bars, silk. Freerouting does the rest
(--route); its result is what lands on disk, the generator's output is
what the tests prove.

Geometry is card-local, mm, y down; the body's top-left is (BX, BY). The
finger centre FX follows from the Rev 1.0 mainboard file: the card's right
edge is OVERHANG past the mainboard's right edge, never more than 20 mm
(Rico, 2026-11-01), and the tab is where the socket is.
"""
import json
import os
import re
import subprocess
import sys
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bus_gen as bg  # noqa: E402
import power_sheet_gen as psg  # noqa: E402
from kicad_netlist import tokenize, parse, children, child  # noqa: E402

PROJECT = "dino_proto"
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
PERIPHERALS = os.path.join(REPO, "peripherals")        # every peripheral card's KiCad project lives here, one folder each


def _template_pro():
    """A KiCad project file to copy the project settings from: any peripheral's, the serial card's first."""
    for name in ("dino_serial", "dino_io", "dino_proto"):
        p = os.path.join(PERIPHERALS, name, name + ".kicad_pro")
        if os.path.exists(p):
            return p
    raise FileNotFoundError(f"no peripheral project in {PERIPHERALS} to copy the project settings from")
KICAD_APP = os.environ.get("KICAD_APP", "/Applications/KiCad/KiCad.app/Contents")   # tests set it to simulate a machine without KiCad
KICAD_CLI = KICAD_APP + "/MacOS/kicad-cli"
KICAD_PY = KICAD_APP + "/Frameworks/Python.framework/Versions/Current/bin/python3"
STOCK_FP = KICAD_APP + "/SharedSupport/footprints"
NS = uuid.UUID("3b2f5c1e-7d84-4a6b-9e0f-5c2d1a8b7e64")   # dino_proto namespace


def uid(*key):
    return str(uuid.uuid5(NS, "/".join(map(str, key))))


# --- SECTION 1: the board (PROTO_CARD.md SECTION 1, 5b, 5c, 5d) ---------------
TAB_H = 7.8            # finger tab below the body, as Byte Hamr
TAB_W = 65.8
TAB_OVER_R = 18.0      # the body past the tab's RIGHT end: Rico's cap is 20 mm, measured
PITCH = 2.54
# Rico, 2026-11-29: "10 cm tall, and 8 cm longer, away from the socket", the
# new space entirely perfboard, the length held to what the Core One bed
# (250 x 220) prints flat for the fit test. The card was 191.8 x 70 (cut 5);
# it grows by whole pitches: 12 rows up the TOP (two rail periods of 6, so
# +5V and GND keep alternating) and 21 columns out the LEFT, away from the
# socket. Everything the card already had, the tab, J2, the band, the block,
# the lanes, keeps its place relative to the socket end and the bottom edge:
# the legacy y values below carry DY, the legacy x values DX.
ROWS_ADD, COLS_ADD = 12, 21
assert ROWS_ADD % 6 == 0
DY, DX = ROWS_ADD * PITCH, COLS_ADD * PITCH
TAB_OVER_L = 108.0 + DX  # past the tab's left end: free (108.0 on cut 5, 177.8 on cut 2)
WIDTH = TAB_W + TAB_OVER_L + TAB_OVER_R     # 191.8 + DX = 245.14
HEIGHT = 70.0 + DY     # Rico: a case height reservation; 100.48
OVERHANG_CAP = 20.0    # past the mainboard's right edge, as well
CHAMFER = 0.635
BX, BY = 20.0, 20.0    # body top-left on the page

GRID_REF = "G"
GRID_DRILL = 1.0
GRID_PAD = 1.8
GRID_X0 = BX + 4.6                  # first column
GRID_Y0 = BY + 2.5                  # first row
GRID_COLS = 71 + COLS_ADD           # x 24.6 .. 255.7, short of the feed verticals
# Cut 5 (Rico, 2026-11-28): the buffer block ('244 '245 '244 and their pad
# row) stands above J2, so the grid is two parts. LEFT, columns 0..SPLIT-1,
# rows 0..ROWS_L-1: bands of [+5V, 5 free, GND]. RIGHT, columns SPLIT..70,
# rows 0..ROWS_R-1, above the block: bands of [+5V, 4 free, GND]. The block
# owns the right part's rows ROWS_R..20: a silk row, the pad row, the chips.
SPLIT = 34 + COLS_ADD
ROWS_L, ROWS_R = 21 + ROWS_ADD, 15 + ROWS_ADD
# Rico, 2026-11-29: "I don't like how many pins the power takes." A rail
# row serves the band above it AND the band below: +5V and GND alternate,
# five free rows between. Rows 0, 6 and 12 run the full width.
RAIL_L = {r: "+5V" if r % 12 == 0 else "GND" for r in range(0, ROWS_L, 6)}
RAIL_R = {r: "+5V" if r % 12 == 0 else "GND" for r in range(0, ROWS_R, 6)}
# +12V, -12V and +3.3V are not rows any more: each is one column of holes
# up the edge-connector side, above the buffer block. column -> (net, the
# row its feed jogs in at). The outermost feed jogs in highest, so no jog
# crosses a feed; a column has holes on the free rows above its jog only.
R_END = 68 + COLS_ADD               # the right part's rows end before the bias columns
BIAS_COL = {70 + COLS_ADD: ("+3.3V", 13 + ROWS_ADD), 69 + COLS_ADD: ("-12V", 14 + ROWS_ADD),
            68 + COLS_ADD: ("+12V", 15 + ROWS_ADD)}
GRID_ROWS = ROWS_L
CORNER_COLS, CORNER_ROWS = 6 + COLS_ADD, 4   # the bottom-left corner: out to the band, four more rows
# the left ties run on down the margin, under the corner, and rise right of
# it to the band's rails: +5V inside (F.Cu from a via), GND outside
CORNER_RUN_Y = {"+5V": 87.5 + DY, "GND": 88.5 + DY}
CORNER_RISE_X = {"+5V": 39.4 + DX, "GND": 40.6 + DX}
SILK_ROW, PAD_ROW, CHIP_TOP_ROW, CHIP_ROW = 15 + ROWS_ADD, 16 + ROWS_ADD, 17 + ROWS_ADD, 20 + ROWS_ADD
# the band's own rails, hole-less F.Cu traces between the lanes and the band
BAND_GND_Y, BAND_VCC_Y = 79.4 + DY, 78.0 + DY
LANE_Y = [y + DY for y in (74.9, 75.4, 75.9, 76.9)]                   # the lane corridor, B.Cu: M13 M12 M11 IO_SEL
TRACK = 0.25           # the bus tracks
MIN_TRACK = 0.15       # the board's rule (project_file): 6 mil. Freerouting 2.5.0 runs a signal
                       # at 0.15 where three must pass a 0.4 mm pitch, and necks at pins
PWR_TRACK = 0.5        # +5V and GND where the router draws them (netclass PWR)
STUB_W = 0.4           # a band pad's stub to its rail (fits a 0.84 mm pad gap)
RAIL_W = {"GND": 1.5, "+5V": 1.2, "+12V": 0.6, "-12V": 0.6, "+3.3V": 0.6}   # a rail row's masked trace
FEED_W = {"GND": 0.9, "+5V": 0.7, "+12V": 0.6, "-12V": 0.6, "+3.3V": 0.6}   # feed runs and verticals
JOIN_W = 0.6           # J2 same-net joins where the geometry allows

# the vertical feeds, right margin (B.Cu), from J2 up; a via into each row
FEED_X = {"+12V": BX + WIDTH - 6.5, "-12V": BX + WIDTH - 5.4, "+3.3V": BX + WIDTH - 4.3,
          "+5V": BX + WIDTH - 3.2, "GND": BX + WIDTH - 2.1}
LEFT_TIE_X = {"GND": BX + 1.0, "+5V": BX + 2.6}       # the left ties, F.Cu / B.Cu
TIE_W = 0.8


def col_x(c):
    return GRID_X0 + c * PITCH


def row_y(r):
    return GRID_Y0 + r * PITCH


def _parts():
    """[(c0, c1, first_row, end_row, rails)]: the grid's parts. The third
    is the corner under the left part where J3 stood (Rico, 2026-11-29:
    "extend grid"): the left part's rows carried on down, as far right as
    the band's rails let them."""
    return [(0, SPLIT - 1, 0, ROWS_L, RAIL_L), (SPLIT, R_END - 1, 0, ROWS_R, RAIL_R),
            (0, CORNER_COLS - 1, ROWS_L, ROWS_L + CORNER_ROWS, {})]


def grid_holes():
    """[(x, y)] of every perfboard hole, rail rows excluded."""
    return [(col_x(c), row_y(r)) for c0, c1, r0, r1, rails in _parts()
            for r in range(r0, r1) if r not in rails for c in range(c0, c1 + 1)]


def rail_segs():
    """[(row, net, c0, c1)]: a rail row runs the full width where both
    parts carry the same net on it, and is one part's otherwise."""
    out = []
    for r in range(max(ROWS_L, ROWS_R)):
        a = RAIL_L.get(r) if r < ROWS_L else None
        b = RAIL_R.get(r) if r < ROWS_R else None
        if a and a == b:
            out.append((r, a, 0, R_END - 1))
        else:
            if a:
                out.append((r, a, 0, SPLIT - 1))
            if b:
                out.append((r, b, SPLIT, R_END - 1))
    return out


def rail_rows():
    """[(ref, net, y, n_holes, c0)] top to bottom, left before right."""
    return [(f"RB{i + 1}", net, row_y(r), c1 - c0 + 1, c0)
            for i, (r, net, c0, c1) in enumerate(rail_segs())]


def bias_runs():
    """[(ref, net, col, first_row, n_holes)]: each bias column's holes, a
    run per stretch of free rows (no hole where a +5V or GND row crosses)."""
    out, k = [], len(rail_segs())
    for c in sorted(BIAS_COL):
        net, jog = BIAS_COL[c]
        run = []
        for r in range(min(jog, ROWS_R) + 1):
            if r < min(jog + 1, ROWS_R) and r not in RAIL_R:
                run.append(r)
            elif run:
                k += 1
                out.append((f"RB{k}", net, c, run[0], len(run)))
                run = []
        if run:
            k += 1
            out.append((f"RB{k}", net, c, run[0], len(run)))
    return out


def rail_pieces():
    """[(ref, net, n_holes, x, y, rot)]: every hole strip, rows then columns."""
    return [(ref, net, n, col_x(c0), y, 0) for ref, net, y, n, c0 in rail_rows()] + \
           [(ref, net, n, col_x(c), row_y(r0), 270) for ref, net, c, r0, n in bias_runs()]


RAILS = [(ref, net) for ref, net, *_ in rail_pieces()]


def grid_rects():
    """The rule areas (no tracks, no vias, both layers): one per run of
    free rows in each part. The bodge's copper, not the card's; the rail
    rows between runs are the card's."""
    m = PITCH / 2
    out = []
    for c0, c1, r0, rows, rails in _parts():
        run = []
        for r in range(r0, rows + 1):
            if r in rails or r == rows:
                if run:
                    out.append((col_x(c0) - m, row_y(run[0]) - m, col_x(c1) + m, row_y(run[-1]) + m))
                    run = []
            else:
                run.append(r)
    return out


J2_ROW_A_Y = 85.0 + DY      # pins 1-25, above the fingers; row B 2.54 above
J2_SHIFT = 1.27        # J2 columns sit 1.27 right of the finger columns
J2_LABEL_Y = J2_ROW_A_Y - PITCH - 1.1   # the column labels' foot, just clear of row B's pads
BAND_Y = 84.6 + DY          # the band's centre: on the bottom edge (pads 80.79 / 88.41)
BAND_X0 = BX + 5.5 + DX     # the band's left end

# --- SECTION 2: parts -----------------------------------------------------------
FP_J2 = "PinHeader_2x25_Rows_P2.54mm"
FP_RAIL = "RailHoles_1x%d_P2.54mm"
FP_GRID = "ProtoGrid_%d_P2.54mm"
FP_PADS = "PadRow_1x%d_P2.54mm"
FP_PADBLOCK = "PadBlock_2x4_P2.54mm"

# (ref, lib_id, value, footprint, description)
PARTS = [
    ("J1", f"{bg.LIB}:{bg.EDGE}", bg.EDGE, f"{bg.LIB}:{bg.FP_FINGERS}", "DINO peripheral bus"),
    ("J2", "Connector_Generic:Conn_02x25_Top_Bottom", "BUS_BREAKOUT", f"{PROJECT}:{FP_J2}",
     "the edge 1:1 on a 2x25 header: pin n = edge pin n, 50-way IDC"),
    ("U1", "74xx:74LS138", "74LS138", "Package_DIP:DIP-16_W7.62mm_Socket", "slot decode, as dino_serial U101"),
    ("JP1", "Connector_Generic:Conn_02x08_Odd_Even", "SLOT", "Connector_PinHeader_2.54mm:PinHeader_2x08_P2.54mm_Vertical",
     "shunt selector: ONE shunt, O_n to ~{CARD_SEL}"),
    ("U2", "74xx:74LS32", "74LS32", "Package_DIP:DIP-14_W7.62mm_Socket", "~{CARD_RD} ~{CARD_WR}; two gates spare on J4"),
    ("J4", "Connector_Generic:Conn_02x04_Odd_Even", "GATES", f"{PROJECT}:{FP_PADBLOCK}",
     "the '32 on pads: ~{CARD_RD} ~{CARD_WR} on 1 2, then the spare gates, A B Y of gate 3 on 3 5 7, of gate 4 on 4 6 8"),
    ("U3", "74xx:74LS245", "74LS245", "Package_DIP:DIP-20_W7.62mm_Socket", "W0-W7 to the card: A = bus, B = CD0-CD7"),
    ("U4", "74xx:74LS244", "74LS244", "Package_DIP:DIP-20_W7.62mm_Socket", "buffers CLK_B, the strobes, RESET_B, M0-M3; enables grounded"),
    ("U5", "74xx:74LS244", "74LS244", "Package_DIP:DIP-20_W7.62mm_Socket", "buffers M4-M10 and one spare; enables grounded"),
    ("J5", "Connector_Generic:Conn_01x08", "CD", f"{PROJECT}:{FP_PADS % 8}", "the card's data bus, CD0-CD7"),
    ("J6", "Connector_Generic:Conn_01x08", "BUF_A", f"{PROJECT}:{FP_PADS % 8}", "U4's outputs"),
    ("J7", "Connector_Generic:Conn_01x09", "BUF_B", f"{PROJECT}:{FP_PADS % 9}", "U5's outputs, the spare buffer's input last"),
    ("JP2", "Connector_Generic:Conn_01x02", "DIR", f"{PROJECT}:{FP_PADS % 2}", "link: the buffered read strobe to the '245's DIR"),
    ("JP3", "Connector_Generic:Conn_01x02", "EN", f"{PROJECT}:{FP_PADS % 2}", "link: ~{CARD_SEL} to the '245's enable"),
    ("R1", "Device:R", "4.7k", "Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P7.62mm_Horizontal", "~{CARD_SEL} pull-up"),
    ("C1", "Device:C", "100n", "Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm", "U1 decoupling"),
    ("C2", "Device:C", "100n", "Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm", "U2 decoupling"),
    ("C4", "Device:C", "100n", "Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm", "U4 decoupling"),
    ("C5", "Device:C", "100n", "Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm", "U3 decoupling"),
    ("C6", "Device:C", "100n", "Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm", "U5 decoupling"),
    ("C3", "Device:C_Polarized", "10u", "Capacitor_THT:CP_Radial_D5.0mm_P2.50mm", "+5V bulk at the edge"),
] + [(r, "Connector_Generic:Conn_01x01", f"RAIL {n}", f"{PROJECT}:{FP_RAIL % k}",
      f"rail {n}") for r, n, k, *_ in rail_pieces()]

O_PINS = ["15", "14", "13", "12", "11", "10", "9", "7"]      # 74LS138 O0..O7


def bus_name(pin):
    name, kind = next((n, k) for p, n, k in bg.BUS if p == pin)
    return f"SPARE{pin}" if kind == "spare" else name


# The buffers. A '244 lying with pins 1-10 along the bottom has its pad row
# above pins 18..11; BUF_PINS is (input, output) for pad 1..8, left to
# right, chosen so the four top-row outputs rise straight to their pads and
# the inputs arrive in column order from the edge below.
BUF_PINS = [("2", "18"), ("17", "3"), ("4", "16"), ("15", "5"),
            ("6", "14"), ("13", "7"), ("8", "12"), ("11", "9")]
# what each buffer carries, pad 1..8: every CPU-to-card line but the decode
# lines (M11-M13 and ~{IO_SEL}, raw on U1). Grouped as the edge presents
# them, so nothing crosses on the way up.
BUF = {"U4": ["CLK_B", "~{IO_RD_Q}", "~{IO_WR}", "RESET_B", "M0", "M1", "M2", "M3"],
       "U5": ["M4", "M5", "M6", "M7", "M8", "M9", "M10", "SPB_A"]}
BUF_ROW = {"U4": "J6", "U5": "J7"}
J4_NETS = ["~{CARD_RD}", "~{CARD_WR}", "SP3A", "SP4A", "SP3B", "SP4B", "SP3Y", "SP4Y"]
J4_SILK = ["RD", "WR", "3A", "4A", "3B", "4B", "3Y", "4Y"]


def buf_out(src):
    """The buffered net's name."""
    if src.startswith("M"):
        return "B" + src
    return {"CLK_B": "B_CLK", "~{IO_RD_Q}": "~{B_RD}", "~{IO_WR}": "~{B_WR}",
            "RESET_B": "B_RESET", "SPB_A": "SPB_Y"}[src]


# pin -> net, per part (J1/J2 from BUS)
def pin_nets():
    nets = {"J1": {str(p): bus_name(p) for p, _, _ in bg.BUS},
            "J2": {str(p): bus_name(p) for p, _, _ in bg.BUS},
            "U1": {"1": "M11", "2": "M12", "3": "M13", "4": "~{IO_SEL}", "5": "GND",
                   "6": "+5V", "8": "GND", "16": "+5V"},
            "JP1": {}, "U2": {}, "J4": {},
            "R1": {"1": "~{CARD_SEL}", "2": "+5V"},
            "JP2": {"1": "~{B_RD}", "2": "W_DIR"},
            "JP3": {"1": "~{CARD_SEL}", "2": "~{W_EN}"},
            "U3": {"1": "W_DIR", "19": "~{W_EN}", "10": "GND", "20": "+5V"},
            "J5": {str(n + 1): f"CD{n}" for n in range(8)}}
    for c in ("C1", "C2", "C3", "C4", "C5", "C6"):
        nets[c] = {"1": "+5V", "2": "GND"}
    for n in range(8):
        nets["U3"][str(2 + n)] = f"W{n}"
        nets["U3"][str(18 - n)] = f"CD{n}"
    for u, row in BUF_ROW.items():
        nets[u] = {"1": "GND", "19": "GND", "10": "GND", "20": "+5V"}     # enables: straps, as U105's
        nets[row] = {}
        for k, (src, (i, o)) in enumerate(zip(BUF[u], BUF_PINS)):
            nets[u][i] = src
            nets[u][o] = buf_out(src)
            nets[row][str(k + 1)] = buf_out(src)
    nets["J7"]["9"] = "SPB_A"
    for n, p in enumerate(O_PINS):
        nets["U1"][p] = f"O{n}"
        nets["JP1"][str(2 * n + 1)] = f"O{n}"
        nets["JP1"][str(2 * n + 2)] = "~{CARD_SEL}"
    nets["U2"].update({"1": "~{CARD_SEL}", "2": "~{B_RD}", "3": "~{CARD_RD}",
                       "4": "~{CARD_SEL}", "5": "~{B_WR}", "6": "~{CARD_WR}",
                       "9": "SP3A", "10": "SP3B", "8": "SP3Y",
                       "12": "SP4A", "13": "SP4B", "11": "SP4Y",
                       "14": "+5V", "7": "GND"})
    # J4, by rows: the two strobes this card makes, then a spare gate per column
    nets["J4"] = dict(zip("12345678", J4_NETS))
    for r, n in RAILS:
        nets[r] = {"1": n}
    return nets


# --- SECTION 3: the mainboard, read ---------------------------------------------
_GEO = {}


def mainboard_geometry(repo=REPO):
    """The Rev 1.0 socket column x and the board's right edge, from the
    PCB file (regex: the file is 5 MB and only two numbers are wanted)."""
    path = os.path.join(repo, "dino_v0_0_2", "dino_v0_0_2.kicad_pcb")
    if path in _GEO:
        return _GEO[path]
    with open(path) as f:
        s = f.read()
    m = re.search(r'\(footprint "%s:%s".*?\(property "Reference" "J1".*?\(at ([\d.\-]+) ([\d.\-]+)'
                  % (bg.LIB, bg.FP_SOCKET), s, re.S)
    sock = re.search(r'\(footprint "%s:%s"\s*(?:\(layer "[^"]*"\)\s*)?\(uuid "[^"]*"\)\s*\(at ([\d.\-]+) ([\d.\-]+)'
                     % (bg.LIB, bg.FP_SOCKET), s)
    xs = []
    for it in re.findall(r'\(gr_(?:line|rect|arc)\s.*?\(layer "Edge\.Cuts"\).*?\)\s*\)', s, re.S):
        xs += [float(x) for x, _ in re.findall(r'\((?:start|end|mid) ([\d.\-]+) ([\d.\-]+)\)', it)]
    socket_x = float((sock or m).group(1))
    _GEO[path] = {"socket_x": socket_x, "edge_x": max(xs)}
    return _GEO[path]


def card_span(repo=REPO):
    """(left, right) of the body in mainboard x: TAB_OVER_L / TAB_OVER_R
    past the tab (the tab is centred on the socket)."""
    sx = mainboard_geometry(repo)["socket_x"]
    return (sx - TAB_W / 2 - TAB_OVER_L, sx + TAB_W / 2 + TAB_OVER_R)


def finger_x(repo=REPO):
    """FX: the finger centre on the page."""
    left, _ = card_span(repo)
    return BX + (mainboard_geometry(repo)["socket_x"] - left)


# --- SECTION 4: the project library ---------------------------------------------

def _fp_head(name, descr, attr):
    return (f'(footprint "{name}"\n\t(version 20260206)\n\t(generator "proto_card_gen.py")\n'
            f'\t(layer "F.Cu")\n\t(descr {psg._q(descr)})\n\t(tags "DINO proto card")\n'
            '\t(property "Reference" "REF**"\n\t\t(at 0 -3 0)\n\t\t(layer "F.SilkS")\n'
            f'\t\t(uuid "{uid(name, "ref")}")\n'
            "\t\t(effects\n\t\t\t(font\n\t\t\t\t(size 1 1)\n\t\t\t\t(thickness 0.15)\n\t\t\t)\n\t\t)\n\t)\n"
            f'\t(property "Value" "{name}"\n\t\t(at 0 3 0)\n\t\t(layer "F.Fab")\n'
            f'\t\t(uuid "{uid(name, "val")}")\n'
            "\t\t(effects\n\t\t\t(font\n\t\t\t\t(size 1 1)\n\t\t\t\t(thickness 0.15)\n\t\t\t)\n\t\t)\n\t)\n"
            f"\t(attr {attr})\n")


def _fp_rect(name, layer, x0, y0, x1, y1, w):
    return (f"\t(fp_rect\n\t\t(start {x0:g} {y0:g})\n\t\t(end {x1:g} {y1:g})\n"
            f"\t\t(stroke\n\t\t\t(width {w})\n\t\t\t(type solid)\n\t\t)\n"
            f'\t\t(fill no)\n\t\t(layer "{layer}")\n\t\t(uuid "{uid(name, layer, x0, y0)}")\n\t)\n')


def _tht(name, num, x, y, size, drill, shape="circle"):
    return (f'\t(pad "{num}" thru_hole {shape}\n\t\t(at {x:.3f} {y:.3f})\n'
            f"\t\t(size {size:g} {size:g})\n\t\t(drill {drill:g})\n"
            '\t\t(layers "*.Cu" "*.Mask")\n\t\t(remove_unused_layers no)\n'
            f'\t\t(uuid "{uid(name, "pad", num)}")\n\t)\n')


def j2_footprint():
    """2x25 0.1in header numbered BY ROWS: 1-25 along row A (y 0), 26-50
    along row B (y -2.54), pin n+25 behind pin n. A 50-way IDC plug seats
    on it; conductor n is bus pin n only if the breadboard end is wired by
    these numbers, not by the odd/even habit."""
    name = FP_J2
    w = 25 * PITCH
    out = _fp_head(name, "2x25 0.1in pin header numbered by rows (1-25 front row, 26-50 "
                         "back row), DINO proto card J2: pin n = edge pin n.", "through_hole")
    out += _fp_rect(name, "F.CrtYd", -1.77, -4.31, w - PITCH + 1.77, 1.27, 0.05)
    out += _fp_rect(name, "F.Fab", -1.27, -3.81, w - PITCH + 1.27, 1.21, 0.1)
    # silk: sides and bottom only; the column labels stand in the open top
    for k, (xa_, ya_, xb_, yb_) in enumerate(((-1.33, -3.87, -1.33, 1.27), (-1.33, 1.27, w - PITCH + 1.33, 1.27),
                                              (w - PITCH + 1.33, 1.27, w - PITCH + 1.33, -3.87))):
        out += (f"\t(fp_line\n\t\t(start {xa_:g} {ya_:g})\n\t\t(end {xb_:g} {yb_:g})\n"
                "\t\t(stroke\n\t\t\t(width 0.12)\n\t\t\t(type solid)\n\t\t)\n"
                f'\t\t(layer "F.SilkS")\n\t\t(uuid "{uid(name, "silk", k)}")\n\t)\n')
    for n in range(1, 51):
        col = (n - 1) % 25
        y = 0.0 if n <= 25 else -PITCH
        out += _tht(name, n, col * PITCH, y, 1.7, 1.0, "rect" if n == 1 else "circle")
    return out + "\t(embedded_fonts no)\n)\n"


def rail_footprint(n):
    """n plated holes on 0.1in, all pad 1, SQUARE: a rail row. One net; the
    masked rail trace joins them. Square so the eye tells a rail hole from
    a grid hole before a chip pin lands in it."""
    name = FP_RAIL % n
    out = _fp_head(name, f"{n} square plated holes on 0.1in, all pad 1: a rail row.", "through_hole")
    L = (n - 1) * PITCH
    out += _fp_rect(name, "F.CrtYd", -1.0, -1.0, L + 1.0, 1.0, 0.05)
    out += _fp_rect(name, "F.Fab", -0.95, -0.95, L + 0.95, 0.95, 0.1)
    for i in range(n):
        out += _tht(name, 1, i * PITCH, 0.0, GRID_PAD, GRID_DRILL, "rect")
    return out + "\t(embedded_fonts no)\n)\n"


def grid_footprint():
    """The perfboard: every plated hole of grid_holes(), each pad its own
    number, no net, origin at the first hole. Board-only; the schematic
    does not know it. Courtyard: the top-left hole's cell only (the real
    shape is two rule areas; a courtyard the size of the grid would fight
    the rail rows that run through it)."""
    holes = grid_holes()
    name = FP_GRID % len(holes)
    out = _fp_head(name, f"perfboard, {len(holes)} plated holes, 0.1in, drill {GRID_DRILL} pad {GRID_PAD}.",
                   "through_hole")
    out += _fp_rect(name, "F.CrtYd", -1.2, -1.2, 1.2, 1.2, 0.05)
    out += _fp_rect(name, "F.Fab", -1.0, -1.0, 1.0, 1.0, 0.1)
    x0, y0 = holes[0]
    for k, (x, y) in enumerate(holes, 1):
        out += _tht(name, k, x - x0, y - y0, GRID_PAD, GRID_DRILL)
    return out + "\t(embedded_fonts no)\n)\n"


def pads_footprint(n):
    """n round plated holes on 0.1in, numbered 1..n: a pad row beside the
    buffers. Solder points, each its own net; the same hole as the grid's."""
    name = FP_PADS % n
    out = _fp_head(name, f"{n} plated holes on 0.1in, pads 1..{n}: a row of solder points.", "through_hole")
    L = (n - 1) * PITCH
    out += _fp_rect(name, "F.CrtYd", -0.95, -0.95, L + 0.95, 0.95, 0.05)
    out += _fp_rect(name, "F.Fab", -0.9, -0.9, L + 0.9, 0.9, 0.1)
    for i in range(n):
        out += _tht(name, i + 1, i * PITCH, 0.0, GRID_PAD, GRID_DRILL)
    return out + "\t(embedded_fonts no)\n)\n"


def padblock_footprint():
    """2x4 plated holes numbered by rows (1 2 / 3 4 / 5 6 / 7 8): the '32
    on pads. Bare solder points, not a header: nothing to shunt."""
    name = FP_PADBLOCK
    out = _fp_head(name, "2x4 plated holes on 0.1in, numbered by rows: solder points.", "through_hole")
    out += _fp_rect(name, "F.CrtYd", -0.95, -0.95, PITCH + 0.95, 3 * PITCH + 0.95, 0.05)
    out += _fp_rect(name, "F.Fab", -0.9, -0.9, PITCH + 0.9, 3 * PITCH + 0.9, 0.1)
    for i in range(8):
        out += _tht(name, i + 1, (i % 2) * PITCH, (i // 2) * PITCH, GRID_PAD, GRID_DRILL)
    return out + "\t(embedded_fonts no)\n)\n"


def write_library(proj):
    d = os.path.join(proj, PROJECT + ".pretty")
    os.makedirs(d, exist_ok=True)
    files = {FP_J2: j2_footprint(), FP_GRID % len(grid_holes()): grid_footprint()}
    for _, _, n, *_ in rail_pieces():
        files[FP_RAIL % n] = rail_footprint(n)
    for n in (2, 8, 9):
        files[FP_PADS % n] = pads_footprint(n)
    files[FP_PADBLOCK] = padblock_footprint()
    for name, txt in files.items():
        with open(os.path.join(d, name + ".kicad_mod"), "w") as f:
            f.write(txt)
    # footprints from earlier cuts go; hand-imported ones (hamr_*) stay
    for fn in os.listdir(d):
        if fn.endswith(".kicad_mod") and fn[:-10] not in files and not fn.startswith("hamr_"):
            os.remove(os.path.join(d, fn))


# --- SECTION 5: the schematic ---------------------------------------------------
ROOT_UUID = uid("root")
PATH = f"/{ROOT_UUID}"

# symbol placements on the A3 page (1.27 grid): ref -> (x, y) or per-unit list
SCH_AT = {
    "J1": (60.96, 101.6), "J2": (152.4, 101.6),
    "U1": (254.0, 63.5), "JP1": (309.88, 63.5),
    "U2": [(254.0, 118.11), (254.0, 143.51), (254.0, 168.91), (254.0, 194.31), (309.88, 156.21)],
    "J4": (355.6, 118.11),
    "R1": (330.2, 203.2),
    "U3": (203.2, 43.18), "U4": (203.2, 170.18), "U5": (203.2, 213.36),
    "J5": (381.0, 160.02), "J6": (381.0, 198.12), "J7": (381.0, 238.76),
    "JP2": (330.2, 241.3), "JP3": (355.6, 241.3),
    "C1": (25.4, 228.6), "C2": (50.8, 228.6), "C3": (76.2, 228.6),
    "C4": (101.6, 228.6), "C5": (127.0, 228.6), "C6": (152.4, 228.6),
}
for i, (r, _) in enumerate(RAILS):
    SCH_AT[r] = (25.4 + 25.4 * i, 264.16)


def _lib_pins(lib, name):
    """[(unit, number, x, y, rot)] of a stock symbol's pins (extends followed)."""
    with open(os.path.join(psg.SYM_DIR, lib + ".kicad_sym")) as f:
        tree = parse(tokenize(f.read()))
    for s in children(tree, "symbol"):
        if s[1] != name:
            continue
        ext = child(s, "extends")
        if ext:
            return _lib_pins(lib, ext[1])
        out = []
        for u in children(s, "symbol"):
            unit = int(u[1].rsplit("_", 2)[-2])
            for p in children(u, "pin"):
                at = child(p, "at")
                out.append((unit, child(p, "number")[1], float(at[1]), float(at[2]), int(float(at[3]))))
        return out
    raise KeyError(f"{lib}:{name}")


def _edge_pins():
    return [(1, str(p), *bg.pin_lib_xy(p), 0 if p <= 25 else 180) for p, _, _ in bg.BUS]


def _text(txt, x, y, key):
    """psg.text with a deterministic uuid."""
    q = psg._q(txt).replace("\n", "\\n")
    return (f'\t(text {q}\n\t\t(exclude_from_sim no)\n\t\t(at {x:g} {y:g} 0)\n'
            "\t\t(effects\n\t\t\t(font\n\t\t\t\t(size 1.27 1.27)\n\t\t\t)\n"
            f"\t\t\t(justify left bottom)\n\t\t)\n\t\t(uuid \"{uid(key)}\")\n\t)\n")


def _label(name, x, y, pin_rot, key):
    rot = (pin_rot + 180) % 360
    return bg.global_label(name, round(x, 4), round(y, 4), rot, key)


def schematic():
    nets = pin_nets()
    lib_txt = ""
    with open(os.path.join(REPO, bg.LIB, bg.LIB + ".kicad_sym")) as f:
        blk = bg._extract(f.read(), bg.EDGE).replace(f'(symbol "{bg.EDGE}"', f'(symbol "{bg.LIB}:{bg.EDGE}"', 1)
    lib_txt += "\n".join("\t" + l if l else l for l in blk.splitlines()) + "\n"
    seen = set()
    for _, lib_id, *_ in PARTS[1:]:
        if lib_id in seen:
            continue
        seen.add(lib_id)
        lib, name = lib_id.split(":")
        lib_txt += psg.raw_symbol(lib, name)
    body = []
    for ref, lib_id, value, fp, descr in PARTS:
        if ref == "J1":
            pins = _edge_pins()
        else:
            lib, name = lib_id.split(":")
            pins = _lib_pins(lib, name)
        ats = SCH_AT[ref]
        units = sorted({u for u, *_ in pins})
        at_list = ats if isinstance(ats, list) else [ats]
        all_pins = sorted({n for _, n, *_ in pins}, key=lambda s: int(s))
        for unit, (x, y) in zip(units, at_list):
            body.append(bg._instance(lib_id, ref, value, x, y, all_pins, PATH, PROJECT, fp,
                                     unit=unit, descr=descr, key=f"{PROJECT}/{ref}"))
            for u, num, px, py, prot in pins:
                if u != unit:
                    continue
                net = nets[ref].get(num)
                sx, sy = x + px, y - py
                if net is None:
                    body.append(bg.no_connect(round(sx, 4), round(sy, 4), f"{PROJECT}/{ref}/nc/{num}"))
                else:
                    body.append(_label(net, sx, sy, prot, f"{PROJECT}/{ref}/label/{num}"))
    body.append(_text(
        "DINO PROTO CARD -- a perfboard with the bus edge and the slot decode every card repeats.\n"
        "Generated by docs/notes/proto_card_gen.py from bus_gen.BUS; design .git/sdd/PROTO_CARD.md.\n"
        "J1 edge: every pin by name. J2: the edge 1:1 on a 2x25 header (pin n = edge pin n), for a 50-way IDC.\n"
        "U1 '138 as dino_serial U101: A=M11-M13, E1=~{IO_SEL}, E2=GND, E3=+5V. O0-O7 = slots 0-7 = 0x4000+n*0x800.\n"
        "JP1: ONE shunt joins O_n to ~{CARD_SEL} (R1 4.7k up). Two shunts short two '138 outputs.\n"
        "U4, U5 '244, enables grounded (as dino_serial U105): every CPU-to-card line but the decode, one load each.\n"
        "  U4: CLK_B ~{IO_RD_Q} ~{IO_WR} RESET_B M0-M3 -> J6.  U5: M4-M10 + one spare (in J7.9, out J7.8) -> J7.\n"
        "  A strapped pin is a strap; every other pin of every IC is on a pad, spare gates and the spare buffer too.\n"
        "U3 '245: A = W0-W7, B = CD0-CD7 on J5. DIR high = bus to card. JP2 links ~{B_RD} to DIR, JP3 links\n"
        "  ~{CARD_SEL} to the enable; leave a link out and that pin is the bodge's (a 16550's DDIS, a second window).\n"
        "U2 '32: ~{CARD_RD} = ~{CARD_SEL}|~{B_RD}, ~{CARD_WR} = ~{CARD_SEL}|~{B_WR}; both on J4 with spare gates 3,4.\n"
        "J4: ~{CARD_RD} ~{CARD_WR}, then the spare gates. ~{CARD_SEL} is on JP3.1 and JP1; O0-O7 on JP1. RB*: the rail holes.\n"
        "The card gives nothing back on any pin but W, and W only through U3. +12V/-12V/+3.3V draw: none.",
        15.24, 25.4, "note"))
    return (
        "(kicad_sch\n\t(version 20260306)\n\t(generator \"eeschema\")\n"
        "\t(generator_version \"10.0\")\n"
        f'\t(uuid "{ROOT_UUID}")\n\t(paper "A3")\n'
        "\t(title_block\n\t\t(title \"DINO proto card\")\n\t\t(date \"2026-11-28\")\n"
        "\t\t(rev \"0.2\")\n\t\t(comment 1 \"Prototype slot card: edge, slot decode, perfboard\")\n"
        "\t\t(comment 3 \"An 8-bit computer with 16-bit addressing and 16-bit control words\")\n"
        "\t\t(comment 4 \"A Turing-Complete 8-bit \\\"Computer\\\"\")\n\t)\n"
        "\t(lib_symbols\n" + lib_txt + "\t)\n"
        + "".join(body)
        + "\t(sheet_instances\n\t\t(path \"/\"\n\t\t\t(page \"1\")\n\t\t)\n\t)\n"
        "\t(embedded_fonts no)\n)\n")


def project_file(proj):
    with open(_template_pro()) as f:
        pro = json.load(f)
    pro["meta"]["filename"] = PROJECT + ".kicad_pro"
    pro["sheets"] = [[ROOT_UUID, "Root"]]
    pro.setdefault("erc", {})["erc_exclusions"] = []
    cls = pro["net_settings"]["classes"][0]
    cls.update({"clearance": 0.2, "track_width": TRACK, "via_diameter": 0.8, "via_drill": 0.4})
    pwr = dict(cls)
    pwr.update({"name": "PWR", "track_width": PWR_TRACK, "priority": 0})
    pro["net_settings"]["classes"] = [cls, pwr]
    pro["net_settings"]["netclass_patterns"] = [{"netclass": "PWR", "pattern": "+5V"},
                                                {"netclass": "PWR", "pattern": "GND"}]
    rules = pro["board"]["design_settings"]["rules"]
    rules.update({"min_clearance": 0.2, "min_track_width": MIN_TRACK, "min_copper_edge_clearance": 0.4,
                  "min_text_height": 0.7, "min_text_thickness": 0.1, "min_via_diameter": 0.6})
    pro["board"]["design_settings"].pop("drc_exclusions", None)
    with open(os.path.join(proj, PROJECT + ".kicad_pro"), "w") as f:
        json.dump(pro, f, indent=2)
        f.write("\n")


def lib_tables(proj):
    with open(os.path.join(proj, "sym-lib-table"), "w") as f:
        f.write("(sym_lib_table\n\t(version 7)\n"
                f'\t(lib (name "{bg.LIB}") (type "KiCad") (uri "${{KIPRJMOD}}/../../{bg.LIB}/{bg.LIB}.kicad_sym") (options "") (descr ""))\n'
                ")\n")
    with open(os.path.join(proj, "fp-lib-table"), "w") as f:
        f.write("(fp_lib_table\n\t(version 7)\n"
                f'\t(lib (name "{bg.LIB}") (type "KiCad") (uri "${{KIPRJMOD}}/../../{bg.LIB}/{bg.LIB}.pretty") (options "") (descr ""))\n'
                f'\t(lib (name "{PROJECT}") (type "KiCad") (uri "${{KIPRJMOD}}/{PROJECT}.pretty") (options "") (descr ""))\n'
                ")\n")


# --- SECTION 5b: the interface (ProtoSnap's KiCad side) ---------------------------
# The card's own pads as a symbol and a footprint, so a guest circuit drawn in
# its own KiCad project meets the card through the pads it will really be wired
# to, never through the DINO edge. Pad ids are `<ref>.<pad>` (`J5.1`); the
# rails are one pad each. docs/superpowers/specs/2026-11-29-proto-layout-design.md.
IFACE_LIB = "dino_proto_interface"
IFACE_SYMBOL = "DINO_PROTO"
IFACE_FP = "DINO_PROTO_Interface"
GUEST_NAME = "dino_proto_io"
RAIL_PADS = ("+5V", "GND", "+12V", "-12V", "+3.3V")
_IFACE_COUNTS = {"J2": 50, "J4": 8, "J5": 8, "J6": 8, "J7": 9, "JP1": 16, "JP2": 2, "JP3": 2}


def interface_units():
    """[(unit, title, left, right)]: each side a list of (pad id, pin name, type)."""
    nets = pin_nets()

    def pads(ref):
        return [(f"{ref}.{i}", nets[ref][str(i)], "free") for i in range(1, _IFACE_COUNTS[ref] + 1)]
    bus = pads("J2")
    return [(1, "J2 bus (raw edge, 1:1)", bus[:25], bus[25:]),
            (2, "Buffered: J6 J7 left, J5 data right", pads("J6") + pads("J7"), pads("J5")),
            (3, "Select and links: JP1 left, J4 JP2 JP3 right", pads("JP1"), pads("J4") + pads("JP2") + pads("JP3")),
            (4, "Rails (any hole of the rail)", [(n, n, "power_out") for n in RAIL_PADS], [])]


def _sym_pin(kind, num, name, x, y, rot):
    eff = "(effects\n\t\t\t\t\t\t(font\n\t\t\t\t\t\t\t(size 1.27 1.27)\n\t\t\t\t\t\t)\n\t\t\t\t\t)"
    return (f"\t\t\t(pin {kind} line\n\t\t\t\t(at {x:g} {y:g} {rot})\n\t\t\t\t(length 2.54)\n"
            f"\t\t\t\t(name {psg._q(name)}\n\t\t\t\t\t{eff}\n\t\t\t\t)\n"
            f"\t\t\t\t(number {psg._q(num)}\n\t\t\t\t\t{eff}\n\t\t\t\t)\n\t\t\t)\n")


def _sym_prop(name, value, y, hide=False):
    return (f"\t\t(property {psg._q(name)} {psg._q(value)}\n\t\t\t(at 0 {y:g} 0)\n\t\t\t(show_name no)\n"
            "\t\t\t(do_not_autoplace no)\n" + ("\t\t\t(hide yes)\n" if hide else "")
            + "\t\t\t(effects\n\t\t\t\t(font\n\t\t\t\t\t(size 1.27 1.27)\n\t\t\t\t)\n\t\t\t)\n\t\t)\n")


def interface_symbol_block(prefix=""):
    """The `(symbol "DINO_PROTO" ...)` block, four units; `prefix` is `lib:` inside a schematic."""
    out = [f'\t(symbol "{prefix}{IFACE_SYMBOL}"\n\t\t(pin_names\n\t\t\t(offset 1.016)\n\t\t)\n'
           "\t\t(exclude_from_sim no)\n\t\t(in_bom yes)\n\t\t(on_board yes)\n\t\t(in_pos_files yes)\n"
           "\t\t(duplicate_pin_numbers_are_jumpers no)\n"
           + _sym_prop("Reference", "PROTO", 40.64) + _sym_prop("Value", IFACE_SYMBOL, -40.64)
           + _sym_prop("Footprint", f"{IFACE_LIB}:{IFACE_FP}", 0, hide=True)
           + _sym_prop("Datasheet", "", 0, hide=True)
           + _sym_prop("Description", "The DINO Proto card's own pads. Pin number = pad id (J6.2); "
                       "pin name = the card's net on it. ProtoSnap reads this.", 0, hide=True)]
    for unit, title, left, right in interface_units():
        rows = max(len(left), len(right), 1)
        h = (rows - 1) * 2.54 / 2 + 2.54
        out.append(f'\t\t(symbol "{IFACE_SYMBOL}_{unit}_1"\n\t\t\t(unit_name {psg._q(title)})\n'
                   f"\t\t\t(rectangle\n\t\t\t\t(start -10.16 {h:g})\n\t\t\t\t(end 10.16 {-h:g})\n"
                   "\t\t\t\t(stroke\n\t\t\t\t\t(width 0.254)\n\t\t\t\t\t(type default)\n\t\t\t\t)\n"
                   "\t\t\t\t(fill\n\t\t\t\t\t(type background)\n\t\t\t\t)\n\t\t\t)\n")
        for side, rot, x in ((left, 0, -12.7), (right, 180, 12.7)):
            for i, (num, name, kind) in enumerate(side):
                out.append(_sym_pin(kind, num, name, x, round(((len(side) - 1) / 2 - i) * 2.54, 4), rot))
        out.append("\t\t)\n")
    out.append("\t)\n")
    return "".join(out)


def interface_pad_positions(pcb):
    """{pad id: (x, y)} card-relative mm: the interface pads from the board, the
    rails at the first hole of their first strip."""
    import protosnap_gen as pl
    pos = {f'{p["ref"]}.{p["pad"]}': (round(p["x"] - BX, 3), round(p["y"] - BY, 3))
           for p in pl.read_board_pads(pcb) if p["ref"] in pl.INTERFACE_REFS}
    holes, strips = pl.holes_json()
    at = {h["id"]: h for h in holes}
    for net in RAIL_PADS:
        h = at[next(st for st in strips if st["net"] == net)["holeIds"][0]]
        pos[net] = (round(h["x"] - BX, 3), round(h["y"] - BY, 3))
    return pos


def interface_footprint(pos):
    out = _fp_head(IFACE_FP, "The DINO Proto card's own pads, at their real positions (origin = the body's top-left). "
                   "Pad number = pad id.", "through_hole")
    out += _fp_rect(IFACE_FP, "F.CrtYd", 0, 0, round(WIDTH, 3), round(HEIGHT + TAB_H, 3), 0.05)
    for num in sorted(pos, key=lambda n: (n[0] not in "J", n)):
        out += _tht(IFACE_FP, num, pos[num][0], pos[num][1], GRID_PAD, GRID_DRILL)
    return out + ")\n"


def write_interface_lib(root, pcb=None):
    """`<root>/dino_proto_interface/`: the symbol library and the footprint."""
    pcb = pcb or os.path.join(root, PROJECT, PROJECT + ".kicad_pcb")
    lib = os.path.join(root, IFACE_LIB)
    pretty = os.path.join(lib, IFACE_LIB + ".pretty")
    os.makedirs(pretty, exist_ok=True)
    with open(os.path.join(lib, IFACE_LIB + ".kicad_sym"), "w") as f:
        f.write('(kicad_symbol_lib\n\t(version 20251024)\n\t(generator "proto_card_gen.py")\n'
                '\t(generator_version "10.0")\n' + interface_symbol_block() + ")\n")
    with open(os.path.join(pretty, IFACE_FP + ".kicad_mod"), "w") as f:
        f.write(interface_footprint(interface_pad_positions(pcb)))
    return lib


def guest_schematic():
    root = uid("guest-root")
    path = f"/{root}"
    lib_txt = "\n".join(l for l in interface_symbol_block(IFACE_LIB + ":").splitlines()) + "\n"
    pins = [num for _, _, left, right in interface_units() for num, _, _ in left + right]
    body = []
    for (unit, title, left, right), x in zip(interface_units(), (60.96, 142.24, 223.52, 304.8)):
        body.append(bg._instance(f"{IFACE_LIB}:{IFACE_SYMBOL}", "PROTO1", IFACE_SYMBOL, x, 148.59, pins, path,
                                 GUEST_NAME, f"{IFACE_LIB}:{IFACE_FP}", unit=unit, key=f"{GUEST_NAME}/PROTO1",
                                 descr="The DINO Proto card's own pads"))
    # the rail pins are power outputs: put each on its global net so ERC sees them driven and
    # a guest's +5V / GND connect to the card's rails without a wire
    x4 = 304.8
    for i, net in enumerate(RAIL_PADS):
        body.append(_label(net, x4 - 12.7, 148.59 - round(((len(RAIL_PADS) - 1) / 2 - i) * 2.54, 4), 0,
                           f"{GUEST_NAME}/rail/{net}"))
    body.append(_text("DINO PROTO GUEST CIRCUIT. Draw the guest chips here and connect them to PROTO1: pin number = the\n"
                      "card's pad id (J6.2), pin name = its net. Raw edge lines are PROTO1 unit 1 (J2); the buffered\n"
                      "helper pads are unit 2; links, selector and gates unit 3; the rails unit 4 (use any rail hole).\n"
                      "Generated once by docs/notes/proto_card_gen.py and never overwritten; open it in ProtoSnap.",
                      15.24, 25.4, "guest-note"))
    return ("(kicad_sch\n\t(version 20260306)\n\t(generator \"eeschema\")\n\t(generator_version \"10.0\")\n"
            f'\t(uuid "{root}")\n\t(paper "A3")\n'
            "\t(title_block\n\t\t(title \"DINO proto: guest circuit\")\n\t\t(date \"2026-11-29\")\n\t\t(rev \"0.1\")\n\t)\n"
            "\t(lib_symbols\n" + lib_txt + "\t)\n" + "".join(body)
            + "\t(sheet_instances\n\t\t(path \"/\"\n\t\t\t(page \"1\")\n\t\t)\n\t)\n\t(embedded_fonts no)\n)\n")


def write_guest_project(root, name=GUEST_NAME):
    """`<root>/<name>/`: a starter KiCad project with one PROTO1. Written once;
    an existing schematic is never touched (it is Rico's work)."""
    proj = os.path.join(root, name)
    sch = os.path.join(proj, name + ".kicad_sch")
    if os.path.exists(sch):
        return proj
    os.makedirs(proj, exist_ok=True)
    with open(_template_pro()) as f:
        pro = json.load(f)
    pro["meta"]["filename"] = name + ".kicad_pro"
    pro["sheets"] = [[uid("guest-root"), "Root"]]
    pro.setdefault("erc", {})["erc_exclusions"] = []
    with open(os.path.join(proj, name + ".kicad_pro"), "w") as f:
        json.dump(pro, f, indent=2)
        f.write("\n")
    with open(sch, "w") as f:
        f.write(guest_schematic())
    with open(os.path.join(proj, "sym-lib-table"), "w") as f:
        f.write("(sym_lib_table\n\t(version 7)\n"
                f'\t(lib (name "{IFACE_LIB}") (type "KiCad") (uri "${{KIPRJMOD}}/../{IFACE_LIB}/{IFACE_LIB}.kicad_sym") (options "") (descr ""))\n)\n')
    with open(os.path.join(proj, "fp-lib-table"), "w") as f:
        f.write("(fp_lib_table\n\t(version 7)\n"
                f'\t(lib (name "{IFACE_LIB}") (type "KiCad") (uri "${{KIPRJMOD}}/../{IFACE_LIB}/{IFACE_LIB}.pretty") (options "") (descr ""))\n)\n')
    return proj


# --- SECTION 6: the board -------------------------------------------------------

def outline(fx):
    """Edge.Cuts segments: body, then the tab below it, chamfered."""
    L, R, T, B = BX, BX + WIDTH, BY, BY + HEIGHT
    tl, tr, tb = fx - TAB_W / 2, fx + TAB_W / 2, B + TAB_H
    c = CHAMFER
    pts = [(L, T), (R, T), (R, B), (tr, B), (tr, tb - c), (tr - c, tb),
           (tl + c, tb), (tl, tb - c), (tl, B), (L, B)]
    return [(pts[i], pts[(i + 1) % len(pts)]) for i in range(len(pts))]


def placements(fx):
    """ref -> (x, y, rot, how): where the footprint's courtyard CENTRE goes,
    except J1/J2/RB*/G* which are placed by origin (their geometry is ours).
    The fixed band runs along the bottom above J2 (Rico, 2026-11-01: chips,
    DIPs and headers along the bottom), 0.6 mm between courtyards: C2 U2
    J4 JP1 C1 U1 J3; U2 by the strobe fingers (cols 3-4), U1 by M11-M13
    (cols 13-15), C1 left of U1 so nothing stands between U1 and J3. The
    pull-ups sit in the pockets beside J2."""
    x0 = fx - 12 * PITCH               # finger column 0
    holes = grid_holes()
    p = {"J1": (fx, BY + HEIGHT + TAB_H, 0, "origin"),
         "J2": (x0 + J2_SHIFT, J2_ROW_A_Y, 0, "origin"),
         "G1": (holes[0][0], holes[0][1], 0, "origin"),
         # left to right (courtyard widths: R 3.3, J4 3.5, J3 16.3, JP1 21.4,
         # C 3.6, DIP-16 20.9, DIP-14 18.4; 0.6 between): J3 R1 JP1 C1 U1 C2
         # U2 J4 R2 R3. Everything a part talks to is beside it; U1 and U2
         # take the six J2 signals on lanes under the band.
         "R1": (BAND_X0 + 18.55, BAND_Y, 90, "centre"),
         "JP1": (BAND_X0 + 31.5, BAND_Y, 90, "centre"),
         "C1": (BAND_X0 + 44.6, BAND_Y, 90, "centre"),
         "U1": (BAND_X0 + 57.45, BAND_Y, 270, "centre"),    # pins 1-8 on the top row, pin 1 right
         "C2": (BAND_X0 + 70.3, BAND_Y, 90, "centre"),
         "U2": (BAND_X0 + 81.9, BAND_Y, 270, "centre"),     # pins 1-7 on the top row, pin 1 right
         "J4": (J4_X, BAND_Y - 1.5 * PITCH, 0, "origin"),    # 2x4 pads on the band's four rows
         "C3": (x0 + 25 * PITCH + 4.4 + C3_PAD[0], POCKET_Y, 0, "origin")}   # right pocket, by pins 25/50
    # the buffer block above J2 (cut 5), on the grid's own columns and rows.
    # Every DIP-20 lies with pin 1 bottom-left: pins 1-10 along the bottom
    # row (row 20), 11-20 back along the top (row 17), VCC top-left. Its
    # cap stands in the two columns left of it, +5V pad up beside pin 20.
    for u, c in BLOCK_CHIPS:
        p[u] = (col_x(c), row_y(CHIP_ROW), 90, "origin")
    for cap, c in BLOCK_CAPS:
        p[cap] = (col_x(c), (row_y(CHIP_TOP_ROW) + row_y(CHIP_ROW)) / 2, 270, "centre")
    for ref, c in BLOCK_PADS:
        p[ref] = (col_x(c), row_y(PAD_ROW), 0, "origin")
    for ref, _, _, x, y, rot in rail_pieces():
        p[ref] = (x, y, rot, "origin")
    return p


J4_X = BAND_X0 + 94.6       # J4's left column: room for a silk name either side
BLOCK_CHIPS = [("U4", 36 + COLS_ADD), ("U3", 48 + COLS_ADD), ("U5", 60 + COLS_ADD)]          # pin 1's column
BLOCK_CAPS = [("C4", 34.5 + COLS_ADD), ("C5", 46.5 + COLS_ADD), ("C6", 58.5 + COLS_ADD)]
# pad 1's column: each '244's pads over its pins 18..11, the '245's over
# B0..B7, and the two links over the '245's left end (the enable's pad
# straight above pin 19)
BLOCK_PADS = [(r, c + COLS_ADD) for r, c in (("J6", 38), ("JP2", 46), ("JP3", 48), ("J5", 50), ("J7", 62))]


def edge_strips(fx):
    """Rule areas along the bottom edge beside the tab: the router keeps
    0.2 mm from the outline, the board's rule is 0.4."""
    y0, y1 = BY + HEIGHT - 0.75, BY + HEIGHT
    return [(BX, y0, fx - TAB_W / 2, y1), (fx + TAB_W / 2, y0, BX + WIDTH, y1)]


def bus_tracks(fx):
    """Finger n straight up to J2 pin n (F.Cu), finger n+25 to pin n+25
    (B.Cu, between the row A pads). (layer, net, [(x, y), ...])."""
    x0 = fx - 12 * PITCH
    edge = BY + HEIGHT + TAB_H
    out = []
    for col in range(25):
        x = x0 + col * PITCH
        xa = x + J2_SHIFT
        front, back = bus_name(col + 1), bus_name(col + 26)
        out.append(("F.Cu", front, [(x, edge - 5.5), (x, J2_ROW_A_Y + 1.27), (xa, J2_ROW_A_Y)]))
        out.append(("B.Cu", back, [(x, edge - 5.5), (x, J2_ROW_A_Y - PITCH + 1.27), (xa, J2_ROW_A_Y - PITCH)]))
    return out


# J2 row-B pin that feeds each rail (all at J2's right end, so the runs are
# short and B.Cu under the band stays the router's) and the y of its run:
# the pin furthest right gets the lowest run and the rightmost vertical,
# so no stub crosses a run and no run crosses a vertical
FEED_PIN = {"+12V": 45, "-12V": 46, "+3.3V": 48, "+5V": 49, "GND": 50}
FEED_RUN_Y = {k: v + DY for k, v in {"+12V": 77.2, "-12V": 78.05, "+3.3V": 78.9, "+5V": 79.8, "GND": 80.85}.items()}


C3_PAD = (-1.25, 1.25)       # C3's pads about its place. C3 is seated by pad 1 (its courtyard is
                             # 2.6 um off-centre): the router wants a trace to END on a pad's centre,
                             # and the DSN's grid is 1 um
JOIN_Y = 80.1 + DY      # the F.Cu GND join run, J2 pins 44 to 50
POCKET_Y = 85.0 + DY    # C3's pocket row, by J2 pins 25 and 50
SILK_Y = 78.4 + DY      # the long legends under the band
IO_SEL_HOP = 1.9       # IO_SEL's B.Cu-to-F.Cu via, this far right of U1 pin 1's column
LANE_VIA_Y = 76.6 + DY      # M11-M13 change to B.Cu here, under their lanes and over the buses
GND_BUS_Y, VCC_BUS_Y = 78.0 + DY, 79.2 + DY      # the block's buses, B.Cu, between the lanes and J2
BUS_W = 0.8
CAP_HALF = 2.5         # a block cap's pads, this far above (+5V) and below (GND) its centre


def block_power(fx):
    """(tracks, vias, reach): the buffer block's +5V and GND, drawn, not
    routed (Freerouting could not carry 0.5 mm power through the corridor
    beside the signals; 2026-11-29). Two B.Cu buses run under the chips.
    GND: each '244's pin 19 to its pin 1 through the body, each cap's GND
    pad to the nearest GND pin (all B.Cu, above the lanes), then F.Cu drops
    from U4.1, U4.10 and U3.10 into vias on the GND bus; J2's pins 26 and 7
    rise into it, pins 16/17 into its right end and on to the 44-50 join,
    which U5.10 reaches down its own column: the left rows, the band, the
    block and the right rows are one GND. +5V: cap pad to pin 20, a F.Cu
    riser between cap and chip down to the +5V bus (U4's ends on the band's
    +5V rail, where the bus starts); J2 pin 27 rises into the bus.
    reach: where the band's rails must extend to meet all this."""
    x0 = fx - 12 * PITCH
    yt, yb = row_y(CHIP_TOP_ROW), row_y(CHIP_ROW)
    ymid = (yt + yb) / 2
    y5, yg = ymid - CAP_HALF, ymid + CAP_HALF
    col = dict(BLOCK_CHIPS)
    x4, x3, x5 = col_x(col["U4"]), col_x(col["U3"]), col_x(col["U5"])
    last = 9 * PITCH                                   # pin 10, from pin 1

    def pin(n):
        return (x0 + ((n - 1) % 25) * PITCH + J2_SHIFT, J2_ROW_A_Y if n <= 25 else J2_ROW_A_Y - PITCH)
    t, v = [], []
    # --- GND
    for x in (x4, x5):                                 # '244 pin 19 -> pin 1, through the body
        t.append(("B.Cu", "GND", [(x + PITCH, yt), (x + PITCH, yb - PITCH), (x, yb)], PWR_TRACK))
    # C4's GND pad to the left part's lowest GND row, a hole away (U4 pin 1 has its own drop)
    gr = max(r for r, n in RAIL_L.items() if n == "GND")
    xc4 = x4 - 1.5 * PITCH
    t.append(("B.Cu", "GND", [(col_x(SPLIT - 1), row_y(gr)), (xc4 - J2_SHIFT, row_y(gr)),
                              (xc4, row_y(gr) + J2_SHIFT), (xc4, yg)], PWR_TRACK))
    t.append(("B.Cu", "GND", [(x3 - 1.5 * PITCH, yg), (x4 + last, yb)], PWR_TRACK))            # C5 - U4.10
    t.append(("F.Cu", "GND", [(x3 + last, yb), (x5 - 1.5 * PITCH, yg), (x5, yb)], PWR_TRACK))  # U3.10 - C6 - U5.1
    # the drops. Right of the lanes (U3.10's, and U5's +5V riser below) they
    # run on B.Cu straight into the bus, so the corridor's F.Cu stays open
    # for M4-M10 on their way to U5; under the lanes they must be F.Cu.
    taps, vias = [], []
    for x, to_band, lay in ((x4, True, "F.Cu"), (x4 + last, False, "F.Cu"), (x3 + last, False, "B.Cu")):
        xd = x + J2_SHIFT
        pts = [(x, yb), (xd, yb + J2_SHIFT), (xd, GND_BUS_Y)] + ([(xd, BAND_GND_Y)] if to_band else [])
        t.append((lay, "GND", pts, PWR_TRACK))
        taps.append(xd)
        if lay == "F.Cu":
            vias.append(xd)
    p26, p7, p17, p44, p50 = pin(26), pin(7), pin(17), pin(44), pin(50)
    t.append(("F.Cu", "GND", [p26, (p26[0], GND_BUS_Y)], PWR_TRACK))
    taps.append(p26[0])
    vias.append(p26[0])
    x7, x17 = p7[0] + J2_SHIFT, p17[0] + J2_SHIFT      # the gaps right of their columns
    t.append(("F.Cu", "GND", [p7, (x7, p7[1] - J2_SHIFT), (x7, GND_BUS_Y)], TRACK))
    t.append(("F.Cu", "GND", [p17, (x17, p17[1] - J2_SHIFT), (x17, JOIN_Y), (x17, GND_BUS_Y)], TRACK))
    t.append(("F.Cu", "GND", [(x17, JOIN_Y), (p44[0], JOIN_Y)], TRACK))
    taps += [x7, x17]
    vias += [x7, x17]
    t.append(("F.Cu", "GND", [(x5 + last, yb), (x5 + last, JOIN_Y), (p50[0], JOIN_Y)], PWR_TRACK))   # U5.10
    t.append(("B.Cu", "GND", [(x, GND_BUS_Y) for x in sorted(taps)], BUS_W))
    v += [("GND", x, GND_BUS_Y) for x in vias]
    # --- +5V
    risers = []
    for x in (x4, x3, x5):
        xr = x - 1.9
        end = BAND_VCC_Y if x == x4 else VCC_BUS_Y
        lay = "B.Cu" if x == x5 else "F.Cu"
        t.append((lay, "+5V", [(x - 1.5 * PITCH, y5), (xr, y5), (x, yt)], PWR_TRACK))
        t.append((lay, "+5V", [(xr, y5), (xr, end)], PWR_TRACK))
        if lay == "F.Cu":
            v.append(("+5V", xr, end))
        risers.append(xr)
    p27 = pin(27)
    t.append(("B.Cu", "+5V", [p27, (p27[0], VCC_BUS_Y)], PWR_TRACK))
    t.append(("B.Cu", "+5V", [(risers[0], BAND_VCC_Y), (risers[0], VCC_BUS_Y)]
              + [(x, VCC_BUS_Y) for x in sorted([p27[0]] + risers[1:])], BUS_W))
    return t, v, {"GND": x4 + J2_SHIFT, "+5V": risers[0]}


def feed_tracks(fx):
    """(layer, net, pts, width). B.Cu: each rail from its J2 row-B pin up
    to its run under the band, right to its vertical, up to its topmost
    row. Then the joins Freerouting cannot make (it connects to pads and
    its own wires, never to a seeded trace): J2's same-net pins to each
    other, and the pockets' power."""
    x0 = fx - 12 * PITCH
    yb = J2_ROW_A_Y - PITCH
    fed = {}                                    # net -> the y of every row its vertical feeds
    for _, net, y, n, c0 in rail_rows():
        if c0 + n == R_END:
            fed.setdefault(net, []).append(y)
    out = []
    c3x = x0 + 25 * PITCH + 4.4
    for net, pin_no in FEED_PIN.items():
        xp = x0 + (pin_no - 26) * PITCH + J2_SHIFT
        run, xv = FEED_RUN_Y[net], FEED_X[net]
        if net in fed:
            tap = [(c3x + C3_PAD[1], run)] if net == "GND" else []      # C3's GND leaves the run here
            out.append(("B.Cu", net, [(xp, yb), (xp, run)] + tap + [(xv, run)]
                        + [(xv, y) for y in sorted(fed[net], reverse=True)], FEED_W[net]))
            continue
        # a bias rail: up the margin to its jog row, in to its column, then
        # up the column hole by hole
        c, jog = next((c, j) for c, (n_, j) in BIAS_COL.items() if n_ == net)
        holes = sorted(((col_x(c), row_y(r0 + i)) for _, n_, c_, r0, k in bias_runs() if n_ == net
                        for i in range(k)), key=lambda q: -q[1])
        path = [(xp, yb), (xp, run), (xv, run), (xv, row_y(jog)), (col_x(c), row_y(jog))]
        out.append(("B.Cu", net, path + [h for h in holes if h != path[-1]], FEED_W[net]))

    def pin(n):
        return (x0 + ((n - 1) % 25) * PITCH + J2_SHIFT, J2_ROW_A_Y if n <= 25 else yb)
    # J2's +5V/GND pins: 2 up to 27 (F.Cu); 25 to 49 diagonal; 44 along
    # y JOIN_Y (F.Cu) to 50, the feed; 16 to 17.
    out.append(("F.Cu", "+5V", [pin(2), pin(27)], JOIN_W))
    out.append(("F.Cu", "+5V", [pin(25), pin(49)], TRACK))
    out.append(("F.Cu", "GND", [pin(44), (pin(44)[0], JOIN_Y), (pin(50)[0], JOIN_Y), pin(50)], 0.5))
    out.append(("F.Cu", "GND", [pin(16), pin(17)], JOIN_W))
    # the four decode signals as lanes to U1, B.Cu, under the buffer block
    # and above the band. Every horizontal in the corridor between J2 and
    # the block is B.Cu (these lanes, then the block's GND and +5V buses);
    # every vertical is F.Cu, so anything bound for the block rises on F.Cu
    # between them. M11-M13 rise on F.Cu from their row-B pins to a via
    # under their lane. IO_SEL leaves its row-A pin on F.Cu through the gap
    # right of its column (B.Cu there is the bus) and rides the lowest lane;
    # its pad on U1 is the leftmost of the four, so it hops to F.Cu over the
    # other three drops. On B.Cu, top to bottom, no lane below covers a
    # lane's riser or pad. U1 at 270: top row pad k at centre - (k - 4.5) *
    # 2.54, y BAND_Y - 3.81.
    u1c = BAND_X0 + 57.45
    yp = BAND_Y - 3.81

    def u1x(k):
        return u1c - (k - 4.5) * PITCH
    for net, n, k, y in (("M13", 41, 3, LANE_Y[0]), ("M12", 40, 2, LANE_Y[1]), ("M11", 39, 1, LANE_Y[2])):
        px, py = pin(n)
        out.append(("F.Cu", net, [(px, py), (px, LANE_VIA_Y)], TRACK))
        out.append(("B.Cu", net, [(px, LANE_VIA_Y), (px, y), (u1x(k), y), (u1x(k), yp)], TRACK))
    px, py = pin(3)
    xr, y, xa = px + J2_SHIFT, LANE_Y[3], u1x(1) + IO_SEL_HOP
    out.append(("F.Cu", "~{IO_SEL}", [(px, py), (xr, py - J2_SHIFT), (xr, y)], TRACK))
    out.append(("B.Cu", "~{IO_SEL}", [(xr, y), (xa, y)], TRACK))
    out.append(("F.Cu", "~{IO_SEL}", [(xa, y), (u1x(4), y)], TRACK))
    out.append(("B.Cu", "~{IO_SEL}", [(u1x(4), y), (u1x(4), yp)], TRACK))
    out += block_power(fx)[0]
    # C3 in the right pocket: +5V from pin 25 along y 85 to its pad 1, GND
    # down from the GND run to its pad 2 (CP_Radial P2.5: pads at -/+ 1.25)
    out.append(("F.Cu", "+5V", [pin(25), (c3x + C3_PAD[0], POCKET_Y)], STUB_W))
    out.append(("B.Cu", "GND", [(c3x + C3_PAD[1], FEED_RUN_Y["GND"]), (c3x + C3_PAD[1], POCKET_Y)], STUB_W))
    return out


def rail_tracks(fx):
    """(layer, net, pts, w): each rail row as a masked trace, B.Cu through
    its square holes on to just short of the verticals, F.Cu from the
    first hole out to its vertical feed. Row 17's (+5V) F.Cu trace runs
    1.3 mm above the band's top pads: the band's VCC is one stub away;
    row 16 (GND) serves the GND pins the same way."""
    out = []
    for _, net, y, n, c0 in rail_rows():      # every trace end lands on a hole or a via
        # a segment per hole pitch: Freerouting 2.5.0 takes a seeded trace
        # as a connection only where a segment ENDS on the pad, and would
        # otherwise spend its passes re-wiring every rail hole
        holes = [(col_x(c), y) for c in range(c0, c0 + n)]
        out.append(("B.Cu", net, holes, RAIL_W[net]))
        out.append(("F.Cu", net, holes + ([(FEED_X[net], y)] if c0 + n == R_END else []), RAIL_W[net]))
    # the left ties (Rico, 2026-11-02: "+5V and GND loops"): GND on F.Cu at
    # x 21.0 and +5V on B.Cu at x 22.6, each through every row of its net
    # that starts at the left edge, from the topmost down to the band's
    # rail, with a jog onto each row's first hole. A full-width row is fed
    # from both ends; a left part's row from the tie, a right part's from
    # the feed. Each tie runs on down the margin, along the bottom under
    # the grid's corner and up to the band's rail right of it. The band's
    # rails (F.Cu, hole-less) start there; their length follows the band's
    # last power pad (_build_in_kicad).
    xa = GRID_X0
    gnd_rows = [y for _, net, y, _, c0 in rail_rows() if net == "GND" and c0 == 0]
    vcc_rows = [y for _, net, y, _, c0 in rail_rows() if net == "+5V" and c0 == 0]
    xt, yr, xr = LEFT_TIE_X["GND"], CORNER_RUN_Y["GND"], CORNER_RISE_X["GND"]
    out.append(("F.Cu", "GND", [(xt, y) for y in sorted(gnd_rows)] + [(xt, yr), (xr, yr), (xr, BAND_GND_Y)], TIE_W))
    for y in gnd_rows:
        out.append(("F.Cu", "GND", [(xa, y), (LEFT_TIE_X["GND"], y)], TIE_W))
    xt, yr, xr = LEFT_TIE_X["+5V"], CORNER_RUN_Y["+5V"], CORNER_RISE_X["+5V"]
    out.append(("B.Cu", "+5V", [(xt, y) for y in sorted(vcc_rows)] + [(xt, yr)], TIE_W))
    out.append(("F.Cu", "+5V", [(xt, yr), (xr, yr), (xr, BAND_VCC_Y)], TIE_W))
    for y in vcc_rows:
        out.append(("B.Cu", "+5V", [(xa, y), (LEFT_TIE_X["+5V"], y)], TIE_W))
    return out


def rail_vias(fx=None):
    """(net, x, y): F.Cu row to B.Cu vertical at the feed, the left +5V
    tie onto the band rail, the decode lanes' layer changes and the
    buffer block's power vias."""
    out = [(net, FEED_X[net], y) for _, net, y, n, c0 in rail_rows() if c0 + n == R_END]
    out.append(("+5V", LEFT_TIE_X["+5V"], CORNER_RUN_Y["+5V"]))     # the left +5V tie comes to the front
    if fx is not None:
        x0 = fx - 12 * PITCH
        u1x1 = BAND_X0 + 57.45 - (1 - 4.5) * PITCH
        out.append(("~{IO_SEL}", x0 + 2 * PITCH + 2 * J2_SHIFT, LANE_Y[3]))        # its riser onto its lane
        out.append(("~{IO_SEL}", u1x1 + IO_SEL_HOP, LANE_Y[3]))                   # onto F.Cu before U1
        out.append(("~{IO_SEL}", BAND_X0 + 57.45 - (4 - 4.5) * PITCH, LANE_Y[3]))  # its drop
        for n, net in ((39, "M11"), (40, "M12"), (41, "M13")):
            out.append((net, x0 + (n - 26) * PITCH + J2_SHIFT, LANE_VIA_Y))
        out += block_power(fx)[1]
    return out


# Rico, 2026-11-29, moved in KiCad: row 0's right-hand rail name stood on the
# bias columns' names (+12 -12 3V3), so it sits up and left, over column 88
TOP_RIGHT_5V_LABEL = (248.0, 21.0)


def row_letter(i):
    """One character per free row: A-Z, then a-z (the card has 31 free rows
    since the 2026-11-29 growth, and a letter past Z would be punctuation)."""
    return chr(ord("A") + i) if i < 26 else chr(ord("a") + i - 26)


RAIL_SHORT = {"+3.3V": "3V3", "+12V": "+12", "-12V": "-12", "+5V": "+5V", "GND": "GND"}


def silk(fx):
    """(layer, text, x, y, rot, size, justify)."""
    x0 = fx - 12 * PITCH
    out = []
    # one label per J2 column, front silk, "front/back": rotated 90 the
    # string reads upward, so its last word stands at the top, over the
    # back row (26-50), and its first word at the bottom, over the front
    # row: the label is a picture of the column (Rico, 2026-11-02). An F/B
    # key at the pin-1 end. Spares shorten to SPnn; +3.3V to 3V3.
    def short(n):
        name = bus_name(n)
        return name.replace("SPARE", "SP") if name.startswith("SPARE") else RAIL_SHORT.get(name, name)
    for col in range(25):
        x = x0 + col * PITCH + J2_SHIFT
        out.append(("F.SilkS", f"{short(col + 1)}/{short(col + 26)}", x, J2_LABEL_Y, 90, 0.7, "left"))
    out.append(("F.SilkS", "F/B", x0 + J2_SHIFT - 2.3, J2_LABEL_Y, 90, 0.7, "left"))
    # under JP1's digits, between the short W labels (cols 6-10)
    out.append(("F.SilkS", "ONE SHUNT", BAND_X0 + 31.5, SILK_Y, 0, 0.7, "centre"))
    # no legend line: the header pinouts live in peripherals/dino_proto/README.md (Rico,
    # 2026-11-02: "this can belong in docs, not silkscreen")
    # the long legends on the back, under the band (the band has no back silk)
    out.append(("F.SilkS", "R1 SEL", BAND_X0 + 18.55, SILK_Y, 0, 0.7, "centre"))
    for c in range(0, R_END, 5):
        out.append(("F.SilkS", str(c + 1), GRID_X0 + c * PITCH, GRID_Y0 - 1.5, 0, 0.7, "centre"))
    for c, (net, _) in BIAS_COL.items():          # the bias columns' names over their top holes
        out.append(("F.SilkS", RAIL_SHORT[net], col_x(c), GRID_Y0 + 0.2, 0, 0.7, "centre"))
    # rows: a letter per free row, printed at the left edge for the left
    # part and at the right edge for the right part (the same row carries
    # the same letter in both); a rail's name at each edge it reaches
    xl, xr = GRID_X0 - 2.3, col_x(GRID_COLS - 1) + 2.1
    free = [r for r in range(ROWS_L + CORNER_ROWS) if r not in RAIL_L]   # a row has one letter, every part
    for (c0, c1, r0, rows, rails), x in zip(_parts(), (xl, xr, xl)):
        for r in range(r0, rows):
            if r not in rails:
                out.append(("F.SilkS", row_letter(free.index(r)), x, row_y(r), 0, 0.7, "centre"))
    for r, net, c0, c1 in rail_segs():
        if c0 == 0:
            out.append(("F.SilkS", RAIL_SHORT[net], xl, row_y(r), 0, 0.7, "centre"))
        if c1 == R_END - 1:
            x, y = TOP_RIGHT_5V_LABEL if r == 0 else (xr, row_y(r))
            out.append(("F.SilkS", RAIL_SHORT[net], x, y, 0, 0.7, "centre"))
    # J4's pads: a name left of the left column, right of the right one
    for i, name in enumerate(J4_SILK):
        x = J4_X - 1.3 if i % 2 == 0 else J4_X + PITCH + 1.3
        out.append(("F.SilkS", name, x, BAND_Y + (i // 2 - 1.5) * PITCH, 0, 0.7, "right" if i % 2 == 0 else "left"))
    # the pad row's names, upright in the silk row above it
    nets = pin_nets()
    for ref, c in BLOCK_PADS:
        for num, net in nets[ref].items():
            out.append(("F.SilkS", PAD_SHORT.get(net, net), col_x(c + int(num) - 1), row_y(SILK_ROW), 90, 0.7, "centre"))
    return out


PAD_SHORT = {"B_CLK": "BCLK", "~{B_RD}": "BRD", "~{B_WR}": "BWR", "B_RESET": "BRST",
             "SPB_Y": "SPO", "SPB_A": "SPI", "W_DIR": "DIR", "~{W_EN}": "EN", "~{CARD_SEL}": "SEL"}


def export_netlist(proj, out):
    subprocess.run([KICAD_CLI, "sch", "export", "netlist", "--format", "kicadsexpr",
                    "-o", out, os.path.join(proj, PROJECT + ".kicad_sch")], check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def read_netlist(path):
    with open(path) as f:
        tree = parse(tokenize(f.read()))
    comps, nets = {}, []
    for c in children(child(tree, "components"), "comp"):
        sp = child(c, "sheetpath")
        comps[child(c, "ref")[1]] = {
            "value": child(c, "value")[1], "footprint": child(c, "footprint")[1],
            "path": child(sp, "tstamps")[1].rstrip("/") + "/" + child(c, "tstamps")[1]}
    for n in children(child(tree, "nets"), "net"):
        nets.append({"name": child(n, "name")[1],
                     "nodes": [(child(x, "ref")[1], child(x, "pin")[1]) for x in children(n, "node")]})
    return comps, nets


def build_board(proj, repo=REPO):
    fx = finger_x(repo)
    net_path = os.path.join(proj, PROJECT + ".net")
    export_netlist(proj, net_path)
    comps, nets = read_netlist(net_path)
    os.remove(net_path)
    # kicad-cli's component order is not stable run to run; the board's is
    comps = dict(sorted(comps.items(), key=lambda kv: (kv[0].rstrip("0123456789"), int(kv[0].rstrip("0123456789") and kv[0][len(kv[0].rstrip("0123456789")):] or 0))))
    nets.sort(key=lambda n: n["name"])
    libs = {}
    for d in os.listdir(STOCK_FP):
        if d.endswith(".pretty"):
            libs[d[:-7]] = os.path.join(STOCK_FP, d)
    libs[bg.LIB] = os.path.join(repo, bg.LIB, bg.LIB + ".pretty")
    libs[PROJECT] = os.path.join(proj, PROJECT + ".pretty")
    place = placements(fx)
    descr_by_ref = {ref: d for ref, _, _, _, d in PARTS}
    plan = {
        "libs": libs, "out": os.path.join(proj, PROJECT + ".kicad_pcb"),
        "comps": [dict(ref=r, **c, place=place[r], descr=descr_by_ref.get(r, "")) for r, c in comps.items()],
        "board_only": [{"ref": "G1", "footprint": f"{PROJECT}:{FP_GRID % len(grid_holes())}",
                        "place": place["G1"]}],
        "nets": nets, "outline": outline(fx),
        "tracks": [(l, n, pts, TRACK) for l, n, pts in bus_tracks(fx)] + feed_tracks(fx) + rail_tracks(fx),
        "vias": rail_vias(fx), "keepouts": grid_rects(), "edge_keepouts": edge_strips(fx),
        "band": ["U1", "U2", "C1", "C2", "R1"],
        "rail_y": {"+5V": BAND_VCC_Y, "GND": BAND_GND_Y}, "rail_x0": CORNER_RISE_X,
        "rail_reach": block_power(fx)[2],
        "silk": silk(fx), "hide_ref": ["J1", "J2", "G1", "R1", "C1", "C2", "C4", "C5", "C6", "JP1", "JP2", "JP3",
                                       "J4", "J5", "J6", "J7"] + [r for r, _ in RAILS],
        "centre_ref": ["U1", "U2", "U3", "U4", "U5"],
    }
    plan_path = plan["out"] + ".plan.json"
    with open(plan_path, "w") as f:
        json.dump(plan, f)
    subprocess.run([KICAD_PY, os.path.abspath(__file__), "--build-in-kicad", plan_path], check=True)
    os.remove(plan_path)
    normalise_uuids(plan["out"])


SORTED_ITEMS = {"footprint", "segment", "arc", "via", "gr_line", "gr_arc", "gr_rect",
                "gr_poly", "gr_circle", "gr_text", "zone"}


def _top_level(s):
    """[(head, text)] of the items inside (kicad_pcb ...), strings respected."""
    i = s.index("(kicad_pcb") + len("(kicad_pcb")
    items, depth, start, in_str, j = [], 0, None, False, i
    while j < len(s):
        c = s[j]
        if in_str:
            if c == "\\":
                j += 1
            elif c == '"':
                in_str = False
        elif c == '"':
            in_str = True
        elif c == "(":
            if depth == 0:
                start = j
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0 and start is not None:
                txt = s[start:j + 1]
                items.append((txt[1:].split(None, 1)[0], txt))
                start = None
            elif depth < 0:
                break
        j += 1
    return s[:i], items, s[j:]


def normalise_uuids(path):
    """pcbnew hands every item a random KIID and writes the file in KIID
    order; a rerun must be byte-identical. Items are re-sorted (footprints
    by reference, the rest by their content) and every uuid is rewritten
    in that order from the project namespace."""
    with open(path) as f:
        s = f.read()
    head, items, tail = _top_level(s)
    strip = re.compile(r'\(uuid "[0-9a-f-]{36}"\)')

    def key(item):
        kind, txt = item
        if kind == "footprint":
            ref = re.search(r'\(property "Reference" "([^"]*)"', txt).group(1)
            return ("footprint", ref.rstrip("0123456789"), int(ref[len(ref.rstrip("0123456789")):] or 0), "")
        return (kind, "", 0, strip.sub("", txt))
    fixed = [it for it in items if it[0] not in SORTED_ITEMS]
    moving = sorted((it for it in items if it[0] in SORTED_ITEMS), key=key)
    last_fixed = max((i for i, it in enumerate(items) if it[0] not in SORTED_ITEMS and it[0] != "embedded_fonts"), default=-1)
    # keep the header items where they were; sorted items follow; embedded_fonts stays last
    out_items = [it for it in fixed if it[0] != "embedded_fonts"] + moving + [it for it in fixed if it[0] == "embedded_fonts"]
    body = "".join("\n\t" + txt for _, txt in out_items)
    s = head + body + "\n)\n"
    n = [0]

    def sub(m):
        n[0] += 1
        return f'(uuid "{uid("pcb", n[0])}")'
    s = strip.sub(sub, s)
    with open(path, "w") as f:
        f.write(s)


def _build_in_kicad(plan_path):
    import pcbnew
    with open(plan_path) as f:
        plan = json.load(f)
    MM = pcbnew.VECTOR2I_MM
    board = pcbnew.BOARD()
    board.GetDesignSettings().SetCopperLayerCount(2)
    nets = {}
    for n in plan["nets"]:
        ni = pcbnew.NETINFO_ITEM(board, n["name"])
        board.Add(ni)
        nets[n["name"]] = ni
    pin_net = {(r, p): n["name"] for n in plan["nets"] for r, p in n["nodes"]}
    layer = {"F.Cu": pcbnew.F_Cu, "B.Cu": pcbnew.B_Cu, "F.SilkS": pcbnew.F_SilkS, "B.SilkS": pcbnew.B_SilkS}

    def seat(c, board_only=False):
        lib, _, name = c["footprint"].partition(":")
        fp = pcbnew.FootprintLoad(plan["libs"][lib], name)
        if fp is None:
            raise SystemExit(f"{c['ref']}: {c['footprint']} not found")
        fp.SetReference(c["ref"])
        fp.SetValue(c.get("value", name))
        fp.SetFPIDAsString(c["footprint"])
        if board_only:
            fp.SetAttributes(fp.GetAttributes() | pcbnew.FP_BOARD_ONLY
                             | pcbnew.FP_EXCLUDE_FROM_BOM | pcbnew.FP_EXCLUDE_FROM_POS_FILES)
        else:
            fp.SetPath(pcbnew.KIID_PATH(c["path"]))
        x, y, rot, how = c["place"]
        board.Add(fp)
        fp.SetOrientationDegrees(rot)
        if how == "centre":
            bb = fp.GetCourtyard(pcbnew.F_CrtYd).BBox()
            if bb.GetWidth() == 0:
                bb = fp.GetBoundingBox(False)
            cx, cy = pcbnew.ToMM(bb.GetCenter().x), pcbnew.ToMM(bb.GetCenter().y)
            fp.Move(MM(x - cx, y - cy))
        else:
            fp.SetPosition(MM(x, y))
        if c["ref"] in plan["hide_ref"]:
            fp.Reference().SetVisible(False)
        if c["ref"] in plan.get("centre_ref", []):
            bb = fp.GetBoundingBox(False, False)
            fp.Reference().SetPosition(bb.GetCenter())
            fp.Reference().SetTextAngleDegrees(0)
        if "descr" in c:
            fp.SetField("Description", c["descr"])
        for pad in fp.Pads():
            name = pin_net.get((c["ref"], pad.GetNumber()))
            if name:
                pad.SetNet(nets[name])
        return fp

    seated = {c["ref"]: seat(c) for c in plan["comps"]}
    for c in plan["board_only"]:
        seat(c, board_only=True)
    # the band's power: every +5V pad up to the +5V row (F.Cu), every GND
    # pad up to the GND row (B.Cu), straight or 1.27 to one side, whichever
    # column is clear of every other pad on the way
    y5, yg = plan["rail_y"]["+5V"], plan["rail_y"]["GND"]
    all_pads = [(pcbnew.ToMM(p.GetPosition().x), pcbnew.ToMM(p.GetPosition().y), p.GetNetname(),
                 pcbnew.ToMM(max(p.GetSize().x, p.GetSize().y)) / 2)
                for f in board.GetFootprints() for p in f.Pads()]
    reach = {n: [plan["rail_x0"][n], plan["rail_reach"][n]] for n in ("+5V", "GND")}
    for ref in plan["band"]:
        for pad in seated[ref].Pads():
            net = pad.GetNetname()
            if net not in ("+5V", "GND"):
                continue
            px, py = pcbnew.ToMM(pad.GetPosition().x), pcbnew.ToMM(pad.GetPosition().y)
            # both rails are F.Cu above the band; GND is the nearer, reached on
            # F.Cu; +5V lies beyond it, reached on B.Cu with a via onto it
            ry, lay = (y5, "B.Cu") if net == "+5V" else (yg, "F.Cu")
            for x in (px, px + 1.27, px - 1.27):
                blocked = any(abs(qx - x) < qr + STUB_W / 2 + 0.2 + 0.02 and ry - 0.6 < qy < py - 0.1
                              and qn != net for qx, qy, qn, qr in all_pads)
                if not blocked:
                    pts = [(px, py)] if x == px else [(px, py), (x, py - 1.27)]
                    plan["tracks"].append((lay, net, pts + [(x, ry)], STUB_W))
                    reach[net].append(x)
                    if lay == "B.Cu":
                        plan["vias"].append((net, x, ry))
                    break
            else:
                raise SystemExit(f"{ref} pad {pad.GetNumber()} [{net}]: no clear column to its rail")
    # the band's rails, F.Cu, from the left ties to the last stub
    for net in ("+5V", "GND"):
        ry = plan["rail_y"][net]
        plan["tracks"].append(("F.Cu", net, [(x, ry) for x in sorted(set(reach[net]))], 0.6))
    # JP1: the slot number beside each row-A pad, on the side away from row B
    jp1 = seated["JP1"]
    pa = {p.GetNumber(): p.GetPosition() for p in jp1.Pads()}
    away = -1.0 if pa["1"].y < pa["2"].y else 1.0
    for n in range(8):
        pos = pa[str(2 * n + 1)]
        plan["silk"].append(("F.SilkS", str(n), pcbnew.ToMM(pos.x), pcbnew.ToMM(pos.y) + away * 2.55, 0, 0.8, "centre"))
    for (x0, y0), (x1, y1) in plan["outline"]:
        s = pcbnew.PCB_SHAPE(board, pcbnew.SHAPE_T_SEGMENT)
        s.SetStart(MM(x0, y0))
        s.SetEnd(MM(x1, y1))
        s.SetLayer(pcbnew.Edge_Cuts)
        s.SetWidth(pcbnew.FromMM(0.1))
        board.Add(s)
    for lay, net, pts, w in plan["tracks"]:
        for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
            t = pcbnew.PCB_TRACK(board)
            t.SetStart(MM(x0, y0))
            t.SetEnd(MM(x1, y1))
            t.SetWidth(pcbnew.FromMM(w))
            t.SetLayer(layer[lay])
            t.SetNet(nets[net])
            board.Add(t)
    areas = [(f"perfboard{i + 1}", r) for i, r in enumerate(plan["keepouts"])] + \
            [(f"edge{i + 1}", r) for i, r in enumerate(plan["edge_keepouts"])]
    for name, (x0, y0, x1, y1) in areas:
        z = pcbnew.ZONE(board)
        z.SetIsRuleArea(True)
        z.SetDoNotAllowTracks(True)
        z.SetDoNotAllowVias(True)
        z.SetDoNotAllowZoneFills(True)
        z.SetDoNotAllowPads(False)
        z.SetDoNotAllowFootprints(False)
        z.SetLayerSet(pcbnew.LSET.AllCuMask(2))
        z.SetZoneName(name)
        pts = z.Outline()
        pts.NewOutline()
        for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1)):
            pts.Append(MM(x, y))
        board.Add(z)
    for net, x, y in plan["vias"]:
        v = pcbnew.PCB_VIA(board)
        v.SetPosition(MM(x, y))
        v.SetDrill(pcbnew.FromMM(0.4))
        v.SetWidth(pcbnew.FromMM(0.8))
        v.SetNet(nets[net])
        board.Add(v)
    for lay, text, x, y, rot, size, just in plan["silk"]:
        tx = pcbnew.PCB_TEXT(board)
        tx.SetText(text)
        tx.SetLayer(layer[lay])
        tx.SetTextSize(pcbnew.VECTOR2I(pcbnew.FromMM(size), pcbnew.FromMM(size)))
        tx.SetTextThickness(pcbnew.FromMM(0.12))
        tx.SetHorizJustify({"right": pcbnew.GR_TEXT_H_ALIGN_RIGHT, "left": pcbnew.GR_TEXT_H_ALIGN_LEFT,
                            "centre": pcbnew.GR_TEXT_H_ALIGN_CENTER}[just])
        if lay == "B.SilkS":
            tx.SetMirrored(True)
        tx.SetTextAngleDegrees(rot)
        tx.SetPosition(MM(x, y))
        board.Add(tx)
    pcbnew.SaveBoard(plan["out"], board, True)


# --- SECTION 7: routing the fixed block ----------------------------------------
def _first(*paths):
    return next((p for p in map(os.path.expanduser, paths) if os.path.exists(p)), paths[0])


# 2.5.0 where it is installed (it routed Rev 1.0); 2.4.1 routed cuts 1-4
FREEROUTING = _first("~/tools/freerouting-2.5.0.jar", "~/Development/tools/freerouting/freerouting-2.5.0.jar",
                     "~/Development/tools/freerouting/freerouting-2.4.1.jar")
JAVA = _first("/opt/homebrew/opt/openjdk@25/bin/java",
              "/Library/Java/JavaVirtualMachines/jdk-25.jdk/Contents/Home/bin/java", "/usr/bin/java")


def route(proj, passes=40, keep_log=False):
    """Freerouting on the generated board: the bus tracks and bars are
    seeded and never ripped up (memory: a seeded DSN keeps its wires); the
    router adds the fixed block's ~40 connections. The result replaces the
    board file, canonicalised like the generator's. Returns the DRC
    (violations, unconnected)."""
    pcb = os.path.join(proj, PROJECT + ".kicad_pcb")
    dsn, ses = pcb[:-10] + ".dsn", pcb[:-10] + ".ses"
    subprocess.run([KICAD_PY, os.path.abspath(__file__), "--dsn", pcb, dsn], check=True)
    log = pcb[:-10] + ".freerouting.log"
    with open(log, "w") as f:
        subprocess.run([JAVA, "-Djava.awt.headless=true", "-jar", FREEROUTING,
                        "-de", dsn, "-do", ses, "-mp", str(passes), "-mt", "4"],
                       stdout=f, stderr=subprocess.STDOUT, check=False)
    if not os.path.exists(ses):
        raise SystemExit(f"Freerouting wrote no session; see {log}")
    subprocess.run([KICAD_PY, os.path.abspath(__file__), "--ses", pcb, ses], check=True)
    carry_hand_edits(pcb)
    subprocess.run([KICAD_PY, os.path.abspath(__file__), "--pour", pcb], check=True)
    for f in (dsn, ses) + (() if keep_log else (log,)):
        os.remove(f)
    normalise_uuids(pcb)
    rep = pcb[:-10] + ".drc.json"
    subprocess.run([KICAD_CLI, "pcb", "drc", "--format", "json", "--severity-error", "-o", rep, pcb],
                   capture_output=True)
    with open(rep) as f:
        d = json.load(f)
    os.remove(rep)
    return ([(v["type"], [i["description"] for i in v["items"]]) for v in d["violations"]],
            d["unconnected_items"])


HAND_EDITS = "hand_edits.sexp"


def carry_hand_edits(pcb):
    """Rico's own items on the board (his text block, the logo; PROTO_CARD.md
    5h) live in peripherals/dino_proto/hand_edits.sexp as KiCad wrote them, and go back
    onto every routed board, before the pour so the copper flows round
    them. Edit them in KiCad, then copy the changed items into that file."""
    path = os.path.join(os.path.dirname(pcb), HAND_EDITS)
    if not os.path.exists(path):
        return
    with open(path) as f:
        items = f.read().strip()
    with open(pcb) as f:
        s = f.read()
    if items and items[:60] not in s:
        i = s.rstrip().rfind("(embedded_fonts")
        with open(pcb, "w") as f:
            f.write(s[:i] + items + "\n\t" + s[i:])


def _dsn(pcb, dsn):
    import pcbnew
    pcbnew.GetSettingsManager().LoadProject(pcb[:-10] + ".kicad_pro")   # the netclasses
    b = pcbnew.LoadBoard(pcb)
    for z in [z for z in b.Zones() if not z.GetIsRuleArea()]:      # a second round: the pour goes back on after
        b.Remove(z)
    print("dsn", pcbnew.ExportSpecctraDSN(b, dsn))


def _ses(pcb, ses):
    import pcbnew
    pcbnew.GetSettingsManager().LoadProject(pcb[:-10] + ".kicad_pro")
    b = pcbnew.LoadBoard(pcb)
    print("ses", pcbnew.ImportSpecctraSES(b, ses), "tracks", len(b.GetTracks()))
    # Freerouting 2.5.0 necks a signal track (to 3/4, 0.6 or half its width)
    # where it enters a pin or squeezes past one. Anything under the board's
    # minimum is brought up to it: DRC then judges a legal track.
    n = 0
    for t in b.GetTracks():
        if t.Type() == pcbnew.PCB_VIA_T:
            continue
        w = pcbnew.ToMM(t.GetWidth())
        if w < MIN_TRACK - 1e-4:
            t.SetWidth(pcbnew.FromMM(MIN_TRACK))
            n += 1
    print("necks widened", n)
    pcbnew.SaveBoard(pcb, b, True)


POUR_CLEARANCE, POUR_MIN = 0.3, 0.3


def _pour(pcb):
    """A GND pour on both layers over the whole body, after routing. The
    perfboard's rule areas refuse fills, so the copper lands only where
    the card's own copper is: under and around the buffer block, the
    corridor above J2, the band, the margins. Why: the '244 answered a
    ground that rang on the card (SERIAL_RX_A0.md); the buffers get the
    widest ground two layers allow. Islands are removed; pads join
    solid. The finger tab stays bare."""
    import pcbnew
    pcbnew.GetSettingsManager().LoadProject(pcb[:-10] + ".kicad_pro")
    b = pcbnew.LoadBoard(pcb)
    for z in [z for z in b.Zones() if not z.GetIsRuleArea()]:
        b.Remove(z)
    z = pcbnew.ZONE(b)
    z.SetLayerSet(pcbnew.LSET.AllCuMask(2))
    z.SetNetCode(b.FindNet("GND").GetNetCode())
    z.SetZoneName("GND")
    z.SetLocalClearance(pcbnew.FromMM(POUR_CLEARANCE))
    z.SetMinThickness(pcbnew.FromMM(POUR_MIN))
    z.SetPadConnection(pcbnew.ZONE_CONNECTION_FULL)      # spokes starve between DIP pins
    z.SetIslandRemovalMode(pcbnew.ISLAND_REMOVAL_MODE_ALWAYS)
    o = z.Outline()
    o.NewOutline()
    for x, y in ((BX, BY), (BX + WIDTH, BY), (BX + WIDTH, BY + HEIGHT), (BX, BY + HEIGHT)):
        o.Append(pcbnew.VECTOR2I_MM(x, y))
    b.Add(z)
    ok = pcbnew.ZONE_FILLER(b).Fill(b.Zones())
    print("pour", ok, [round(pcbnew.ToMM(pcbnew.ToMM(zz.GetFilledArea()))) for zz in b.Zones() if not zz.GetIsRuleArea()])
    pcbnew.SaveBoard(pcb, b, True)


# --- SECTION 8: the pass ---------------------------------------------------------

def write(dst, repo=REPO):
    """The whole project into dst/dino_proto/ (dst may be a temp dir with a
    copy of dino_bus/ beside it)."""
    proj = os.path.join(dst, PROJECT)
    os.makedirs(proj, exist_ok=True)
    write_library(proj)
    with open(os.path.join(proj, PROJECT + ".kicad_sch"), "w") as f:
        f.write(schematic())
    project_file(proj)
    lib_tables(proj)
    build_board(proj, repo)
    write_interface_lib(dst)
    write_guest_project(dst)
    return proj


def hand_edited(board_text):
    """True when the board on disk carries text or footprints the generator
    never draws (Rico's KiCad edits, 2026-11-02 on: a title block, the
    Byte Hamr logo). The generator is frozen then, like card zero's."""
    fx = finger_x(REPO)
    mine = {t for _, t, *_ in silk(fx)} | {str(n) for n in range(8)}
    texts = set(re.findall(r'\(gr_text "((?:[^"\\]|\\.)*)"', board_text))
    refs = set(re.findall(r'\(property "Reference" "([^"]+)"', board_text))
    known = {r for r, *_ in PARTS} | {"G1"}
    return bool(texts - mine) or bool(refs - known)


def main(argv):
    if argv[:1] == ["--build-in-kicad"]:
        return _build_in_kicad(argv[1])
    if argv[:1] == ["--dsn"]:
        return _dsn(argv[1], argv[2])
    if argv[:1] == ["--ses"]:
        return _ses(argv[1], argv[2])
    if argv[:1] == ["--pour"]:
        return _pour(argv[1])
    if "--interface" in argv:
        # only the ProtoSnap KiCad side: the interface library (from the board on disk) and,
        # if there is none yet, the starter guest project. Never touches the board.
        print("wrote", write_interface_lib(PERIPHERALS), write_guest_project(PERIPHERALS))
        return 0
    if "--write" in argv:
        pcb = os.path.join(PERIPHERALS, PROJECT, PROJECT + ".kicad_pcb")
        if os.path.exists(pcb) and "--force" not in argv:
            with open(pcb) as f:
                board = f.read()
            if hand_edited(board):
                print(f"{pcb}: hand edits present (text or footprints the generator did not draw); "
                      "--write would discard them. Rerun with --force to overwrite.")
                return 1
        print("wrote", write(PERIPHERALS))
        return 0
    if "--route" in argv:
        i = argv.index("--route")
        passes = int(argv[i + 1]) if len(argv) > i + 1 else 40
        # a round that leaves nets open is fed back: the router carries on
        # from its own wires (it stops when its score stalls, not when done)
        for rnd in range(4):
            v, u = route(os.path.join(PERIPHERALS, PROJECT), passes, keep_log="--keep-log" in argv)
            print("round", rnd + 1, "violations", len(v), "unconnected", len(u))
            if not u:
                break
        print("violations", len(v), "unconnected", len(u))
        for x in v:
            print(" ", x)
        return 1 if v or u else 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
