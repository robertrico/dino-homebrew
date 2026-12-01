#!/usr/bin/env python3
"""proto_card_gen.py: `peripherals/dino_proto/`, the prototype slot card.
.git/sdd/PROTO_CARD.md, 2026-11-01.

The card is generated from `bus_gen.BUS` the way card zero was. The proof
is electrical and geometric: kicad-cli's netlist of the generated
schematic carries the bus by name on J1 and 1:1 on J2, the '138 is wired
as the serial card's U101, the shunt selector cannot join two '138
outputs, the strobes come off the '32, and the board outline obeys
Rico's 20 mm overhang cap against the Rev 1.0 mainboard file.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

from repo_paths import NOTES as HERE  # docs/notes: the generators the tests exercise
sys.path.insert(0, HERE)
import bus_gen as bg  # noqa: E402
import proto_card_gen as pc  # noqa: E402
from kicad_netlist import tokenize, parse, children, child  # noqa: E402

REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
KICAD_CLI = "/Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli"
HAVE_KICAD = os.path.exists(KICAD_CLI)

# '32 gates: (in, in, out)
OR_GATES = [("1", "2", "3"), ("4", "5", "6"), ("9", "10", "8"), ("12", "13", "11")]
# '138 outputs O0..O7 by pin, KiCad's 74LS138 symbol
O_PINS = ["15", "14", "13", "12", "11", "10", "9", "7"]
# '244: input pin -> its output pin
PAIR_244 = {"2": "18", "4": "16", "6": "14", "8": "12", "11": "9", "13": "7", "15": "5", "17": "3"}


def netlist(proj):
    out = os.path.join(proj, "x.net")
    subprocess.run([KICAD_CLI, "sch", "export", "netlist", "--format", "kicadsexpr",
                    "-o", out, os.path.join(proj, pc.PROJECT + ".kicad_sch")],
                   check=True, capture_output=True)
    with open(out) as f:
        tree = parse(tokenize(f.read()))
    return {child(n, "name")[1]: {(child(x, "ref")[1], child(x, "pin")[1])
                                  for x in children(n, "node")}
            for n in children(child(tree, "nets"), "net")}


def erc(proj):
    out = os.path.join(proj, "erc.json")
    subprocess.run([KICAD_CLI, "sch", "erc", "--format", "json", "-o", out,
                    os.path.join(proj, pc.PROJECT + ".kicad_sch")], capture_output=True)
    with open(out) as f:
        rep = json.load(f)
    return [(v["severity"], v["type"], [i["description"] for i in v["items"]])
            for s in rep["sheets"] for v in s["violations"]]


def drc(proj, everything=False):
    """(violations, unconnected): errors only, or with `everything` every
    severity plus schematic parity (the routed board on disk is held to
    that: nothing at all)."""
    out = os.path.join(proj, "drc.json")
    sev = ["--schematic-parity"] if everything else ["--severity-error"]
    subprocess.run([KICAD_CLI, "pcb", "drc", "--format", "json", *sev,
                    "-o", out, os.path.join(proj, pc.PROJECT + ".kicad_pcb")],
                   capture_output=True)
    with open(out) as f:
        rep = json.load(f)
    viol = [(v["severity"], v["type"], [i["description"] for i in v["items"]]) for v in rep["violations"]]
    viol += [("parity", v["type"], [i["description"] for i in v["items"]]) for v in rep.get("schematic_parity", [])]
    return viol, rep["unconnected_items"]


def net_of(nets, ref, pin):
    for name, nodes in nets.items():
        if (ref, pin) in nodes:
            return name
    return None


@unittest.skipUnless(HAVE_KICAD, "kicad-cli")
class TestCard(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp()
        shutil.copytree(os.path.join(REPO, "dino_bus"), os.path.join(cls.tmp, "dino_bus"))
        cls.per = os.path.join(cls.tmp, "peripherals")            # where cards live: its ../../dino_bus is the copy above
        pc.write(cls.per)
        cls.proj = os.path.join(cls.per, pc.PROJECT)
        cls.nets = netlist(cls.proj)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp)

    # --- the edge and the breakout ---------------------------------------
    def test_j1_carries_every_bus_signal_by_name(self):
        for pin, name, kind in bg.BUS:
            if kind == "spare":
                continue
            self.assertEqual(net_of(self.nets, "J1", str(pin)), name, f"J1 pin {pin}")

    def test_j2_is_the_edge_one_to_one(self):
        for pin, _, _ in bg.BUS:
            a, b = net_of(self.nets, "J1", str(pin)), net_of(self.nets, "J2", str(pin))
            self.assertIsNotNone(a, f"J1 pin {pin} floating")
            self.assertEqual(a, b, f"pin {pin}: J1 on {a}, J2 on {b}")

    def test_spare_pins_reach_only_the_breakout(self):
        for pin, name, kind in bg.BUS:
            if kind != "spare":
                continue
            nodes = self.nets[net_of(self.nets, "J1", str(pin))]
            self.assertEqual(nodes, {("J1", str(pin)), ("J2", str(pin))}, f"pin {pin}")

    # --- the decoder, as the serial card's U101 -----------------------------
    def test_u1_is_wired_like_the_serial_cards_u101(self):
        want = {"1": "M11", "2": "M12", "3": "M13", "4": "~{IO_SEL}",
                "5": "GND", "6": "+5V", "8": "GND", "16": "+5V"}
        for pin, name in want.items():
            self.assertEqual(net_of(self.nets, "U1", pin), name, f"U1 pin {pin}")

    def test_u1_decouples_on_c1(self):
        self.assertEqual({net_of(self.nets, "C1", "1"), net_of(self.nets, "C1", "2")},
                         {"+5V", "GND"})

    # --- the shunt selector -------------------------------------------------
    def test_each_138_output_reaches_its_own_jp1_column(self):
        for n, pin in enumerate(O_PINS):
            net = net_of(self.nets, "U1", pin)
            self.assertEqual(net, f"O{n}", f"U1 pin {pin}")
            self.assertIn(("JP1", str(2 * n + 1)), self.nets[net], f"O{n} -> JP1 row A")

    def test_no_two_138_outputs_share_a_net(self):
        nets = [net_of(self.nets, "U1", p) for p in O_PINS]
        self.assertEqual(len(set(nets)), 8)
        for n in nets:
            self.assertEqual(sum(1 for r, p in self.nets[n] if r == "U1"), 1, n)

    def test_jp1_row_b_is_card_sel_with_its_pull_up(self):
        sel = self.nets["~{CARD_SEL}"]
        for n in range(8):
            self.assertIn(("JP1", str(2 * n + 2)), sel, f"JP1 column {n} row B")
        r1 = [p for r, p in sel if r == "R1"]
        self.assertEqual(len(r1), 1, "R1 on ~{CARD_SEL} once")
        other = "2" if r1[0] == "1" else "1"
        self.assertEqual(net_of(self.nets, "R1", other), "+5V")

    # --- the strobes --------------------------------------------------------
    def _gate_of(self, out_net):
        outs = [p for r, p in self.nets[out_net] if r == "U2"]
        self.assertEqual(len(outs), 1, out_net)
        for a, b, y in OR_GATES:
            if y == outs[0]:
                return a, b
        self.fail(f"{out_net}: U2 pin {outs[0]} is not a '32 output")

    def test_card_rd_is_card_sel_or_buffered_rd(self):
        a, b = self._gate_of("~{CARD_RD}")
        self.assertEqual({net_of(self.nets, "U2", a), net_of(self.nets, "U2", b)},
                         {"~{CARD_SEL}", "~{B_RD}"})

    def test_card_wr_is_card_sel_or_buffered_wr(self):
        a, b = self._gate_of("~{CARD_WR}")
        self.assertEqual({net_of(self.nets, "U2", a), net_of(self.nets, "U2", b)},
                         {"~{CARD_SEL}", "~{B_WR}"})

    def test_spare_32_gates_are_bare_pads_on_j4(self):
        """Rico, 2026-11-28: no parking resistors; each spare gate's three
        pins come out on J4 and nowhere else."""
        used = {self._gate_of("~{CARD_RD}"), self._gate_of("~{CARD_WR}")}
        spare = [g for g in OR_GATES if (g[0], g[1]) not in used]
        self.assertEqual(len(spare), 2)
        j4 = set()
        for gate in spare:
            for pin in gate:
                nodes = self.nets[net_of(self.nets, "U2", pin)]
                others = nodes - {("U2", pin)}
                self.assertEqual(len(others), 1, f"U2 pin {pin}: {nodes}")
                self.assertEqual(next(iter(others))[0], "J4", f"U2 pin {pin}")
                j4 |= others
        self.assertEqual(len(j4), 6)
        refs = {r for nodes in self.nets.values() for r, _ in nodes}
        self.assertFalse({"R2", "R3"} & refs)

    # --- the buffers (2026-11-28: the '244 at the UART, carried here) -------
    def test_244_enables_are_grounded(self):
        """Hard straps, the state the 11-28 counts were taken in. Rico,
        2026-11-29: "hard wire is not spare open": a strap gets no pad."""
        for u in ("U4", "U5"):
            for pin in ("1", "19", "10"):
                self.assertEqual(net_of(self.nets, u, pin), "GND", f"{u} pin {pin}")
            self.assertEqual(net_of(self.nets, u, "20"), "+5V", u)

    def test_every_signal_pin_of_every_socket_reaches_a_pad(self):
        """Rico, 2026-11-29: every pin comes out, spare gates and the spare
        buffer included. No signal pin ends on its chip: each is on a
        connector (the edge breakout J2, a pad row, a header) as well. Pins
        strapped to a rail (the enables) are straps, not spares."""
        chips = {"U1": 16, "U2": 14, "U3": 20, "U4": 20, "U5": 20}
        for u, n in chips.items():
            for pin in map(str, range(1, n + 1)):
                net = net_of(self.nets, u, pin)
                if net in ("GND", "+5V"):
                    continue
                self.assertTrue(any(r.startswith("J") for r, _ in self.nets[net]), f"{u} pin {pin} [{net}]")

    def test_each_buffer_takes_its_bus_line_and_drives_its_pad(self):
        for u, row in (("U4", "J6"), ("U5", "J7")):
            for k, src in enumerate(pc.BUF[u]):
                i_pin = [p for r, p in self.nets[src] if r == u]
                self.assertEqual(len(i_pin), 1, f"{src} on {u}")
                self.assertIn(i_pin[0], PAIR_244, f"{src}: {u} pin {i_pin[0]} is not an input")
                out = net_of(self.nets, u, PAIR_244[i_pin[0]])
                self.assertEqual(out, pc.buf_out(src), f"{u} {src}")
                self.assertIn((row, str(k + 1)), self.nets[out], f"{out} on {row} pad {k + 1}")

    def test_the_buffers_carry_every_cpu_to_card_line_but_the_decode(self):
        got = {s for u in ("U4", "U5") for s in pc.BUF[u]}
        want = {f"M{n}" for n in range(11)} | {"CLK_B", "~{IO_RD_Q}", "~{IO_WR}", "RESET_B"}
        self.assertEqual(got - {"SPB_A"}, want)
        self.assertEqual(len(got), 16)

    def test_spare_buffer_is_on_pads(self):
        self.assertEqual(self.nets["SPB_A"] - {("J7", "9")}, {("U5", "11")})
        self.assertIn(("J7", "8"), self.nets["SPB_Y"])

    def test_one_load_per_bus_line(self):
        """Every bus signal the card uses lands on exactly one IC pin."""
        for _, name, kind in bg.BUS:
            if kind != "signal":
                continue
            ics = [(r, p) for r, p in self.nets[name] if r.startswith("U")]
            self.assertLessEqual(len(ics), 1, f"{name}: {ics}")
        for name in ("~{IO_RD_Q}", "~{IO_WR}", "RESET_B", "CLK_B", "M0", "M10", "W0", "W7", "M11", "~{IO_SEL}"):
            self.assertEqual(sum(1 for r, _ in self.nets[name] if r.startswith("U")), 1, name)

    def test_245_carries_w_to_the_card_data_pads(self):
        for n in range(8):
            self.assertEqual(net_of(self.nets, "U3", str(2 + n)), f"W{n}", f"A{n}")
            self.assertEqual(net_of(self.nets, "U3", str(18 - n)), f"CD{n}", f"B{n}")
            self.assertEqual(self.nets[f"CD{n}"], {("U3", str(18 - n)), ("J5", str(n + 1))})
        self.assertEqual(net_of(self.nets, "U3", "20"), "+5V")
        self.assertEqual(net_of(self.nets, "U3", "10"), "GND")

    def test_245_dir_and_enable_are_links_beside_their_sources(self):
        """Rico, 2026-11-28: the designer steers DIR and the enable. Each pin
        is alone on its net with one pad; the pad beside it carries the
        default (the buffered read strobe, the card select). A link joins
        them; without it the pin is the bodge's."""
        self.assertEqual(self.nets["W_DIR"], {("U3", "1"), ("JP2", "2")})
        self.assertEqual(self.nets["~{W_EN}"], {("U3", "19"), ("JP3", "2")})
        self.assertIn(("JP2", "1"), self.nets["~{B_RD}"])
        self.assertIn(("JP3", "1"), self.nets["~{CARD_SEL}"])

    def test_buffers_decouple(self):
        for c in ("C4", "C5", "C6"):
            self.assertEqual({net_of(self.nets, c, "1"), net_of(self.nets, c, "2")}, {"+5V", "GND"}, c)

    def test_u2_power_and_decoupling(self):
        self.assertEqual(net_of(self.nets, "U2", "14"), "+5V")
        self.assertEqual(net_of(self.nets, "U2", "7"), "GND")
        self.assertEqual({net_of(self.nets, "C2", "1"), net_of(self.nets, "C2", "2")},
                         {"+5V", "GND"})

    # --- J4: the '32 on pads ------------------------------------------------
    def test_j4_carries_the_strobes_then_the_spare_gates(self):
        """Rico, 2026-11-29: no J3 (ten of its twelve pins were duplicates);
        everything the '32 offers in one labelled place."""
        for i, name in enumerate(pc.J4_NETS, 1):
            self.assertEqual(net_of(self.nets, "J4", str(i)), name, f"J4 pad {i}")
        self.assertEqual(pc.J4_NETS[:2], ["~{CARD_RD}", "~{CARD_WR}"])
        self.assertEqual(len(pc.J4_SILK), 8)
        refs = {r for nodes in self.nets.values() for r, _ in nodes}
        self.assertNotIn("J3", refs)

    def test_no_signal_is_broken_out_twice_without_a_reason(self):
        """A duplicate pad is wasted space. Off the edge breakout, a net may
        sit on one connector; the exceptions are the two the links need
        (the card select and the buffered read strobe, each beside the
        '245 pin it can be joined to) and the shunt block's common row."""
        allowed = {"~{CARD_SEL}", "~{B_RD}"}
        for name, nodes in self.nets.items():
            if name in ("GND", "+5V", "+12V", "-12V", "+3.3V") or name in allowed:
                continue
            conns = {r for r, _ in nodes if r.startswith("J") and r not in ("J1", "J2")}
            self.assertLessEqual(len(conns), 1, f"{name}: {sorted(conns)}")

    # --- rails --------------------------------------------------------------
    def test_rail_bars_are_on_their_rails(self):
        for ref, rail in pc.RAILS:
            self.assertEqual(net_of(self.nets, ref, "1"), rail, ref)

    def test_bulk_cap_on_5v(self):
        self.assertEqual({net_of(self.nets, "C3", "1"), net_of(self.nets, "C3", "2")}, {"+5V", "GND"})

    # --- the card gives nothing back ----------------------------------------
    def test_no_bus_signal_meets_another_bus_signal(self):
        signals = {name for _, name, kind in bg.BUS if kind in ("signal", "reserved")}
        for name in signals:
            refs = {r for r, _ in self.nets[name]}
            self.assertTrue(refs <= {"J1", "J2", "U1", "U3", "U4", "U5"}, f"{name} reaches {refs - {'J1', 'J2'}}")

    # --- checks ---------------------------------------------------------------
    def test_erc_is_silent(self):
        self.assertEqual(erc(self.proj), [])

    def test_drc_has_no_violations_before_routing(self):
        violations, _ = drc(self.proj)
        self.assertEqual(violations, [])

    def test_rerun_is_byte_identical(self):
        before = {}
        for root, _, files in os.walk(self.proj):
            for fn in files:
                if fn.endswith((".kicad_sch", ".kicad_pcb", ".kicad_pro", ".kicad_mod", "-table")):
                    p = os.path.join(root, fn)
                    with open(p, "rb") as f:
                        before[p] = f.read()
        pc.write(self.per)
        for p, b in before.items():
            with open(p, "rb") as f:
                self.assertEqual(f.read(), b, p)


class TestBigCard(unittest.TestCase):
    """Rico, 2026-11-29: "10 cm tall, and as much length as the Prusa lets
    us", the new space entirely perfboard, 8 cm "away from the socket". The
    Core One bed is 250 x 220 mm and the fit test prints the card flat, so
    the bed sets the length. The growth is whole grid pitches, 12 rows up
    the top and 21 columns out the left (12 is two rail periods of 6, so
    the +5V/GND rows still alternate); everything the card already had,
    the tab, the fingers, J2, the band, the buffer block, keeps its place
    relative to the socket end and the bottom edge."""
    BED_X, BED_Y = 250.0, 220.0
    OLD_WIDTH, OLD_HEIGHT = 191.8, 70.0

    def test_body_is_100_mm_tall_and_prints_flat_on_the_bed(self):
        self.assertGreaterEqual(pc.HEIGHT, 100.0)
        self.assertLessEqual(pc.HEIGHT, 101.0)
        self.assertLessEqual(pc.HEIGHT + pc.TAB_H, self.BED_Y)

    def test_card_is_as_long_as_the_bed_allows(self):
        self.assertLessEqual(pc.WIDTH, self.BED_X - 2.0, "1 mm to spare each side")
        self.assertGreaterEqual(pc.WIDTH, self.OLD_WIDTH + 50.0)

    def test_growth_is_whole_pitches_and_whole_rail_periods(self):
        for grown, old in ((pc.WIDTH, self.OLD_WIDTH), (pc.HEIGHT, self.OLD_HEIGHT)):
            n = (grown - old) / pc.PITCH
            self.assertAlmostEqual(n, round(n), 6)
        self.assertEqual(pc.ROWS_ADD % 6, 0)
        self.assertEqual(pc.ROWS_L, 21 + pc.ROWS_ADD)
        self.assertEqual(pc.SPLIT, 34 + pc.COLS_ADD)

    def test_socket_end_did_not_move(self):
        fx = pc.finger_x(REPO)
        self.assertAlmostEqual(pc.BX + pc.WIDTH - fx, pc.TAB_W / 2 + pc.TAB_OVER_R, 6)
        self.assertAlmostEqual(pc.TAB_OVER_R, 18.0)

    def test_bottom_stuff_keeps_its_place_above_the_fingers(self):
        bottom = pc.BY + pc.HEIGHT
        for name, v, d in (("J2 row A", pc.J2_ROW_A_Y, 5.0), ("band", pc.BAND_Y, 5.4),
                           ("band VCC", pc.BAND_VCC_Y, 12.0), ("band GND", pc.BAND_GND_Y, 10.6),
                           ("lane 0", pc.LANE_Y[0], 15.1), ("lane 3", pc.LANE_Y[3], 13.1),
                           ("GND run", pc.FEED_RUN_Y["GND"], 9.15), ("+12V run", pc.FEED_RUN_Y["+12V"], 12.8),
                           ("GND bus", pc.GND_BUS_Y, 12.0), ("+5V bus", pc.VCC_BUS_Y, 10.8),
                           ("lane via", pc.LANE_VIA_Y, 13.4), ("+5V corner run", pc.CORNER_RUN_Y["+5V"], 2.5),
                           ("GND corner run", pc.CORNER_RUN_Y["GND"], 1.5)):
            self.assertAlmostEqual(bottom - v, d, 6, name)

    def test_band_stays_beside_j2(self):
        x0 = pc.finger_x(REPO) - 12 * pc.PITCH
        self.assertAlmostEqual(pc.BAND_X0 - x0, 25.5 - 130.42, 6)
        self.assertAlmostEqual(pc.CORNER_RISE_X["+5V"] - x0, 39.4 - 130.42, 6)
        self.assertAlmostEqual(pc.CORNER_RISE_X["GND"] - x0, 40.6 - 130.42, 6)

    def test_block_stays_above_j2(self):
        x0 = pc.finger_x(REPO) - 12 * pc.PITCH
        for u, c in pc.BLOCK_CHIPS:
            old = {"U4": 36, "U3": 48, "U5": 60}[u]
            self.assertAlmostEqual(pc.col_x(c) - x0, (24.6 + old * pc.PITCH) - 130.42, 6, u)
        self.assertEqual(pc.GRID_COLS, pc.R_END + 3)

    def test_new_space_is_perfboard(self):
        holes = {(round(x, 2), round(y, 2)) for x, y in pc.grid_holes()}
        self.assertAlmostEqual(pc.col_x(0) - pc.BX, 4.6, 6)
        self.assertAlmostEqual(pc.row_y(0) - pc.BY, 2.5, 6)
        for c0, c1, r0, r1, rails in pc._parts():
            for r in range(r0, r1):
                if r in rails:
                    continue
                for c in range(c0, c1 + 1):
                    self.assertIn((round(pc.col_x(c), 2), round(pc.row_y(r), 2)), holes, (c, r))
        self.assertEqual(len(pc.grid_holes()), 2341)
        # the corner under the left part runs out to the band's left rail rise
        edge = pc.col_x(pc.CORNER_COLS - 1)
        self.assertTrue(1.5 <= pc.CORNER_RISE_X["+5V"] - edge <= 3.0)
        self.assertTrue(pc.CORNER_RISE_X["GND"] - edge <= 4.0)

    def test_every_free_row_has_its_own_single_character_letter(self):
        n = pc.ROWS_L + pc.CORNER_ROWS - len(pc.RAIL_L)
        letters = [pc.row_letter(i) for i in range(n)]
        self.assertEqual(len(set(letters)), n)
        self.assertTrue(all(len(c) == 1 and c.isalpha() for c in letters), letters)

    def test_top_right_5v_label_stays_where_rico_put_it(self):
        """Rico, 2026-11-29: the right-hand +5V name of row 0 crowded the bias
        columns' names (+12 -12 3V3), so he moved it up and left in KiCad. A
        regenerated board must not put it back."""
        top_right = [(x, y) for _, t, x, y, *_ in pc.silk(pc.finger_x(REPO)) if t == "+5V" and x > 100 and y < 30]
        self.assertEqual(top_right, [pc.TOP_RIGHT_5V_LABEL])
        self.assertEqual(pc.TOP_RIGHT_5V_LABEL, (248.0, 21.0))

    def test_rails_still_alternate_the_whole_height(self):
        for rails, rows in ((pc.RAIL_L, pc.ROWS_L), (pc.RAIL_R, pc.ROWS_R)):
            self.assertEqual(sorted(rails), list(range(0, rows, 6)))
            for r, net in rails.items():
                self.assertEqual(net, "+5V" if r % 12 == 0 else "GND", r)


@unittest.skipUnless(HAVE_KICAD, "kicad-cli")
class TestInterface(unittest.TestCase):
    """ProtoSnap's KiCad side: the card's pads as a symbol and a footprint, and a
    starter project for the guest circuit. Pad positions come from the board."""
    PCB = os.path.join(REPO, "peripherals", "dino_proto", "dino_proto.kicad_pcb")

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp()
        pc.write_interface_lib(cls.tmp, pcb=cls.PCB)
        cls.lib = os.path.join(cls.tmp, pc.IFACE_LIB)
        with open(os.path.join(cls.lib, pc.IFACE_LIB + ".kicad_sym")) as f:
            cls.sym_text = f.read()
        cls.sym = parse(tokenize(cls.sym_text))
        fp_path = os.path.join(cls.lib, pc.IFACE_LIB + ".pretty", pc.IFACE_FP + ".kicad_mod")
        with open(fp_path) as f:
            cls.fp = parse(tokenize(f.read()))

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp)

    def _pins(self):
        out = []
        for sym in children(self.sym, "symbol"):
            for unit in children(sym, "symbol"):
                for p in children(unit, "pin"):
                    out.append((unit[1], p[1], child(p, "name")[1], child(p, "number")[1]))
        return out

    def test_symbol_has_108_pins_in_four_units(self):
        pins = self._pins()
        self.assertEqual(len(pins), 108)
        self.assertEqual(sorted({u for u, *_ in pins}), ["DINO_PROTO_1_1", "DINO_PROTO_2_1", "DINO_PROTO_3_1", "DINO_PROTO_4_1"])

    def test_pin_numbers_are_unique_pad_ids(self):
        nums = [n for *_, n in self._pins()]
        self.assertEqual(len(nums), len(set(nums)))
        pad = re.compile(r"^(J2|J4|J5|J6|J7|JP1|JP2|JP3)\.\d+$")
        self.assertEqual(len([n for n in nums if pad.match(n)]), 103)
        self.assertEqual(sorted(n for n in nums if not pad.match(n)), sorted(pc.RAIL_PADS))

    def test_pin_names_are_the_boards_nets(self):
        by_num = {n: name for _, _, name, n in self._pins()}
        self.assertEqual(by_num["J5.1"], "CD0")
        self.assertEqual(by_num["J6.2"], "~{B_RD}")
        self.assertEqual(by_num["J6.5"], "BM0")
        self.assertEqual(by_num["J2.1"], pc.bus_name(1))
        self.assertEqual(by_num["J2.50"], pc.bus_name(50))
        self.assertEqual(by_num["+5V"], "+5V")

    def test_rail_pins_are_power_outputs_and_signal_pins_are_free(self):
        for sym in children(self.sym, "symbol"):
            for unit in children(sym, "symbol"):
                for p in children(unit, "pin"):
                    num = child(p, "number")[1]
                    self.assertEqual(p[1], "power_out" if num in pc.RAIL_PADS else "free", num)

    def test_symbol_points_at_the_footprint(self):
        self.assertIn(f'"{pc.IFACE_LIB}:{pc.IFACE_FP}"', self.sym_text)

    def _fp_pads(self):
        out = {}
        for pad in children(self.fp, "pad"):
            at = child(pad, "at")
            out[pad[1]] = (round(float(at[1]), 3), round(float(at[2]), 3))
        return out

    def test_footprint_pads_equal_the_boards_pads_relative_to_the_origin(self):
        import proto_board_gen as pl
        raw = pl.read_board_pads(self.PCB)
        board = {f'{p["ref"]}.{p["pad"]}': (round(p["x"] - pc.BX, 3), round(p["y"] - pc.BY, 3))
                 for p in raw if p["ref"] in pl.INTERFACE_REFS}
        fp = {k: v for k, v in self._fp_pads().items() if k not in pc.RAIL_PADS}
        self.assertEqual(len(fp), 103)
        for k, v in board.items():
            self.assertAlmostEqual(fp[k][0], v[0], 2, k)
            self.assertAlmostEqual(fp[k][1], v[1], 2, k)

    def test_rail_pads_sit_on_their_rails(self):
        import proto_board_gen as pl
        holes, strips = pl.holes_json()
        at = {h["id"]: h for h in holes}
        pads = self._fp_pads()
        for net in pc.RAIL_PADS:
            strip = next(s for s in strips if s["net"] == net)
            h = at[strip["holeIds"][0]]
            self.assertAlmostEqual(pads[net][0], h["x"] - pc.BX, 2, net)
            self.assertAlmostEqual(pads[net][1], h["y"] - pc.BY, 2, net)

    def test_footprint_loads_in_kicad(self):
        out = os.path.join(self.tmp, "svg")
        os.makedirs(out, exist_ok=True)
        r = subprocess.run([KICAD_CLI, "fp", "export", "svg", "--output", out,
                            os.path.join(self.lib, pc.IFACE_LIB + ".pretty")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        files = os.listdir(out)
        self.assertTrue(any(f.endswith(".svg") for f in files), files)

    def test_library_rerun_is_byte_identical(self):
        before = {}
        for root, _, files in os.walk(self.lib):
            for fn in files:
                p = os.path.join(root, fn)
                with open(p, "rb") as f:
                    before[p] = f.read()
        pc.write_interface_lib(self.tmp, pcb=self.PCB)
        for p, b in before.items():
            with open(p, "rb") as f:
                self.assertEqual(f.read(), b, p)

    def _netlist_nodes(self, proj_dir, name, ref):
        out = os.path.join(proj_dir, "x.net")
        subprocess.run([KICAD_CLI, "sch", "export", "netlist", "--format", "kicadsexpr", "-o", out,
                        os.path.join(proj_dir, name + ".kicad_sch")], check=True, capture_output=True)
        with open(out) as f:
            tree = parse(tokenize(f.read()))
        nodes = []
        for n in children(child(tree, "nets"), "net"):
            for x in children(n, "node"):
                if child(x, "ref")[1] == ref:
                    nodes.append(child(x, "pin")[1])
        comps = {child(c, "ref")[1] for c in children(child(tree, "components"), "comp")}
        return comps, nodes

    def test_starter_project_has_proto1_and_it_netlists(self):
        # the netlist only lists connected pins, so give the starter one pin per
        # unit a label by hand: this proves the symbol, the library table and
        # the instance resolve; the pin count is proven on the symbol above.
        root = tempfile.mkdtemp()
        try:
            pc.write_interface_lib(root, pcb=self.PCB)
            proj = pc.write_guest_project(root)
            comps, _ = self._netlist_nodes(proj, pc.GUEST_NAME, "PROTO1")
            self.assertIn("PROTO1", comps)
        finally:
            shutil.rmtree(root)

    def test_starter_erc_has_no_errors(self):
        root = tempfile.mkdtemp()
        try:
            pc.write_interface_lib(root, pcb=self.PCB)
            proj = pc.write_guest_project(root)
            out = os.path.join(proj, "erc.json")
            subprocess.run([KICAD_CLI, "sch", "erc", "--format", "json", "--severity-error", "-o", out,
                            os.path.join(proj, pc.GUEST_NAME + ".kicad_sch")], capture_output=True)
            with open(out) as f:
                rep = json.load(f)
            errs = [(v["type"], [i["description"] for i in v["items"]]) for s in rep["sheets"] for v in s["violations"]]
            self.assertEqual(errs, [])
        finally:
            shutil.rmtree(root)

    def test_starter_is_never_overwritten(self):
        root = tempfile.mkdtemp()
        try:
            pc.write_interface_lib(root, pcb=self.PCB)
            proj = pc.write_guest_project(root)
            sch = os.path.join(proj, pc.GUEST_NAME + ".kicad_sch")
            with open(sch, "a") as f:
                f.write("; Rico's work\n")
            with open(sch, "rb") as f:
                mine = f.read()
            pc.write_guest_project(root)
            with open(sch, "rb") as f:
                self.assertEqual(f.read(), mine)
        finally:
            shutil.rmtree(root)

    def test_starter_tables_point_at_the_interface_library(self):
        root = tempfile.mkdtemp()
        try:
            pc.write_interface_lib(root, pcb=self.PCB)
            proj = pc.write_guest_project(root)
            for name in ("sym-lib-table", "fp-lib-table"):
                with open(os.path.join(proj, name)) as f:
                    self.assertIn(pc.IFACE_LIB, f.read(), name)
        finally:
            shutil.rmtree(root)


@unittest.skipUnless(HAVE_KICAD, "kicad-cli")
class TestBoard(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp()
        shutil.copytree(os.path.join(REPO, "dino_bus"), os.path.join(cls.tmp, "dino_bus"))
        pc.write(os.path.join(cls.tmp, "peripherals"))
        with open(os.path.join(cls.tmp, "peripherals", pc.PROJECT, pc.PROJECT + ".kicad_pcb")) as f:
            cls.pcb = parse(tokenize(f.read()))

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp)

    def _edge_pts(self):
        pts = []
        for node in self.pcb:
            if not isinstance(node, list) or not node or not str(node[0]).startswith("gr_"):
                continue
            if child(node, "layer")[1] != "Edge.Cuts":
                continue
            for k in ("start", "end", "mid"):
                v = child(node, k)
                if v:
                    pts.append((float(v[1]), float(v[2])))
            for p in children(node, "pts"):
                for xy in children(p, "xy"):
                    pts.append((float(xy[1]), float(xy[2])))
        return pts

    def _footprints(self):
        out = {}
        for node in children(self.pcb, "footprint"):
            ref = next(p[2] for p in children(node, "property") if p[1] == "Reference")
            out[ref] = node
        return out

    def test_outline_is_body_plus_tab(self):
        pts = self._edge_pts()
        w = max(x for x, _ in pts) - min(x for x, _ in pts)
        h = max(y for _, y in pts) - min(y for _, y in pts)
        self.assertAlmostEqual(w, pc.WIDTH, 3)
        self.assertAlmostEqual(h, pc.HEIGHT + pc.TAB_H, 3)

    def test_no_footprint_carries_edge_cuts(self):
        for ref, node in self._footprints().items():
            for item in node:
                if isinstance(item, list) and str(item[0]).startswith("fp_"):
                    layer = child(item, "layer")
                    self.assertNotEqual(layer and layer[1], "Edge.Cuts", ref)

    def test_overhang_is_under_ricos_cap(self):
        """20 mm past the tab on either side, and under 20 mm past the
        mainboard's right edge."""
        left, right = pc.card_span(REPO)
        geo = pc.mainboard_geometry(REPO)
        tab_l, tab_r = geo["socket_x"] - pc.TAB_W / 2, geo["socket_x"] + pc.TAB_W / 2
        self.assertLessEqual(right - tab_r, 20.0 - 1e-6, "Rico's cap, measured on cut 2 at 20.23")
        self.assertGreater(tab_l - left, 0)
        self.assertLessEqual(right - geo["edge_x"], pc.OVERHANG_CAP)
        self.assertAlmostEqual(right - left, pc.WIDTH, 3)

    def test_fingers_sit_in_the_tab(self):
        pts = self._edge_pts()
        bottom = max(y for _, y in pts)
        j1 = self._footprints()["J1"]
        at = child(j1, "at")
        self.assertAlmostEqual(float(at[2]), bottom, 3)
        self.assertEqual(j1[1], f"{bg.LIB}:{bg.FP_FINGERS}")

    def test_every_pad_is_netted_or_a_grid_hole(self):
        for ref, node in self._footprints().items():
            for pad in children(node, "pad"):
                net = child(pad, "net")
                if ref.startswith(pc.GRID_REF):
                    self.assertIsNone(net, f"{ref} pad {pad[1]} on a net")
                else:
                    self.assertIsNotNone(net, f"{ref} pad {pad[1]} floating")

    def test_rail_rows_are_square_holes_on_their_nets(self):
        fps = self._footprints()
        for ref, net, y, n, _ in pc.rail_rows():
            pads = children(fps[ref], "pad")
            self.assertEqual(len(pads), n, ref)
            for p in pads:
                self.assertEqual(p[3], "rect", f"{ref}: square")
                self.assertEqual(child(p, "net")[-1], net, ref)

    def test_bands_are_five_free_rows_between_5v_and_gnd(self):
        """Rico, 2026-11-29: fewer pins for power. Rail rows alternate +5V
        and GND with five free rows between, so each row serves the band
        on either side: a 0.3in DIP sits on a band's rows 1 and 4 with one
        rail a row above and the other a row below."""
        for rails in (pc.RAIL_L, pc.RAIL_R):
            rows = sorted(rails)
            self.assertGreaterEqual(len(rows), 3)
            for a, b in zip(rows, rows[1:]):
                self.assertEqual(b - a, 6, f"rows {a}, {b}")
                self.assertEqual({rails[a], rails[b]}, {"+5V", "GND"}, f"rows {a}, {b}")

    def test_bias_rails_are_columns_on_the_connector_side(self):
        """+12V, -12V and +3.3V take no row: one column of holes each, at
        the right end, above the buffer block."""
        self.assertFalse({"+12V", "-12V", "+3.3V"} & (set(pc.RAIL_L.values()) | set(pc.RAIL_R.values())))
        self.assertEqual({n for n, _ in pc.BIAS_COL.values()}, {"+12V", "-12V", "+3.3V"})
        fps = self._footprints()
        for ref, net, c, r0, n in pc.bias_runs():
            self.assertGreaterEqual(c, pc.R_END)
            pads = children(fps[ref], "pad")
            self.assertEqual(len(pads), n, ref)
            for p in pads:
                self.assertEqual(child(p, "net")[-1], net, ref)
        self.assertGreater(len(pc.grid_holes()), 923, "more free holes than cut 4")

    def test_no_grid_hole_under_the_buffer_block(self):
        x_block = pc.GRID_X0 + pc.SPLIT * pc.PITCH - 0.01
        y_block = pc.GRID_Y0 + pc.ROWS_R * pc.PITCH - 0.01
        for x, y in pc.grid_holes():
            self.assertFalse(x > x_block and y > y_block, (x, y))

    def test_pad_row_sits_one_row_above_the_buffers(self):
        fps = self._footprints()

        def pads(ref):
            at = child(fps[ref], "at")
            return float(at[1]), float(at[2])
        for row, chip in (("J6", "U4"), ("J5", "U3"), ("J7", "U5")):
            self.assertAlmostEqual(pads(row)[1], pads(chip)[1] - 4 * pc.PITCH, 3, row)

    def test_grid_holes_are_plated_at_the_pitch(self):
        fps = self._footprints()
        grid = [n for r, n in fps.items() if r.startswith(pc.GRID_REF)]
        self.assertTrue(grid)
        pads = [p for g in grid for p in children(g, "pad")]
        self.assertEqual(len(pads), len(pc.grid_holes()))
        self.assertGreaterEqual(len(pads), 300)
        for p in pads:
            self.assertEqual(p[2], "thru_hole")
            self.assertEqual(float(child(p, "drill")[1]), pc.GRID_DRILL)
            self.assertEqual(float(child(p, "size")[1]), pc.GRID_PAD)

    def test_two_copper_layers(self):
        layers = child(self.pcb, "layers")
        cu = [l[1] for l in layers[1:] if l[1].endswith(".Cu")]
        self.assertEqual(cu, ["F.Cu", "B.Cu"])


@unittest.skipUnless(HAVE_KICAD, "kicad-cli")
class TestDisk(unittest.TestCase):
    """The committed peripherals/dino_proto/: the generator's schematic, frozen, and the
    routed board, DRC clean with nothing left unconnected."""
    proj = os.path.join(pc.PERIPHERALS, pc.PROJECT)

    def test_schematic_on_disk_is_the_generators(self):
        with open(os.path.join(self.proj, pc.PROJECT + ".kicad_sch")) as f:
            self.assertEqual(f.read(), pc.schematic())

    def test_routed_board_is_drc_silent_and_complete(self):
        """No errors, no warnings, no parity items, nothing unconnected
        (2026-11-02: Rico, "clean up DRC/ERC")."""
        violations, unconnected = drc(self.proj, everything=True)
        self.assertEqual(violations, [])
        self.assertEqual(unconnected, [])

    def test_board_on_disk_has_the_finger_mask_window(self):
        """The card as it will be made: its J1 carries the window, both
        sides, and says its mask bridges are meant."""
        with open(os.path.join(self.proj, pc.PROJECT + ".kicad_pcb")) as f:
            pcb = parse(tokenize(f.read()))
        j1 = next(n for n in children(pcb, "footprint")
                  if any(p[1] == "Reference" and p[2] == "J1" for p in children(n, "property")))
        layers = {child(r, "layer")[1] for r in children(j1, "fp_rect")}
        self.assertTrue({"F.Mask", "B.Mask"} <= layers, layers)
        self.assertIn("allow_soldermask_bridges", child(j1, "attr"))

    def test_no_copper_crosses_the_grid(self):
        """The perfboard is the bodge's; no track or via of the fixed copper
        may run through it (a rule area says so to the router and to DRC)."""
        with open(os.path.join(self.proj, pc.PROJECT + ".kicad_pcb")) as f:
            pcb = parse(tokenize(f.read()))
        rects = pc.grid_rects()
        inside = lambda x, y: any(x0 < x < x1 and y0 < y < y1 for x0, y0, x1, y1 in rects)  # noqa: E731
        for t in children(pcb, "segment"):
            sx, sy = (float(v) for v in child(t, "start")[1:3])
            ex, ey = (float(v) for v in child(t, "end")[1:3])
            mx, my = (sx + ex) / 2, (sy + ey) / 2
            self.assertFalse(inside(sx, sy) or inside(ex, ey) or inside(mx, my),
                             f"segment {sx},{sy} -> {ex},{ey} in the grid")
        for v in children(pcb, "via"):
            x, y = (float(c) for c in child(v, "at")[1:3])
            self.assertFalse(inside(x, y), f"via at {x},{y} in the grid")

    def test_routed_board_keeps_every_generated_track(self):
        """Routing adds; it never moves the bus tracks, the rails or the
        block's power. The router merges collinear segments it is handed,
        so a generated segment counts as kept when one segment on its layer
        covers it end to end."""
        with open(os.path.join(self.proj, pc.PROJECT + ".kicad_pcb")) as f:
            pcb = parse(tokenize(f.read()))
        segs = {}
        for t in children(pcb, "segment"):
            a = tuple(float(v) for v in child(t, "start")[1:3])
            b = tuple(float(v) for v in child(t, "end")[1:3])
            segs.setdefault(child(t, "layer")[1], []).append((a, b))

        def on(p, a, b):
            (px, py), (ax, ay), (bx, by) = p, a, b
            cross = (bx - ax) * (py - ay) - (by - ay) * (px - ax)
            dot = (px - ax) * (bx - ax) + (py - ay) * (by - ay)
            return abs(cross) < 2e-3 * max(1.0, abs(bx - ax) + abs(by - ay)) and \
                -1e-3 <= dot <= (bx - ax) ** 2 + (by - ay) ** 2 + 1e-3
        fx = pc.finger_x(REPO)
        want = [(l, pts) for l, _, pts in pc.bus_tracks(fx)] + \
               [(l, pts) for l, _, pts, _ in pc.feed_tracks(fx) + pc.rail_tracks(fx)]
        for lay, pts in want:
            for p, q in zip(pts, pts[1:]):
                self.assertTrue(any(on(p, a, b) and on(q, a, b) for a, b in segs[lay]), (lay, p, q))


class TestLibraryFix(unittest.TestCase):
    def test_fingers_footprint_carries_no_edge_cuts(self):
        self.assertNotIn("Edge.Cuts", bg.fingers_footprint())

    def _mask_rects(self):
        tree = parse(tokenize(bg.fingers_footprint()))
        out = {}
        for r in children(tree, "fp_rect"):
            lay = child(r, "layer")[1]
            if lay.endswith(".Mask"):
                xs = sorted(float(child(r, k)[1]) for k in ("start", "end"))
                ys = sorted(float(child(r, k)[2]) for k in ("start", "end"))
                out[lay] = (xs, ys, child(r, "fill")[1])
        return tree, out

    def test_fingers_have_one_mask_window_a_side_down_to_the_card_edge(self):
        """PCBWay's engineer, 2026-11-30, on the rev 0.3 order: a mask
        opening per finger leaves ribs of solder mask between the fingers
        and a strip under them, which drag on the socket's contacts and
        chip at the bevel. One filled opening a side: every finger inside
        it, from the fingers' top to the card edge (y = 0), no higher, so
        the bus tracks above the fingers stay covered."""
        tree, rects = self._mask_rects()
        self.assertEqual(set(rects), {"F.Mask", "B.Mask"})
        pads = children(tree, "pad")
        self.assertEqual(len(pads), 50)
        left = min(float(child(p, "at")[1]) - float(child(p, "size")[1]) / 2 for p in pads)
        right = max(float(child(p, "at")[1]) + float(child(p, "size")[1]) / 2 for p in pads)
        top = min(float(child(p, "at")[2]) - float(child(p, "size")[2]) / 2 for p in pads)
        for lay, (xs, ys, fill) in rects.items():
            self.assertIn(fill, ("yes", "solid"), lay)
            self.assertLessEqual(xs[0], left, lay)
            self.assertGreaterEqual(xs[1], right, lay)
            self.assertAlmostEqual(ys[0], top, 3, f"{lay}: no higher than the fingers")
            self.assertGreaterEqual(ys[1], 0.0, f"{lay}: down to the card edge")

    def test_fingers_footprint_allows_its_own_mask_bridges(self):
        """One opening over fifty nets is what DRC calls a solder mask
        bridge; on an edge connector it is the design, and the footprint
        says so."""
        tree, _ = self._mask_rects()
        self.assertIn("allow_soldermask_bridges", child(tree, "attr"))

    def test_library_on_disk_is_the_generators(self):
        with open(os.path.join(REPO, bg.LIB, bg.LIB + ".pretty", bg.FP_FINGERS + ".kicad_mod")) as f:
            self.assertEqual(f.read(), bg.fingers_footprint())


if __name__ == "__main__":
    unittest.main()
