#!/usr/bin/env python3
"""bus_gen.py: the peripheral bus, drawn. PERIPHERAL_BUS.md sections 1-3.

  * `dino_bus/`           generated library: the 50-pin symbol (socket and
                          edge flavours) and two footprints
  * core                  `peripheral_bus.kicad_sch`: J1-J8 sockets, one
                          '04 section for CLK_B; `input.kicad_sch` leaves;
                          `input_output.kicad_sch` -> `front_panel.kicad_sch`
  * `peripherals/dino_io/` card zero, its own project, the old Input sheet
                          plus edge connector J1

The proof is electrical: core and card netlists, joined through the slot-0
pin numbers, must partition every pre-existing pin exactly as the core's
netlist did before the split. Nothing else counts.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

from repo_paths import NOTES as HERE  # docs/notes: the generators the tests exercise
sys.path.insert(0, HERE)
import bus_gen as bg  # noqa: E402
import footprint_gen as fg  # noqa: E402
from kicad_netlist import tokenize, parse, children, child  # noqa: E402

REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
CORE = os.path.join(REPO, "dino_v0_0_2")
KICAD_CLI = "/Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli"
HAVE_KICAD = os.path.exists(KICAD_CLI)


def copy_repo(dst):
    """Enough of the repo for the generators: the core project and, if the
    split already happened on disk, the card and the library."""
    shutil.copytree(CORE, os.path.join(dst, "dino_v0_0_2"),
                    ignore=shutil.ignore_patterns("*-backups", "_autosave-*", "*.lck"))
    for src, d in (("peripherals/dino_io", "peripherals/dino_io"), ("dino_bus", "dino_bus"), ("peripherals/dino_proto", "peripherals/dino_proto")):
        if os.path.exists(os.path.join(REPO, src)):
            shutil.copytree(os.path.join(REPO, src), os.path.join(dst, d),
                            ignore=shutil.ignore_patterns("*-backups", "_autosave-*", "*.lck"))


def netlist(proj, name):
    out = os.path.join(proj, "x.net")
    subprocess.run([KICAD_CLI, "sch", "export", "netlist", "--format", "kicadsexpr",
                    "-o", out, os.path.join(proj, name + ".kicad_sch")],
                   check=True, capture_output=True)
    with open(out) as f:
        tree = parse(tokenize(f.read()))
    return {child(n, "name")[1]: {(child(x, "ref")[1], child(x, "pin")[1])
                                  for x in children(n, "node")}
            for n in children(child(tree, "nets"), "net")}


def erc(proj, name):
    out = os.path.join(proj, "erc.json")
    subprocess.run([KICAD_CLI, "sch", "erc", "--format", "json", "-o", out,
                    os.path.join(proj, name + ".kicad_sch")], capture_output=True)
    with open(out) as f:
        rep = json.load(f)
    return [(v["severity"], v["type"], [i["description"] for i in v["items"]])
            for s in rep["sheets"] for v in s["violations"]]



class TestTable(unittest.TestCase):
    def test_fifty_pins_numbered_once(self):
        self.assertEqual([p for p, _, _ in bg.BUS], list(range(1, 51)))

    def test_grounds_bracket_both_buses(self):
        by = {p: n for p, n, _ in bg.BUS}
        self.assertEqual({p for p, n, _ in bg.BUS if n == "GND"}, {7, 16, 17, 26, 44, 50})
        self.assertEqual((by[7], by[8], by[15], by[16]), ("GND", "W0", "W7", "GND"))
        self.assertEqual((by[26], by[28], by[43], by[44]), ("GND", "M0", "M15", "GND"))

    def test_signal_names_are_spelled_as_the_core_spells_them(self):
        core = set()
        for f in fg.sheets(CORE):
            core |= bg.label_names(f)
        for _, n, kind in bg.BUS:
            if kind == "signal" and n != "CLK_B":
                self.assertIn(n, core, n)

    def test_the_agreed_pins(self):
        by = {p: n for p, n, _ in bg.BUS}
        self.assertEqual(by[3], "~{IO_SEL}")
        # CLK_B at the row end (Rico 2026-10-29): mid-row pin 17 forced every
        # slot-to-slot hop round the other row's end at CLK clearance (~510 mm);
        # pin 1 runs straight down the slot column, +5V beside, GND across.
        self.assertEqual((by[1], by[2], by[26]), ("CLK_B", "+5V", "GND"))
        self.assertEqual(by[17], "GND")
        self.assertEqual([by[p] for p in range(8, 16)], [f"W{i}" for i in range(8)])
        self.assertEqual([by[p] for p in range(28, 44)], [f"M{i}" for i in range(16)])
        self.assertEqual((by[45], by[46], by[47], by[48]), ("+12V", "-12V", "spare", "+3.3V"))


class TestLibrary(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        bg.write_library(self.tmp)

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def test_symbols_carry_all_fifty_pins_named_by_signal(self):
        with open(os.path.join(self.tmp, "dino_bus", "dino_bus.kicad_sym")) as f:
            tree = parse(tokenize(f.read()))
        names = {s[1] for s in children(tree, "symbol")}
        self.assertEqual(names, {"DINO_BUS_SOCKET", "DINO_BUS_EDGE"})
        for s in children(tree, "symbol"):
            pins = {child(p, "number")[1]: child(p, "name")[1]
                    for sub in children(s, "symbol") for p in children(sub, "pin")}
            self.assertEqual(pins, {str(p): n for p, n, _ in bg.BUS})

    def test_footprints_have_fifty_pads_and_a_courtyard(self):
        for name in ("EdgeFingers_2x25_P2.54mm", "EdgeSocket_2x25_P2.54mm_THT"):
            path = os.path.join(self.tmp, "dino_bus", "dino_bus.pretty", name + ".kicad_mod")
            with open(path) as f:
                tree = parse(tokenize(f.read()))
            self.assertEqual({p[1] for p in children(tree, "pad")}, {str(i) for i in range(1, 51)})
            self.assertTrue(any(child(n, "layer") and child(n, "layer")[1] == "F.CrtYd"
                                for n in tree if isinstance(n, list) and str(n[0]).startswith("fp_")))

    def test_socket_matches_sullins_ebc25dcwn(self):
        # Sullins catalog p.54-55 (.100 HP DS WW RA CE): 2x25, .100 pitch,
        # .200 row to row; CW tail fits min hole .035 (0.89), CS fits .040
        # (1.02): drill 1.1 takes either. Insulator C = 70.10 mm (no ears).
        path = os.path.join(self.tmp, "dino_bus", "dino_bus.pretty",
                            "EdgeSocket_2x25_P2.54mm_THT.kicad_mod")
        with open(path) as f:
            src = f.read()
        tree = parse(tokenize(src))
        pads = {p[1]: p for p in children(tree, "pad")}
        at = lambda n: tuple(float(v) for v in child(pads[n], "at")[1:3])
        self.assertAlmostEqual(at("26")[1] - at("1")[1], 5.08)        # row to row
        self.assertAlmostEqual(at("2")[0] - at("1")[0], 2.54)         # pitch
        self.assertEqual(at("1")[0], at("26")[0])                     # n opposite n+25
        for p in pads.values():
            self.assertAlmostEqual(float(child(p, "drill")[1]), 1.1)
            self.assertAlmostEqual(float(child(p, "size")[1]), 1.7)
        crt = [n for n in tree if isinstance(n, list) and n[0] == "fp_rect"
               and child(n, "layer")[1] == "F.CrtYd"][0]
        x0, x1 = float(child(crt, "start")[1]), float(child(crt, "end")[1])
        self.assertGreaterEqual(x1 - x0, 70.10)
        self.assertIn("EBC25DCWN", src)
        self.assertNotIn("PLACEHOLDER", src)
        # the socket is unkeyed and a reversed card shorts +5V: silk outline
        # plus a pin-1 mark outside the outline at pin 1's end (Rico 2026-10-29)
        silk = [n for n in tree if isinstance(n, list) and str(n[0]).startswith("fp_")
                and child(n, "layer") and child(n, "layer")[1] == "F.SilkS"]
        rects = [n for n in silk if n[0] == "fp_rect"]
        self.assertEqual(len(rects), 1)
        sx0 = float(child(rects[0], "start")[1])
        sy0 = float(child(rects[0], "start")[2])
        self.assertLess(sx0, at("1")[0] - 1.7)                        # outline clears pin 1
        marks = [n for n in silk if n[0] == "fp_poly"]
        self.assertEqual(len(marks), 1)
        xs = [float(p[1]) for p in children(child(marks[0], "pts"), "xy")]
        ys = [float(p[2]) for p in children(child(marks[0], "pts"), "xy")]
        self.assertLess(max(ys), sy0)                                 # above the outline...
        self.assertLess(abs(sum(xs) / len(xs) - at("1")[0]), 1.5)    # ...over pin 1
        # Rico's Sullins STEP (inch, Y up, top of insulator at y=0): stood up
        # about X and lifted by the insulator height so it sits on the board.
        model = child(tree, "model")
        self.assertTrue(model and model[1].endswith("dino_bus.3dshapes/EBC25DCWN_color.step"))
        self.assertEqual([float(v) for v in child(child(model, "offset"), "xyz")[1:]], [0.0, 0.0, 15.49])
        self.assertEqual([float(v) for v in child(child(model, "rotate"), "xyz")[1:]], [-90.0, 0.0, 0.0])


if __name__ == "__main__":
    unittest.main()
