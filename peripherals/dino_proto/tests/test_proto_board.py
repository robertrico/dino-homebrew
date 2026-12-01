#!/usr/bin/env python3
"""proto_board_gen.py: the DINO Proto card as data (pads, holes, rails, one board JSON)."""
import json
import os
import sys
import unittest

from repo_paths import NOTES as HERE  # docs/notes: the generators the tests exercise
sys.path.insert(0, HERE)
import proto_card_gen as pc  # noqa: E402
import proto_board_gen as pl  # noqa: E402

REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
HAVE_KICAD = os.path.exists(pc.KICAD_PY)
INTERFACE_REFS = ("J2", "J4", "J5", "J6", "J7", "JP1", "JP2", "JP3")


def r3(v):
    return round(float(v), 3)


@unittest.skipUnless(HAVE_KICAD, "KiCad's python")
class TestBoardExport(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.b = pl.board_json(REPO)
        cls.holes = {h["id"]: h for h in cls.b["holes"]}
        cls.raw = pl.read_board_pads(os.path.join(REPO, "peripherals", "dino_proto", "dino_proto.kicad_pcb"))

    def test_grid_hole_count(self):
        self.assertEqual(len([h for h in self.b["holes"] if h["kind"] == "grid"]), 2341)

    def test_every_hole_id_is_unique(self):
        ids = [h["id"] for h in self.b["holes"]]
        self.assertEqual(len(ids), len(set(ids)))

    def test_grid_holes_are_exactly_the_boards_grid_pads(self):
        """G1 is the board's grid footprint: its pads are the holes."""
        board = {(r3(p["x"]), r3(p["y"])) for p in self.raw if p["ref"] == "G1"}
        tool = {(r3(h["x"]), r3(h["y"])) for h in self.b["holes"] if h["kind"] == "grid"}
        self.assertEqual(tool, board)

    def test_rail_and_bias_holes_are_the_boards_strip_pads(self):
        board = {(r3(p["x"]), r3(p["y"])) for p in self.raw if p["ref"].startswith("RB")}
        tool = {(r3(h["x"]), r3(h["y"])) for h in self.b["holes"] if h["kind"] in ("rail", "bias")}
        self.assertEqual(tool, board)

    def test_silk_addresses(self):
        a1 = self.holes["A1"]
        self.assertEqual((r3(a1["x"]), r3(a1["y"])), (r3(pc.col_x(0)), r3(pc.row_y(1))))
        self.assertEqual(self.holes["A1"]["col"], 1)
        # the first free row after a rail is A, the sixth rail row is below E
        self.assertEqual(r3(self.holes["E1"]["y"]), r3(pc.row_y(5)))
        self.assertEqual(r3(self.holes["F1"]["y"]), r3(pc.row_y(7)))
        # the last letter used in the corner: a-e
        self.assertIn("e1", self.holes)
        self.assertIn("Z1", self.holes)

    def test_rows_that_are_rails_have_no_letter_holes(self):
        for r in pc.RAIL_L:
            y = r3(pc.row_y(r))
            letters = [h for h in self.b["holes"] if h["kind"] == "grid" and r3(h["y"]) == y]
            self.assertEqual(letters, [], f"rail row {r}")

    def test_strips_are_one_net_each(self):
        nets = {"+5V", "GND", "+12V", "-12V", "+3.3V"}
        self.assertTrue(self.b["strips"])
        for s in self.b["strips"]:
            self.assertIn(s["net"], nets)
            self.assertTrue(s["holeIds"])
            for hid in s["holeIds"]:
                self.assertEqual(self.holes[hid]["net"], s["net"])
                self.assertEqual(self.holes[hid]["strip"], s["id"])

    def test_every_strip_hole_is_in_exactly_one_strip(self):
        seen = {}
        for s in self.b["strips"]:
            for hid in s["holeIds"]:
                self.assertNotIn(hid, seen)
                seen[hid] = s["id"]
        self.assertEqual(set(seen), {h["id"] for h in self.b["holes"] if h["strip"]})

    def test_rail_and_bias_labels_describe_position_not_invented_names(self):
        rail = [h for h in self.b["holes"] if h["kind"] == "rail"]
        self.assertTrue(rail)
        for h in rail:
            self.assertRegex(h["label"], r"^(\+5V|GND) rail, (above A|between [A-Za-z] and [A-Za-z]|below [A-Za-z]), column \d+$")
        bias = [h for h in self.b["holes"] if h["kind"] == "bias"]
        for h in bias:
            self.assertRegex(h["label"], r"^(\+12V|-12V|\+3\.3V) column, row [A-Za-z]$")

    def test_interface_pads(self):
        pads = {p["id"]: p for p in self.b["pads"]}
        expect = {"J2": 50, "J5": 8, "J6": 8, "J7": 9, "JP1": 16, "JP2": 2, "JP3": 2, "J4": 8}
        for ref, n in expect.items():
            got = [p for p in self.b["pads"] if p["ref"] == ref]
            self.assertEqual(len(got), n, ref)
        self.assertEqual(len(pads), 103)
        fx = pc.finger_x(REPO)
        self.assertAlmostEqual(pads["J5.1"]["x"], pc.placements(fx)["J5"][0], 2)

    def test_interface_pad_positions_equal_the_boards(self):
        board = {f'{p["ref"]}.{p["pad"]}': (r3(p["x"]), r3(p["y"])) for p in self.raw if p["ref"] in INTERFACE_REFS}
        tool = {p["id"]: (r3(p["x"]), r3(p["y"])) for p in self.b["pads"]}
        self.assertEqual(tool, board)

    def test_interface_pad_nets_are_the_boards_nets(self):
        pads = {p["id"]: p for p in self.b["pads"]}
        self.assertEqual(pads["J5.1"]["net"], "CD0")
        self.assertEqual(pads["J6.2"]["net"], "~{B_RD}")
        self.assertEqual(pads["J6.5"]["net"], "BM0")
        self.assertEqual(pads["J6.4"]["net"], "B_RESET")

    def test_outline_and_extent(self):
        o = self.b["outline"]
        xs = [x for x, _ in o]
        ys = [y for _, y in o]
        self.assertAlmostEqual(max(xs) - min(xs), pc.WIDTH, 3)
        self.assertAlmostEqual(max(ys) - min(ys), pc.HEIGHT + pc.TAB_H, 3)
        self.assertEqual(self.b["origin"], [pc.BX, pc.BY])

    def test_fixed_parts_exclude_the_grid_and_the_strips(self):
        refs = {p["ref"] for p in self.b["fixed"]}
        self.assertTrue({"U1", "U2", "U3", "U4", "U5", "J2", "C3"} <= refs)
        self.assertNotIn("G1", refs)
        self.assertFalse([r for r in refs if r.startswith("RB")])
        u3 = next(p for p in self.b["fixed"] if p["ref"] == "U3")
        self.assertEqual(len(u3["pads"]), 20)

    def test_json_serialisable_and_stable(self):
        a = json.dumps(self.b, sort_keys=True)
        b = json.dumps(pl.board_json(REPO), sort_keys=True)
        self.assertEqual(a, b)


if __name__ == "__main__":
    unittest.main()
