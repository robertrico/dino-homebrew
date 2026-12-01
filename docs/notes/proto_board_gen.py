#!/usr/bin/env python3
"""The DINO Proto card as data: every pad of the board, its holes and rails, and one board JSON.

    python3 docs/notes/proto_board_gen.py --json      the board, as JSON on stdout

Read from the generated `dino_proto.kicad_pcb` with KiCad's own python and from
`proto_card_gen`'s layout, never retyped. The ProtoSnap app (its own repo) bundles a copy of
this board as `boards/dino-proto.json`; `test_protosnap_app_sync.py` holds that copy to it.
`proto_card_gen` uses the pad positions for the interface footprint.

Coordinates are card page millimetres, y down, exactly as the board file has them; `origin` is
the body's top-left.
"""
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import proto_card_gen as pc  # noqa: E402

REPO = pc.REPO
INTERFACE_REFS = ("J2", "J4", "J5", "J6", "J7", "JP1", "JP2", "JP3")


# --- SECTION 1: the board, read with KiCad's python --------------------------------

def _dump_pads(pcb, out):
    """Run inside KiCad's python: every pad of every footprint to JSON."""
    import pcbnew
    board = pcbnew.LoadBoard(pcb)
    rows = []
    for fp in board.GetFootprints():
        pos = fp.GetPosition()
        for pad in fp.Pads():
            p = pad.GetPosition()
            drill = pad.GetDrillSize()
            rows.append({"ref": fp.GetReference(), "footprint": fp.GetFPIDAsString(),
                         "fp_x": pcbnew.ToMM(pos.x), "fp_y": pcbnew.ToMM(pos.y),
                         "fp_rot": fp.GetOrientationDegrees(),
                         "pad": pad.GetNumber(), "net": pad.GetNetname(),
                         "x": pcbnew.ToMM(p.x), "y": pcbnew.ToMM(p.y),
                         "drill": pcbnew.ToMM(drill.x)})
    with open(out, "w") as f:
        json.dump(rows, f)


def read_board_pads(pcb_path):
    """[{ref, footprint, fp_x, fp_y, fp_rot, pad, net, x, y, drill}] for every
    pad on the board, positions in page mm. KiCad's python does the reading."""
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        out = os.path.join(d, "pads.json")
        subprocess.run([pc.KICAD_PY, os.path.abspath(__file__), "--dump-pads", pcb_path, out],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        with open(out) as f:
            return json.load(f)


# --- SECTION 2: holes ---------------------------------------------------------------

def _free_rows():
    return [r for r in range(pc.ROWS_L + pc.CORNER_ROWS) if r not in pc.RAIL_L]


def _letter(free, r):
    return pc.row_letter(free.index(r)) if r in free else None


def _rail_label(free, net, r, col):
    above, below = _letter(free, r - 1), _letter(free, r + 1)
    where = f"above {below}" if above is None else f"between {above} and {below}" if below else f"below {above}"
    return f"{net} rail, {where}, column {col}"


def holes_json():
    """(holes, strips): every plated hole of the card and the rail strips.

    A grid hole's id is its silk address, `P26`. A rail or bias hole has no
    letter on the silk, so its id is its strip ref plus a position
    (`RB3.31`, `RB9.K`) and its label describes where it is."""
    free = _free_rows()
    holes, strips = [], []
    for c0, c1, r0, r1, rails in pc._parts():
        for r in range(r0, r1):
            if r in rails:
                continue
            letter = _letter(free, r)
            for c in range(c0, c1 + 1):
                holes.append({"id": f"{letter}{c + 1}", "label": f"{letter}{c + 1}", "kind": "grid",
                              "x": round(pc.col_x(c), 3), "y": round(pc.row_y(r), 3),
                              "row": letter, "col": c + 1, "strip": None, "net": None})
    for ref, net, y, n, c0 in pc.rail_rows():
        r = round((y - pc.GRID_Y0) / pc.PITCH)
        ids = []
        for i in range(n):
            c = c0 + i
            hid = f"{ref}.{c + 1}"
            ids.append(hid)
            holes.append({"id": hid, "label": _rail_label(free, net, r, c + 1), "kind": "rail",
                          "x": round(pc.col_x(c), 3), "y": round(y, 3), "row": None, "col": c + 1,
                          "strip": ref, "net": net})
        strips.append({"id": ref, "net": net, "holeIds": ids})
    for ref, net, c, r0, n in pc.bias_runs():
        ids = []
        for i in range(n):
            letter = _letter(free, r0 + i)
            hid = f"{ref}.{letter}"
            ids.append(hid)
            holes.append({"id": hid, "label": f"{net} column, row {letter}", "kind": "bias",
                          "x": round(pc.col_x(c), 3), "y": round(pc.row_y(r0 + i), 3), "row": letter,
                          "col": c + 1, "strip": ref, "net": net})
        strips.append({"id": ref, "net": net, "holeIds": ids})
    return holes, strips


# --- SECTION 3: the board export ----------------------------------------------------

def board_json(repo=REPO):
    """The card as the tool needs it: outline, holes, strips, the interface pads
    (the guest circuit's breakout) and the fixed parts."""
    pcb = os.path.join(repo, "peripherals", "dino_proto", "dino_proto.kicad_pcb")
    raw = read_board_pads(pcb)
    holes, strips = holes_json()
    pads = [{"id": f'{p["ref"]}.{p["pad"]}', "ref": p["ref"], "pin": p["pad"], "net": p["net"],
             "x": round(p["x"], 3), "y": round(p["y"], 3)}
            for p in raw if p["ref"] in INTERFACE_REFS]
    fixed = {}
    for p in raw:
        ref = p["ref"]
        if ref == pc.GRID_REF + "1" or ref.startswith("RB") or ref.startswith("LOGO"):
            continue
        f = fixed.setdefault(ref, {"ref": ref, "footprint": p["footprint"], "x": round(p["fp_x"], 3),
                                   "y": round(p["fp_y"], 3), "rot": round(p["fp_rot"], 3), "pads": []})
        f["pads"].append({"num": p["pad"], "net": p["net"], "x": round(p["x"], 3), "y": round(p["y"], 3)})
    fx = pc.finger_x(repo)
    return {"origin": [pc.BX, pc.BY], "pitch": pc.PITCH,
            "outline": [[round(a[0], 3), round(a[1], 3)] for a, _ in pc.outline(fx)],
            "holes": holes, "strips": strips,
            "pads": sorted(pads, key=lambda q: (q["ref"], int(q["pin"]))),
            "fixed": sorted(fixed.values(), key=lambda q: q["ref"])}


def main(argv):
    if argv[:1] == ["--dump-pads"]:
        return _dump_pads(argv[1], argv[2])
    if argv[:1] == ["--json"]:
        json.dump(board_json(), sys.stdout)
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
