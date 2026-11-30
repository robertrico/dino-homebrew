#!/usr/bin/env python3
"""The data side of the proto layout tool (docs/superpowers/specs/2026-11-29-
proto-layout-design.md, plan Tasks 1, 3, 8).

    python3 docs/notes/protosnap_gen.py --fixture      the committed test fixture
    python3 docs/notes/protosnap_gen.py --serve DIR    the tool, on localhost

One `project.json` for the browser from three sources, never retyped:
  * the card: its holes, rails and fixed parts from `proto_card_gen` and the
    generated `dino_proto.kicad_pcb` (read with KiCad's own python),
  * the guest circuit: a KiCad project's netlist,
  * the footprints the guest parts use, read from the stock `.kicad_mod` files.

Coordinates are card page millimetres, y down, exactly as the board file has
them; `origin` is the body's top-left.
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


# --- SECTION 4: footprints ----------------------------------------------------------
from kicad_netlist import tokenize, parse, children, child  # noqa: E402

RAILS = ("+5V", "GND", "+12V", "-12V", "+3.3V")
_HEIGHT = {"dip": 4.6, "header": 2.5, "disc": 6.0, "radial": 9.0, "axial": 2.5, "osc": 5.0, "dipsw": 6.0, "box": 5.0}


def _kind(name):
    n = name.split(":")[-1]
    if n.startswith("Oscillator_DIP"):
        return "osc"
    if n.startswith("DIP-") or n.startswith("SMDIP-"):
        return "dip"
    if n.startswith("SW_DIP"):
        return "dipsw"
    if n.startswith(("PinHeader", "PinSocket")):
        return "header"
    if n.startswith("C_Disc"):
        return "disc"
    if n.startswith(("CP_Radial", "C_Radial")):
        return "radial"
    if "Axial" in n:
        return "axial"
    return "box"


def _box_spec(warning, pads=()):
    return {"pads": list(pads), "court": [0.0, 0.0, 2.54, 2.54], "kind": "box", "height": _HEIGHT["box"],
            "warning": warning}


def _resolve_footprint(fp_id, repo=REPO):
    """The .kicad_mod for `Lib:Name`: KiCad's stock libraries, then the repo's."""
    lib, _, name = fp_id.partition(":")
    cands = [os.path.join(pc.STOCK_FP, lib + ".pretty", name + ".kicad_mod")]
    homes = [os.path.join(repo, d) for d in sorted(os.listdir(repo))]
    per = os.path.join(repo, "peripherals")
    if os.path.isdir(per):                                  # every peripheral card's project lives under peripherals/
        homes += [os.path.join(per, d) for d in sorted(os.listdir(per))]
    for home in homes:
        d = os.path.basename(home)
        cands.append(os.path.join(home, lib + ".pretty", name + ".kicad_mod"))
        cands.append(os.path.join(home, d + ".pretty", name + ".kicad_mod") if d == lib else "")
    return next((c for c in cands if c and os.path.isfile(c)), None)


def _num(tok, default=0.0):
    try:
        return float(tok)
    except (TypeError, ValueError):
        return default


def footprint_spec_from_text(fp_id, text):
    """{pads, court, kind, height, warning} from a .kicad_mod's text. Never raises."""
    try:
        tree = parse(tokenize(text))
        pads, pts = [], []
        for pad in children(tree, "pad"):
            if len(pad) < 3 or pad[2] != "thru_hole":
                continue
            at = child(pad, "at")
            drill = child(pad, "drill")
            d = next((_num(t) for t in (drill or [])[1:] if _num(t, None) is not None), 0.0) if drill else 0.0
            pads.append({"num": str(pad[1]), "x": round(_num(at[1]), 4), "y": round(_num(at[2]), 4),
                         "drill": d if d > 0 else 1.0})
        for item in tree[1:]:
            if isinstance(item, list) and item and str(item[0]).startswith("fp_"):
                layer = child(item, "layer")
                if layer and layer[1] == "F.CrtYd":
                    for key in ("start", "end", "center"):
                        v = child(item, key)
                        if v:
                            pts.append((_num(v[1]), _num(v[2])))
                    for pt in children(child(item, "pts") or [], "xy"):
                        pts.append((_num(pt[1]), _num(pt[2])))
    except Exception as e:      # a damaged library file must not take the tool down
        return _box_spec(f"could not read footprint {fp_id}: {e}")
    if not pads:
        return _box_spec(f"{fp_id} has no through-hole pads; shown as a box")
    xs = [p["x"] for p in pads]
    ys = [p["y"] for p in pads]
    court = ([min(x for x, _ in pts), min(y for _, y in pts), max(x for x, _ in pts), max(y for _, y in pts)]
             if pts else [min(xs) - 1.27, min(ys) - 1.27, max(xs) + 1.27, max(ys) + 1.27])
    kind = _kind(fp_id)
    return {"pads": pads, "court": [round(c, 4) for c in court], "kind": kind, "height": _HEIGHT[kind],
            "warning": None}


def footprint_spec(fp_id, repo=REPO):
    path = _resolve_footprint(fp_id, repo)
    if path is None:
        return _box_spec(f"footprint not found: {fp_id}")
    with open(path) as f:
        return footprint_spec_from_text(fp_id, f.read())


# --- SECTION 5: the guest circuit ---------------------------------------------------

def export_netlist(sch, out):
    """kicad-cli's netlist of a schematic; returns the path written."""
    subprocess.run([pc.KICAD_CLI, "sch", "export", "netlist", "--format", "kicadsexpr", "-o", out, sch],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return out


def _ref_key(ref):
    head = ref.rstrip("0123456789")
    tail = ref[len(head):]
    return (head, int(tail) if tail else 0, ref)


def _rail(name):
    n = name[1:] if name.startswith("/") else name
    return n if n in RAILS else None


def guest_json(net_path):
    """{parts, nets, proto} from a kicad-cli netlist. Unconnected pins have net None;
    PROTO1 (the card's interface symbol) is `proto`, not a part."""
    with open(net_path) as f:
        tree = parse(tokenize(f.read()))
    comps = {}
    for c in children(child(tree, "components"), "comp"):
        field = lambda name: (child(c, name) or ["", ""])[1]      # a part may lack a value or a footprint
        comps[field("ref")] = {"ref": field("ref"), "value": field("value"), "footprint": field("footprint")}
    pins, nets = {}, []
    for n in children(child(tree, "nets"), "net"):
        name = child(n, "name")[1]
        nodes = children(n, "node")
        if name.startswith("unconnected-("):
            for x in nodes:       # a pin KiCad lists on its own single-pin net: present, on no net
                fn, ty = child(x, "pinfunction"), child(x, "pintype")
                pins.setdefault(child(x, "ref")[1], []).append(
                    {"num": child(x, "pin")[1], "name": fn[1] if fn else "", "net": None, "type": ty[1] if ty else ""})
            continue
        members = []
        for x in nodes:
            ref, pin = child(x, "ref")[1], child(x, "pin")[1]
            fn, ty = child(x, "pinfunction"), child(x, "pintype")
            pins.setdefault(ref, []).append({"num": pin, "name": fn[1] if fn else "", "net": name,
                                             "type": ty[1] if ty else ""})
            members.append({"ref": ref, "pin": pin})
        nets.append({"name": name, "rail": _rail(name), "pins": sorted(members, key=lambda m: (_ref_key(m["ref"]), m["pin"]))})
    proto_fp = f"{pc.IFACE_LIB}:{pc.IFACE_FP}"
    proto = None
    parts = []
    for ref in sorted(comps, key=_ref_key):
        c = comps[ref]
        if c["footprint"] == proto_fp:
            proto = {"ref": ref, "pads": {p["num"]: p["net"] for p in pins.get(ref, [])}}
            continue
        c = dict(c)
        c["pins"] = sorted(pins.get(ref, []), key=lambda p: (len(p["num"]), p["num"]))
        parts.append(c)
    return {"parts": parts, "nets": sorted(nets, key=lambda q: q["name"]), "proto": proto}


def _find_schematic(guest_dir):
    found = sorted(f for f in os.listdir(guest_dir) if f.endswith(".kicad_sch"))
    if not found:
        raise FileNotFoundError(f"no .kicad_sch in {guest_dir}")
    own = os.path.basename(os.path.normpath(guest_dir)) + ".kicad_sch"
    return os.path.join(guest_dir, own if own in found else found[0])


def build_project(guest_dir, repo=REPO, net_path=None):
    """The whole `project.json`: the card, the guest circuit and every footprint either uses."""
    import tempfile
    sch = _find_schematic(guest_dir)
    with tempfile.TemporaryDirectory() as d:
        guest = guest_json(net_path or export_netlist(sch, os.path.join(d, "guest.net")))
    board = board_json(repo)
    fps = {p["footprint"] for p in guest["parts"]} | {f["footprint"] for f in board["fixed"]}
    return {"name": os.path.basename(os.path.normpath(guest_dir)), "board": board, "guest": guest,
            "footprints": {fp: footprint_spec(fp, repo) for fp in sorted(fps)}}


# The serial card as it would be built on the proto card: the card's own '244 (U4/U5), '245 (U3) and
# '138 (U1) replace U105, U102 and U101, and its pads are the card's interface. Net -> pad id.
# This is sample data for the tests and the fixture, never read for a real project.
SERIAL_BINDING = {"/SA0": "J6.5", "/SA1": "J6.6", "/SA2": "J6.7", "/~{SER_RD}": "J6.2", "/~{SER_WR}": "J6.3",
                  "/SER_MR": "J6.4", "/~{SER_SEL}": "JP3.1", "/SERDIR": "JP2.2",
                  **{f"/SD{i}": f"J5.{i + 1}" for i in range(8)}}
SERIAL_REPLACED = ("U101", "U102", "U105", "J2")


def serial_on_proto(project):
    """A copy of a serial-card project rebuilt as a guest on the proto card."""
    import copy
    p = copy.deepcopy(project)
    g = p["guest"]
    g["parts"] = [x for x in g["parts"] if x["ref"] not in SERIAL_REPLACED]
    nets = {}
    for n in g["nets"]:
        pins = [m for m in n["pins"] if m["ref"] not in SERIAL_REPLACED]
        if pins:
            nets[n["name"]] = dict(n, pins=pins)
    pads = {}
    for net, pad in SERIAL_BINDING.items():
        if net in nets:
            nets[net]["pins"].append({"ref": "PROTO1", "pin": pad})
            pads[pad] = net
    for rail in RAILS[:2]:                       # +5V and GND are on the card's rails
        if rail in nets:
            nets[rail]["pins"].append({"ref": "PROTO1", "pin": rail})
            pads[rail] = rail
    g["nets"] = sorted(nets.values(), key=lambda q: q["name"])
    for n in g["nets"]:
        n["pins"].sort(key=lambda m: (_ref_key(m["ref"]), m["pin"]))
    g["proto"] = {"ref": "PROTO1", "pads": pads}
    return p


FIXTURE = os.path.join(REPO, "protosnap", "test", "fixtures", "project.json")


def write_fixture(path=FIXTURE):
    """The committed fixture the JS and e2e tests run on (no KiCad needed): the serial card."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    proj = serial_on_proto(build_project(os.path.join(REPO, "protosnap", "test", "fixtures", "serial_card")))
    with open(path, "w") as f:
        json.dump(proj, f, sort_keys=True, separators=(",", ":"))
    return path


# --- SECTION 6: the server ----------------------------------------------------------
import http.server  # noqa: E402
import tempfile  # noqa: E402
import urllib.parse  # noqa: E402

WEB_ROOT = os.path.join(REPO, "protosnap")
ALLOWED_DIRS = ("src", "vendor", "assets")
ALLOWED_FILES = ("index.html", "style.css", "favicon.svg")
MAX_BODY = 5 * 1024 * 1024
DRAIN_CAP = 64 * 1024 * 1024
MIME = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8", ".json": "application/json", ".glb": "model/gltf-binary", ".stl": "model/stl",
        ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml"}


LAYOUT_NAME_RE = __import__("re").compile(r"^[A-Za-z0-9][A-Za-z0-9 _.\-]{0,59}$")


def valid_layout_name(name):
    """A layout name becomes a file name, so it is plain: letters, digits, space, _ . -, 60 at most, no '..',
    nothing that starts with a dot, no trailing space or dot."""
    return (isinstance(name, str) and bool(LAYOUT_NAME_RE.match(name)) and ".." not in name
            and not name.endswith((" ", ".")))


def layouts_dir(layout_path):
    return os.path.join(os.path.dirname(os.path.abspath(layout_path)), "layouts")


def find_layout_file(layout_path, name):
    """The existing snapshot file for a name, matched without regard to case (macOS file systems do), or None."""
    d = layouts_dir(layout_path)
    if not os.path.isdir(d):
        return None
    for f in os.listdir(d):
        if f.lower() == f"{name}.json".lower():
            return os.path.join(d, f)
    return None


HISTORY_MIN_GAP = 30        # seconds between kept versions of one file, unless the new one is smaller
HISTORY_KEEP = 300          # versions kept per file


def history_dir(layout_path):
    return os.path.join(layouts_dir(layout_path), ".history")


def _items(doc):
    try:
        return len(doc.get("parts") or {}) + len(doc.get("wires") or []) + len(doc.get("jumpers") or [])
    except AttributeError:
        return 0


def _history_files(layout_path, stem=None):
    d = history_dir(layout_path)
    if not os.path.isdir(d):
        return []
    out = sorted(f for f in os.listdir(d) if f.endswith(".json") and not f.startswith("."))
    return [f for f in out if f.rpartition("--")[0] == stem] if stem is not None else out


def keep_copy(layout_path, src, stem, force=False, new_doc=None):
    """Keep what is about to be overwritten or deleted. A smaller replacement (an empty layout over a full one)
    is always kept; otherwise at most one version per HISTORY_MIN_GAP seconds, newest HISTORY_KEEP."""
    if not os.path.exists(src):
        return
    with open(src, "rb") as f:
        raw = f.read()
    if new_doc is not None:
        try:
            if json.loads(raw) == new_doc:
                return                                              # nothing changes: nothing to keep
        except ValueError:
            pass
    try:
        if _items(json.loads(raw)) == 0:
            return                                                  # an empty layout is never worth restoring
    except ValueError:
        pass
    shrink = False
    if new_doc is not None:
        try:
            shrink = _items(new_doc) < _items(json.loads(raw))
        except ValueError:
            shrink = False
    mine = _history_files(layout_path, stem)
    d = history_dir(layout_path)
    recent = os.path.getmtime(os.path.join(d, mine[-1])) if mine else None
    import time as _t
    if not (force or shrink or recent is None or _t.time() - recent >= HISTORY_MIN_GAP):
        return
    os.makedirs(d, exist_ok=True)
    dst = os.path.join(d, f"{stem}--{_t.time_ns():020d}.json")
    with open(dst, "wb") as f:
        f.write(raw)
    for old in _history_files(layout_path, stem)[:-HISTORY_KEEP]:
        os.remove(os.path.join(d, old))


def list_history(layout_path):
    d, out = history_dir(layout_path), []
    for f in sorted(_history_files(layout_path), key=lambda n: n.rpartition("--")[2], reverse=True):      # newest first across files
        full = os.path.join(d, f)
        entry = {"file": f, "stem": f.rpartition("--")[0], "mtime": os.path.getmtime(full)}
        try:
            with open(full) as fh:
                doc = json.load(fh)
            entry.update(parts=len(doc.get("parts") or {}), wires=len(doc.get("wires") or []), jumpers=len(doc.get("jumpers") or []))
        except (ValueError, AttributeError):
            entry["broken"] = True
        out.append(entry)
    return out


HISTORY_FILE_RE = __import__("re").compile(r"^[A-Za-z0-9][A-Za-z0-9 _.\-]{0,230}\.json$")


def write_json_atomic(dst, doc):
    tmp = f"{dst}.tmp-{os.getpid()}-{threading_ident()}"
    try:
        with open(tmp, "w") as f:
            json.dump(doc, f, indent=1, sort_keys=True)
            f.write("\n")
        os.replace(tmp, dst)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def save_snapshot(layout_path, name, doc):
    d = layouts_dir(layout_path)
    os.makedirs(d, exist_ok=True)
    dst = find_layout_file(layout_path, name) or os.path.join(d, f"{name}.json")
    keep_copy(layout_path, dst, name, new_doc=doc)
    write_json_atomic(dst, doc)


def list_layouts(layout_path):
    out, d = [], layouts_dir(layout_path)
    if os.path.isdir(d):
        for f in os.listdir(d):
            name = f[:-5]
            if not f.endswith(".json") or not valid_layout_name(name):
                continue
            full = os.path.join(d, f)
            entry = {"name": name, "mtime": os.path.getmtime(full)}
            try:
                with open(full) as fh:
                    doc = json.load(fh)
                entry.update(parts=len(doc.get("parts") or {}), wires=len(doc.get("wires") or []), jumpers=len(doc.get("jumpers") or []))
            except (ValueError, AttributeError):
                entry["broken"] = True
            out.append(entry)
    out.sort(key=lambda e: (-e["mtime"], e["name"].lower()))
    active = None
    try:
        with open(layout_path) as fh:
            n = json.load(fh).get("layoutName")
        active = n if valid_layout_name(n) else None
    except (OSError, ValueError, AttributeError):
        pass
    return {"layouts": out, "active": active}


DESIGN_NAME_RE = __import__("re").compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$")
PROJECT_PREFIX = "dino_proto_"


def _uses_proto_card(path):
    """A guest design is a KiCad project whose schematic has the DINO Proto card's interface symbol in it."""
    try:
        for f in os.listdir(path):
            if f.endswith(".kicad_pro"):
                break
        else:
            return False
        for f in os.listdir(path):
            if f.endswith(".kicad_sch"):
                with open(os.path.join(path, f), errors="replace") as fh:
                    if "DINO_PROTO" in fh.read():
                        return True
    except OSError:
        pass
    return False


def pick_kicad_project(start):
    """Show the system's file dialog (on this machine: the server and the browser are the same computer) and
    return the chosen path, or None if it was cancelled."""
    import shutil
    import subprocess
    if sys.platform == "darwin":
        script = ('on run argv\n set d to POSIX file (item 1 of argv)\n'
                  ' POSIX path of (choose file with prompt "Open a KiCad project (.kicad_pro)" default location d)\nend run')
        r = subprocess.run(["osascript", "-e", script, start], capture_output=True, text=True)
        if r.returncode == 0:
            return r.stdout.strip() or None
        if "-128" in r.stderr or "canceled" in r.stderr.lower():
            return None
        raise RuntimeError(r.stderr.strip() or "the file dialog failed")
    if shutil.which("zenity"):
        r = subprocess.run(["zenity", "--file-selection", "--title=Open a KiCad project", f"--filename={start}/", "--file-filter=*.kicad_pro"],
                           capture_output=True, text=True)
        return r.stdout.strip() or None
    raise RuntimeError("no file dialog is available here; start ProtoSnap with: make protosnap PROTOSNAP_GUEST=<project folder>")


class _Handler(http.server.BaseHTTPRequestHandler):
    server_version = "ProtoSnap"
    timeout = 15          # a client that stalls mid-request is let go, not kept as a thread forever

    def log_message(self, fmt, *args):
        if getattr(self.server, "verbose", False):
            super().log_message(fmt, *args)

    def _send(self, status, body=b"", ctype="application/json", extra=None):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _json(self, status, obj):
        self._send(status, json.dumps(obj).encode())

    def _host_ok(self):
        port = self.server.server_address[1]
        return self.headers.get("Host", "").lower() in (f"127.0.0.1:{port}", f"localhost:{port}")

    # ---- GET
    def do_GET(self):
        if not self._host_ok():
            return self._json(403, {"error": "bad host"})
        path = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
        if path == "/api/project":
            return self._project()
        if path == "/api/layout":
            return self._get_layout()
        if path == "/api/layouts":
            return self._json(200, list_layouts(self.server.layout_path))
        if path.startswith("/api/layouts/"):
            return self._get_snapshot(path[len("/api/layouts/"):])
        if path == "/api/history":
            return self._json(200, {"history": list_history(self.server.layout_path)})
        if path.startswith("/api/history/"):
            return self._get_history(path[len("/api/history/"):])
        return self._static(path)

    def _get_history(self, name):
        if not HISTORY_FILE_RE.match(name) or ".." in name:
            return self._json(400, {"error": "bad history file name"})
        full = os.path.join(history_dir(self.server.layout_path), name)
        if not os.path.isfile(full):
            return self._json(404, {"error": "no such history file"})
        try:
            with open(full) as fh:
                return self._send(200, json.dumps(json.load(fh)).encode())
        except ValueError:
            return self._json(500, {"error": "that history file is not valid JSON"})

    def _get_snapshot(self, name):
        if not valid_layout_name(name):
            return self._json(400, {"error": "bad layout name"})
        f = find_layout_file(self.server.layout_path, name)
        if not f:
            return self._json(404, {"error": "no such layout"})
        try:
            with open(f) as fh:
                return self._send(200, json.dumps(json.load(fh)).encode())
        except ValueError:
            return self._json(500, {"error": "that layout file is not valid JSON"})

    def _project(self):
        try:
            if self.server.fixture:
                with open(self.server.fixture) as f:
                    return self._send(200, f.read().encode())
            return self._json(200, build_project(self.server.guest_dir))
        except Exception as e:      # a broken netlist is a message on the page, not a dead server
            return self._json(500, {"error": f"{type(e).__name__}: {e}"})

    def _get_layout(self):
        path = self.server.layout_path
        if not os.path.exists(path):
            return self._json(404, {"error": "no layout saved yet"})
        try:
            with open(path) as f:
                return self._send(200, json.dumps(json.load(f)).encode())
        except ValueError:
            return self._json(500, {"error": "layout.json is not valid JSON"})

    def _static(self, path):
        if "\x00" in path or "\\" in path:
            return self._json(404, {"error": "not found"})
        parts = [q for q in path.split("/") if q]
        if not parts:
            parts = ["index.html"]
        if ".." in parts or (parts[0] not in ALLOWED_DIRS and not (len(parts) == 1 and parts[0] in ALLOWED_FILES)):
            return self._json(404, {"error": "not found"})
        root = os.path.realpath(self.server.web_root)
        target = os.path.realpath(os.path.join(root, *parts))
        if not target.startswith(root + os.sep) or not os.path.isfile(target):
            return self._json(404, {"error": "not found"})
        with open(target, "rb") as f:
            body = f.read()
        return self._send(200, body, MIME.get(os.path.splitext(target)[1].lower(), "application/octet-stream"))

    # ---- POST
    def _read_doc(self):
        """The JSON object in the request body, or None after sending the error."""
        if not self.headers.get("Content-Type", "").startswith("application/json"):
            self._json(415, {"error": "application/json only"})
            return None
        try:
            n = int(self.headers.get("Content-Length", ""))
        except ValueError:
            self._json(411, {"error": "Content-Length required"})
            return None
        if n < 0:
            self._json(400, {"error": "bad length"})
            return None
        if n > MAX_BODY:
            left = min(n, DRAIN_CAP)
            while left > 0:                         # read it out so the client gets our answer, not a reset
                chunk = self.rfile.read(min(65536, left))
                if not chunk:
                    break
                left -= len(chunk)
            self._json(413, {"error": "layout too large"})
            return None
        raw = self.rfile.read(n)
        try:
            doc = json.loads(raw)
        except ValueError:
            self._json(400, {"error": "not JSON"})
            return None
        if not isinstance(doc, dict):
            self._json(400, {"error": "a layout is a JSON object"})
            return None
        return doc

    def do_POST(self):
        if not self._host_ok() or self.headers.get("X-ProtoSnap") != "1":
            return self._json(403, {"error": "forbidden"})
        path = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
        if path == "/api/layout":
            doc = self._read_doc()
            if doc is None:
                return
            keep_copy(self.server.layout_path, self.server.layout_path, "layout", new_doc=doc)
            write_json_atomic(self.server.layout_path, doc)
            if valid_layout_name(doc.get("layoutName")):            # a named layout is also kept as its own snapshot
                save_snapshot(self.server.layout_path, doc["layoutName"], doc)
            return self._json(200, {"ok": True})
        if path in ("/api/open-file", "/api/new-design"):
            return self._designs(path)
        if path.startswith("/api/layouts/"):
            name = path[len("/api/layouts/"):]
            if not valid_layout_name(name):
                return self._json(400, {"error": "bad layout name"})
            doc = self._read_doc()
            if doc is None:
                return
            save_snapshot(self.server.layout_path, name, dict(doc, layoutName=name))
            return self._json(200, {"ok": True})
        return self._json(405, {"error": "method not allowed"})

    def _designs(self, path):
        doc = self._read_doc()
        if doc is None:
            return
        if self.server.fixture:
            return self._json(400, {"error": "this server shows one fixed design"})
        repo = self.server.repo
        per = os.path.join(repo, "peripherals")                      # designs live together, one folder each
        if path == "/api/open-file":
            # the page never says which file: the dialog does, so there is no path from the page to be wrong about
            try:
                chosen = self.server.picker(os.path.dirname(os.path.normpath(self.server.guest_dir)) if self.server.guest_dir else repo)
            except Exception as e:                   # no display, no dialog tool: a message on the page, not a dead server
                return self._json(500, {"error": f"{type(e).__name__}: {e}"})
            if not chosen:
                return self._json(200, {"cancelled": True})
            if not isinstance(chosen, str) or not chosen.lower().endswith(".kicad_pro") or not os.path.isfile(chosen):
                return self._json(400, {"error": "choose a KiCad project file (.kicad_pro)"})
            d = os.path.dirname(os.path.abspath(chosen))
            if not _uses_proto_card(d):
                return self._json(400, {"error": "that KiCad project has no DINO Proto card in it (no PROTO1). Start one from New..., or add the dino_proto_interface symbol DINO_PROTO to the schematic."})
            self.server.guest_dir = d
            self.server.layout_path = os.path.join(d, "layout.json")
            return self._json(200, {"ok": True, "dir": os.path.basename(d), "path": d})
        name = doc.get("name")
        d = name if isinstance(name, str) and name.startswith(PROJECT_PREFIX) else PROJECT_PREFIX + name if isinstance(name, str) else None
        if d is None or not DESIGN_NAME_RE.match(name) or len(d) <= len(PROJECT_PREFIX) or not DESIGN_NAME_RE.match(d):
            return self._json(400, {"error": "use letters, digits, _ and - (40 at most, starting with a letter or digit)"})
        if os.path.exists(os.path.join(per, d)):
            return self._json(409, {"error": f"{d} already exists"})
        os.makedirs(per, exist_ok=True)
        pc.write_guest_project(per, d)
        self.server.guest_dir = os.path.join(per, d)                       # a new design is opened as it is made
        self.server.layout_path = os.path.join(per, d, "layout.json")
        return self._json(200, {"ok": True, "dir": d})

    def do_DELETE(self):
        path = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
        if not path.startswith("/api/layouts/"):
            return self._json(405, {"error": "method not allowed"})
        if not self._host_ok() or self.headers.get("X-ProtoSnap") != "1":
            return self._json(403, {"error": "forbidden"})
        name = path[len("/api/layouts/"):]
        if not valid_layout_name(name):
            return self._json(400, {"error": "bad layout name"})
        f = find_layout_file(self.server.layout_path, name)
        if not f:
            return self._json(404, {"error": "no such layout"})
        keep_copy(self.server.layout_path, f, f"{name}-deleted", force=True)
        os.remove(f)
        return self._json(200, {"ok": True})

    def _no(self):
        self._json(405, {"error": "method not allowed"})
    do_PUT = do_PATCH = _no


def threading_ident():
    import threading
    return threading.get_ident()


def make_server(web_root=WEB_ROOT, guest_dir=None, layout_path=None, fixture=None, port=8765, verbose=False, repo=REPO):
    """A server on 127.0.0.1: the page and its modules, /api/project, /api/layout."""
    if layout_path is None:
        if guest_dir is None:
            raise ValueError("give a guest_dir or a layout_path")
        layout_path = os.path.join(guest_dir, "layout.json")
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), _Handler)
    srv.daemon_threads = True
    srv.web_root, srv.guest_dir, srv.layout_path, srv.fixture, srv.verbose, srv.repo = web_root, guest_dir, layout_path, fixture, verbose, repo
    srv.picker = pick_kicad_project
    return srv


def _serve(argv):
    port = int(argv[argv.index("--port") + 1]) if "--port" in argv else 8765
    layout = argv[argv.index("--layout") + 1] if "--layout" in argv else None
    if argv[0] == "--serve-fixture":
        srv = make_server(layout_path=layout or os.path.join(tempfile.gettempdir(), "protosnap_layout.json"), fixture=FIXTURE, port=port)
    else:
        srv = make_server(guest_dir=os.path.abspath(argv[1]), layout_path=layout, port=port)
    print(f"ProtoSnap on http://127.0.0.1:{srv.server_address[1]}/  (layout: {srv.layout_path})", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


def main(argv):
    if argv[:1] == ["--dump-pads"]:
        return _dump_pads(argv[1], argv[2])
    if argv[:1] in (["--serve-fixture"],) or (argv[:1] == ["--serve"] and len(argv) > 1):
        return _serve(argv)
    if argv[:1] == ["--fixture"]:
        print("wrote", write_fixture())
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
