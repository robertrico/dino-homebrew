#!/usr/bin/env python3
"""protosnap_gen.py: the data side of the proto layout tool.

docs/superpowers/specs/2026-11-29-proto-layout-design.md. The exporter turns the
generated card board, a guest KiCad netlist and the stock footprints into one
project.json. The proof is geometric: every hole and pad the tool offers is a
hole or pad that is on the generated board, at the same place.
"""
import json
import os
import sys
import unittest

from repo_paths import NOTES as HERE  # docs/notes: the generators the tests exercise
sys.path.insert(0, HERE)
import proto_card_gen as pc  # noqa: E402
import protosnap_gen as pl  # noqa: E402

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


SERIAL_GUEST = os.path.join(REPO, "protosnap", "test", "fixtures", "serial_card")      # a frozen guest circuit, not a peripheral
SERIAL_SCH = os.path.join(SERIAL_GUEST, "serial_card.kicad_sch")


HAVE_STOCK = os.path.isdir(pc.STOCK_FP)


class TestFootprintText(unittest.TestCase):
    """The footprint reader on text alone: damaged, empty and SMD-only files never raise."""

    def test_smd_only_footprint_falls_back_to_a_box_with_a_warning(self):
        text = ('(footprint "R_0603" (layer "F.Cu")\n (pad "1" smd roundrect (at -0.8 0) (size 0.8 0.9) (layers "F.Cu"))\n'
                ' (pad "2" smd roundrect (at 0.8 0) (size 0.8 0.9) (layers "F.Cu")))')
        spec = pl.footprint_spec_from_text("Resistor_SMD:R_0603", text)
        self.assertEqual(spec["kind"], "box")
        self.assertIn("through-hole", spec["warning"])
        self.assertEqual(len(spec["pads"]), 0)

    def test_unknown_footprint_does_not_raise(self):
        spec = pl.footprint_spec("NoSuchLib:NoSuchPart")
        self.assertEqual(spec["kind"], "box")
        self.assertIn("not found", spec["warning"])

    def test_malformed_footprint_does_not_raise(self):
        spec = pl.footprint_spec_from_text("Lib:Bad", "(footprint \"Bad\" (pad ")
        self.assertEqual(spec["kind"], "box")
        self.assertTrue(spec["warning"])

    def test_footprint_with_no_pads_at_all(self):
        spec = pl.footprint_spec_from_text("Lib:Empty", '(footprint "Empty" (layer "F.Cu"))')
        self.assertEqual(spec["kind"], "box")
        self.assertTrue(spec["warning"])

    def test_rotated_pad_position_is_the_position(self):
        text = '(footprint "X" (pad "1" thru_hole circle (at 2.54 5.08 90) (size 1.8 1.8) (drill 1.0) (layers "*.Cu")))'
        spec = pl.footprint_spec_from_text("Lib:X", text)
        self.assertEqual((spec["pads"][0]["x"], spec["pads"][0]["y"]), (2.54, 5.08))

    def test_a_footprint_with_a_courtyard_and_pads_is_a_dip(self):
        text = ('(footprint "DIP-8_W7.62mm" (fp_rect (start -1.6 -1.3) (end 9.2 9.4) (layer "F.CrtYd"))'
                ' (pad "1" thru_hole rect (at 0 0) (size 1.6 1.6) (drill 0.8) (layers "*.Cu"))'
                ' (pad "2" thru_hole oval (at 0 2.54) (size 1.6 1.6) (drill 0.8) (layers "*.Cu")))')
        spec = pl.footprint_spec_from_text("Package_DIP:DIP-8_W7.62mm", text)
        self.assertEqual(spec["kind"], "dip")
        self.assertEqual(spec["court"], [-1.6, -1.3, 9.2, 9.4])
        self.assertEqual([p["num"] for p in spec["pads"]], ["1", "2"])


@unittest.skipUnless(HAVE_STOCK, "KiCad's stock footprint libraries")
class TestKinds(unittest.TestCase):
    def test_a_dip_switch_is_its_own_kind_so_it_gets_its_own_model(self):
        self.assertEqual(pl._kind("Button_Switch_THT:SW_DIP_SPSTx08_Slide_9.78x22.5mm_W7.62mm_P2.54mm"), "dipsw")
        self.assertEqual(pl._kind("Button_Switch_THT:SW_DIP_SPSTx04_Slide_9.78x12.34mm_W7.62mm_P2.54mm"), "dipsw")
        self.assertEqual(pl._kind("Package_DIP:DIP-16_W7.62mm"), "dip")                      # a chip is still a chip
        self.assertEqual(pl._kind("Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal"), "axial")
        self.assertIn("dipsw", pl._HEIGHT)


class TestFootprintSpecs(unittest.TestCase):
    """Any footprint a guest part uses becomes pads, a courtyard and a kind, read
    from the .kicad_mod files; nothing is a hand-kept table."""

    def test_dip40(self):
        spec = pl.footprint_spec("Package_DIP:DIP-40_W15.24mm")
        pads = {p["num"]: (p["x"], p["y"]) for p in spec["pads"]}
        self.assertEqual(len(pads), 40)
        self.assertEqual(pads["1"], (0.0, 0.0))
        self.assertEqual(pads["21"], (15.24, 48.26))
        self.assertEqual(pads["40"], (15.24, 0.0))
        self.assertEqual(spec["kind"], "dip")
        self.assertIsNone(spec["warning"])
        x0, y0, x1, y1 = spec["court"]
        self.assertTrue(x0 < 0 < 15.24 < x1 and y0 < 0 < 48.26 < y1)

    def test_oscillator_has_the_four_can_pads(self):
        spec = pl.footprint_spec("Oscillator:Oscillator_DIP-8")
        pads = {p["num"]: (p["x"], p["y"]) for p in spec["pads"]}
        self.assertEqual(pads, {"1": (0.0, 0.0), "4": (7.62, 0.0), "5": (7.62, -7.62), "8": (0.0, -7.62)})
        self.assertEqual(spec["kind"], "osc")

    def test_kinds(self):
        want = {"Package_DIP:DIP-14_W7.62mm": "dip", "Package_DIP:DIP-20_W7.62mm": "dip",
                "Connector_PinSocket_2.54mm:PinSocket_1x06_P2.54mm_Vertical": "header",
                "Capacitor_THT:C_Disc_D10.0mm_W2.5mm_P5.00mm": "disc"}
        for fp, kind in want.items():
            self.assertEqual(pl.footprint_spec(fp)["kind"], kind, fp)

    def test_pad_numbers_are_strings_and_drills_are_numbers(self):
        for p in pl.footprint_spec("Package_DIP:DIP-16_W7.62mm")["pads"]:
            self.assertIsInstance(p["num"], str)
            self.assertGreater(p["drill"], 0)

    def test_every_footprint_of_the_serial_card_resolves(self):
        names = {"Package_DIP:DIP-16_W7.62mm", "Package_DIP:DIP-20_W7.62mm", "Package_DIP:DIP-40_W15.24mm",
                 "Package_DIP:DIP-14_W7.62mm", "Oscillator:Oscillator_DIP-8",
                 "Capacitor_THT:C_Disc_D10.0mm_W2.5mm_P5.00mm", "Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P2.50mm",
                 "Connector_PinSocket_2.54mm:PinSocket_1x06_P2.54mm_Vertical"}
        for n in names:
            self.assertIsNone(pl.footprint_spec(n)["warning"], n)


@unittest.skipUnless(HAVE_KICAD, "kicad-cli")
class TestGuest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import tempfile
        cls.tmp = tempfile.mkdtemp()
        cls.serial = pl.guest_json(pl.export_netlist(SERIAL_SCH, os.path.join(cls.tmp, "serial.net")))
        # the starter a New design gets: made fresh, with the interface library beside it as it is in peripherals/
        per = os.path.join(cls.tmp, "peripherals")
        os.makedirs(per)
        pc.write_interface_lib(per, pcb=os.path.join(REPO, "peripherals", "dino_proto", "dino_proto.kicad_pcb"))
        proj = pc.write_guest_project(per, "dino_proto_starter")
        cls.starter = pl.guest_json(pl.export_netlist(os.path.join(proj, "dino_proto_starter.kicad_sch"), os.path.join(cls.tmp, "starter.net")))

    @classmethod
    def tearDownClass(cls):
        import shutil
        shutil.rmtree(cls.tmp)

    def parts(self):
        return {p["ref"]: p for p in self.serial["parts"]}

    def test_serial_parts(self):
        self.assertEqual(sorted(self.parts()), sorted(["C1", "C2", "C3", "C4", "C5", "J1", "J2", "U101", "U102", "U103", "U104", "U105", "Y1"]))
        self.assertEqual(self.parts()["U103"]["value"], "16550")
        self.assertEqual(self.parts()["U103"]["footprint"], "Package_DIP:DIP-40_W15.24mm")

    def test_pin_nets_functions_and_types(self):
        pins = {p["num"]: p for p in self.parts()["U103"]["pins"]}
        self.assertEqual(pins["21"]["net"], "/~{SER_RD}")
        self.assertTrue(pins["21"]["name"])
        self.assertEqual(pins["40"]["net"], "+5V")
        self.assertEqual(pins["20"]["net"], "GND")

    def test_unconnected_pins_have_no_net(self):
        pins = {p["num"]: p for p in self.parts()["U105"]["pins"]}
        self.assertIsNone(pins["3"]["net"])

    def test_special_character_net_names_are_kept_exactly(self):
        names = {p["net"] for part in self.serial["parts"] for p in part["pins"]}
        self.assertTrue({"/~{SER_RD}", "/SD7", "+5V", "GND"} <= names)

    def test_rails_are_marked(self):
        nets = {n["name"]: n for n in self.serial["nets"]}
        self.assertEqual(nets["+5V"]["rail"], "+5V")
        self.assertEqual(nets["GND"]["rail"], "GND")
        self.assertIsNone(nets["/SD7"]["rail"])

    def test_nets_list_their_pins_and_skip_unconnected_singletons(self):
        nets = {n["name"]: n for n in self.serial["nets"]}
        self.assertIn({"ref": "U103", "pin": "21"}, nets["/~{SER_RD}"]["pins"])
        self.assertFalse([n for n in nets if n.startswith("unconnected-")])

    def test_no_proto_in_a_standalone_card(self):
        self.assertIsNone(self.serial["proto"])

    def test_starter_has_its_proto1_and_it_is_not_a_part(self):
        self.assertEqual(self.starter["proto"]["ref"], "PROTO1")
        self.assertNotIn("PROTO1", {p["ref"] for p in self.starter["parts"]})
        self.assertEqual(self.starter["proto"]["pads"].get("+5V"), "+5V")
        self.assertEqual(self.starter["proto"]["pads"].get("GND"), "GND")

    def test_deterministic(self):
        again = pl.guest_json(pl.export_netlist(SERIAL_SCH, os.path.join(self.tmp, "again.net")))
        self.assertEqual(json.dumps(again, sort_keys=True), json.dumps(self.serial, sort_keys=True))


@unittest.skipUnless(HAVE_KICAD, "kicad-cli")
class TestProject(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.p = pl.build_project(SERIAL_GUEST, repo=REPO)

    def test_has_board_guest_and_footprints(self):
        self.assertEqual(set(self.p), {"board", "guest", "footprints", "name"})
        self.assertEqual(len(self.p["board"]["holes"]) > 2000, True)

    def test_every_part_footprint_has_a_spec(self):
        for part in self.p["guest"]["parts"]:
            self.assertIn(part["footprint"], self.p["footprints"])

    def test_fixed_part_footprints_have_specs_too(self):
        for f in self.p["board"]["fixed"]:
            self.assertIn(f["footprint"], self.p["footprints"])

    def test_serialisable(self):
        json.dumps(self.p)

    def test_no_schematic_in_the_directory_is_a_clear_error(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaises(FileNotFoundError):
                pl.build_project(d, repo=REPO)


@unittest.skipUnless(HAVE_KICAD, "kicad-cli")
class TestSerialOnProto(unittest.TestCase):
    """The fixture the JS and e2e suites run on: the serial card as it would be
    built on the proto card (its '138, '245 and '244 are the card's)."""
    @classmethod
    def setUpClass(cls):
        cls.p = pl.serial_on_proto(pl.build_project(SERIAL_GUEST, repo=REPO))
        cls.g = cls.p["guest"]
        cls.pad_ids = {x["id"] for x in cls.p["board"]["pads"]}

    def test_parts_the_card_provides_are_gone(self):
        refs = {x["ref"] for x in self.g["parts"]}
        self.assertTrue({"U103", "U104", "Y1", "J1"} <= refs)
        self.assertFalse(refs & {"U101", "U102", "U105", "J2"})

    def test_binding_uses_only_real_pads_and_real_nets(self):
        nets = {n["name"] for n in self.g["nets"]}
        self.assertEqual(self.g["proto"]["ref"], "PROTO1")
        for pad, net in self.g["proto"]["pads"].items():
            if pad in pc.RAIL_PADS:
                continue
            self.assertIn(pad, self.pad_ids, pad)
            self.assertIn(net, nets, net)

    def test_the_prototypes_objectives_are_bound(self):
        want = {"J6.5": "/SA0", "J6.6": "/SA1", "J6.7": "/SA2", "J6.2": "/~{SER_RD}", "J6.3": "/~{SER_WR}",
                "J6.4": "/SER_MR", "J5.1": "/SD0", "J5.8": "/SD7"}
        for pad, net in want.items():
            self.assertEqual(self.g["proto"]["pads"].get(pad), net, pad)

    def test_nets_list_the_proto_pad_and_the_chip_pin(self):
        nets = {n["name"]: n for n in self.g["nets"]}
        pins = nets["/SA0"]["pins"]
        self.assertIn({"ref": "PROTO1", "pin": "J6.5"}, pins)
        self.assertIn({"ref": "U103", "pin": "28"}, pins)
        self.assertFalse([m for m in pins if m["ref"] in ("U105", "U102", "U101")])

    def test_rails_are_bound_to_the_cards_rail_pads(self):
        for net in pc.RAIL_PADS[:2]:
            self.assertEqual(self.g["proto"]["pads"][net], net)
            members = next(n for n in self.g["nets"] if n["name"] == net)["pins"]
            self.assertIn({"ref": "PROTO1", "pin": net}, members)

    def test_a_net_that_loses_all_but_one_pin_stays_listed(self):
        names = {n["name"] for n in self.g["nets"]}
        self.assertIn("/INTR", names)

    def test_input_project_is_not_mutated(self):
        before = pl.build_project(SERIAL_GUEST, repo=REPO)
        pl.serial_on_proto(before)
        self.assertIsNone(before["guest"]["proto"])
        self.assertIn("U101", {x["ref"] for x in before["guest"]["parts"]})


class TestServer(unittest.TestCase):
    """The local server: the page, the project, and the saved layout. It writes a file, so the
    tests are as much about what it refuses."""

    @classmethod
    def setUpClass(cls):
        import tempfile
        import threading
        cls.tmp = tempfile.mkdtemp()
        cls.web = os.path.join(cls.tmp, "web")
        for d in ("src", "vendor", "assets", "test"):
            os.makedirs(os.path.join(cls.web, d))
        with open(os.path.join(cls.web, "index.html"), "w") as f:
            f.write("<!doctype html><title>ProtoSnap</title>")
        with open(os.path.join(cls.web, "src", "a.js"), "w") as f:
            f.write("export const a = 1;")
        with open(os.path.join(cls.web, "assets", "board.glb"), "wb") as f:
            f.write(b"glTF")
        with open(os.path.join(cls.web, "test", "secret.txt"), "w") as f:
            f.write("not served")
        with open(os.path.join(cls.tmp, "outside.txt"), "w") as f:
            f.write("outside the web root")
        cls.layout = os.path.join(cls.tmp, "layout.json")
        cls.srv = pl.make_server(web_root=cls.web, layout_path=cls.layout, fixture=pl.FIXTURE, port=0)
        cls.port = cls.srv.server_address[1]
        cls.thread = threading.Thread(target=cls.srv.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        import shutil
        cls.srv.shutdown()
        cls.srv.server_close()
        shutil.rmtree(cls.tmp)

    def req(self, method, path, body=None, headers=None, host=None):
        import http.client
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        h = dict(headers or {})
        if host:
            h["Host"] = host
        c.request(method, path, body=body, headers=h)
        r = c.getresponse()
        data = r.read()
        c.close()
        return r.status, dict(r.getheaders()), data

    def save(self, obj, extra=None):
        h = {"Content-Type": "application/json", "X-ProtoSnap": "1"}
        h.update(extra or {})
        return self.req("POST", "/api/layout", body=json.dumps(obj).encode(), headers=h)

    def test_serves_the_page_and_modules_with_the_right_types(self):
        st, h, body = self.req("GET", "/")
        self.assertEqual(st, 200)
        self.assertIn(b"ProtoSnap", body)
        self.assertTrue(h["Content-Type"].startswith("text/html"))
        st, h, _ = self.req("GET", "/src/a.js")
        self.assertEqual(st, 200)
        self.assertTrue(h["Content-Type"].startswith(("text/javascript", "application/javascript")))
        st, h, _ = self.req("GET", "/assets/board.glb")
        self.assertEqual(h["Content-Type"], "model/gltf-binary")

    def test_nothing_is_cached(self):
        _, h, _ = self.req("GET", "/")
        self.assertIn("no-store", h["Cache-Control"])

    def test_project_comes_from_the_fixture(self):
        st, h, body = self.req("GET", "/api/project")
        self.assertEqual(st, 200)
        p = json.loads(body)
        self.assertEqual(set(p), {"board", "guest", "footprints", "name"})

    def test_no_layout_yet_is_a_404_with_json(self):
        if os.path.exists(self.layout):
            os.remove(self.layout)
        st, h, body = self.req("GET", "/api/layout")
        self.assertEqual(st, 404)
        self.assertIn("error", json.loads(body))

    def test_save_then_load_round_trips_and_writes_the_file(self):
        doc = {"version": 1, "parts": {"U1": {"origin": {"x": 1, "y": 2}, "rot": 90}}, "wires": [], "jumpers": []}
        st, _, _ = self.save(doc)
        self.assertEqual(st, 200)
        with open(self.layout) as f:
            self.assertEqual(json.load(f), doc)
        st, _, body = self.req("GET", "/api/layout")
        self.assertEqual(json.loads(body), doc)

    def test_saving_leaves_no_temp_files(self):
        self.save({"version": 1, "parts": {}, "wires": [], "jumpers": []})
        self.assertEqual([f for f in os.listdir(self.tmp) if f.startswith("layout") and f not in ("layout.json", "layouts")], [])
        for root, _dirs, files in os.walk(self.tmp):
            self.assertEqual([f for f in files if ".tmp-" in f], [], root)

    def test_a_save_without_the_header_is_refused(self):
        st, _, _ = self.req("POST", "/api/layout", body=b"{}", headers={"Content-Type": "application/json"})
        self.assertEqual(st, 403)

    def test_a_save_from_another_host_name_is_refused(self):
        st, _, _ = self.req("POST", "/api/layout", body=b"{}", headers={"Content-Type": "application/json", "X-ProtoSnap": "1"},
                            host="evil.example:80")
        self.assertEqual(st, 403)

    def test_reads_from_another_host_name_are_refused_too(self):
        st, _, _ = self.req("GET", "/api/project", host="evil.example")
        self.assertEqual(st, 403)

    def test_bad_bodies_are_400(self):
        h = {"Content-Type": "application/json", "X-ProtoSnap": "1"}
        for body in (b"", b"not json", b"[1,2]", b"42", b"null", b'"s"'):
            st, _, _ = self.req("POST", "/api/layout", body=body, headers=h)
            self.assertEqual(st, 400, body)

    def test_an_oversized_body_is_413(self):
        big = b'{"x":"' + b"a" * (6 * 1024 * 1024) + b'"}'
        st, _, _ = self.req("POST", "/api/layout", body=big, headers={"Content-Type": "application/json", "X-ProtoSnap": "1"})
        self.assertEqual(st, 413)

    def test_wrong_content_type_is_415(self):
        st, _, _ = self.req("POST", "/api/layout", body=b"{}", headers={"Content-Type": "text/plain", "X-ProtoSnap": "1"})
        self.assertEqual(st, 415)

    def test_path_traversal_never_leaves_the_web_root(self):
        for path in ("/../outside.txt", "/%2e%2e/outside.txt", "/src/../../outside.txt", "//etc/passwd", "/..%2foutside.txt",
                     "/src/%2e%2e/%2e%2e/outside.txt", "/\\..\\outside.txt", "/src/a.js%00.png"):
            st, _, body = self.req("GET", path)
            self.assertNotEqual(st, 200, path)
            self.assertNotIn(b"outside the web root", body, path)

    def test_only_the_allowed_top_level_folders_are_served(self):
        for path in ("/test/secret.txt", "/node_modules/x", "/.git/config", "/layout.json"):
            st, _, body = self.req("GET", path)
            self.assertEqual(st, 404, path)
            self.assertNotIn(b"not served", body)

    def test_unknown_paths_and_methods(self):
        self.assertEqual(self.req("GET", "/nope.js")[0], 404)
        for m in ("PUT", "DELETE", "PATCH"):
            self.assertEqual(self.req(m, "/api/layout")[0], 405, m)
        self.assertEqual(self.req("POST", "/api/project", body=b"{}", headers={"X-ProtoSnap": "1"})[0], 405)

    def test_a_directory_is_not_a_file(self):
        self.assertEqual(self.req("GET", "/src/")[0], 404)
        self.assertEqual(self.req("GET", "/assets")[0], 404)

    def test_query_strings_are_ignored_for_files(self):
        self.assertEqual(self.req("GET", "/src/a.js?v=123")[0], 200)


class TestServerGuestMode(unittest.TestCase):
    def test_a_guest_directory_without_a_schematic_is_a_500_with_a_message(self):
        import tempfile
        import threading
        import shutil
        d = tempfile.mkdtemp()
        web = os.path.join(d, "web")
        os.makedirs(web)
        srv = pl.make_server(web_root=web, guest_dir=d, port=0)
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            import http.client
            c = http.client.HTTPConnection("127.0.0.1", srv.server_address[1], timeout=5)
            c.request("GET", "/api/project")
            r = c.getresponse()
            body = json.loads(r.read())
            self.assertEqual(r.status, 500)
            self.assertIn("kicad_sch", body["error"])
            c.close()
        finally:
            srv.shutdown()
            srv.server_close()
            shutil.rmtree(d)

    def test_layout_path_defaults_to_the_guest_directory(self):
        import tempfile
        d = tempfile.mkdtemp()
        try:
            srv = pl.make_server(web_root=d, guest_dir=d, port=0)
            self.assertEqual(srv.layout_path, os.path.join(d, "layout.json"))
            srv.server_close()
        finally:
            import shutil
            shutil.rmtree(d)


NETLIST = """(export (version "E")
  (design (source "x.kicad_sch") (tool "Eeschema"))
  (components
    %s
  )
  (nets
    %s
  ))
"""


def comp(ref, value='"10k"', fp='"Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P7.62mm_Horizontal"'):
    v = f"(value {value})" if value is not None else ""
    f = f"(footprint {fp})" if fp is not None else ""
    return f'(comp (ref "{ref}") {v} {f} (tstamps "abc"))'


def net(name, *nodes):
    body = " ".join(f'(node (ref "{r}") (pin "{p}"){extra})' for r, p, extra in nodes)
    return f'(net (code "1") (name "{name}") (class "Default") {body})'


class TestGuestNetlistEdgeCases(unittest.TestCase):
    """guest_json on netlists KiCad can produce that the serial card never does. It reads text, so it
    needs no KiCad."""

    def run_guest(self, comps, nets):
        import tempfile
        with tempfile.NamedTemporaryFile("w", suffix=".net", delete=False) as f:
            f.write(NETLIST % ("\n    ".join(comps), "\n    ".join(nets)))
        try:
            return pl.guest_json(f.name)
        finally:
            os.remove(f.name)

    def test_a_part_without_a_value_or_a_footprint_field_is_still_a_part(self):
        g = self.run_guest([comp("R1", value=None, fp=None)], [net("N1", ("R1", "1", ""))])
        self.assertEqual(g["parts"][0]["ref"], "R1")
        self.assertEqual(g["parts"][0]["value"], "")
        self.assertEqual(g["parts"][0]["footprint"], "")

    def test_an_empty_footprint_resolves_to_a_box_not_an_error(self):
        spec = pl.footprint_spec("")
        self.assertEqual(spec["kind"], "box")
        self.assertTrue(spec["warning"])

    def test_pins_without_a_function_or_a_type(self):
        g = self.run_guest([comp("R1")], [net("N1", ("R1", "1", ""))])
        pin = g["parts"][0]["pins"][0]
        self.assertEqual((pin["name"], pin["type"], pin["net"]), ("", "", "N1"))

    def test_net_names_with_quotes_slashes_and_unicode_survive(self):
        g = self.run_guest([comp("R1"), comp("R2")], [net("/we\\\"ird~{X}/\u00b5", ("R1", "1", ""), ("R2", "1", ""))])
        self.assertEqual(g["nets"][0]["name"], '/we"ird~{X}/\u00b5')

    def test_two_parts_with_the_same_prefix_sort_naturally(self):
        g = self.run_guest([comp("R10"), comp("R2"), comp("R1")], [net("N", ("R1", "1", ""))])
        self.assertEqual([p["ref"] for p in g["parts"]], ["R1", "R2", "R10"])

    def test_a_net_with_one_pin_stays_listed_and_an_unconnected_one_does_not(self):
        g = self.run_guest([comp("R1")], [net("N1", ("R1", "1", "")), net("unconnected-(R1-Pad2)", ("R1", "2", ""))])
        self.assertEqual([n["name"] for n in g["nets"]], ["N1"])
        self.assertEqual({p["num"]: p["net"] for p in g["parts"][0]["pins"]}, {"1": "N1", "2": None})

    def test_an_empty_netlist_is_an_empty_circuit(self):
        g = self.run_guest([], [])
        self.assertEqual(g, {"parts": [], "nets": [], "proto": None})

    def test_a_power_net_with_a_leading_slash_is_still_a_rail(self):
        g = self.run_guest([comp("R1")], [net("/+5V", ("R1", "1", ""))])
        self.assertEqual(g["nets"][0]["rail"], "+5V")

    def test_the_interface_part_is_never_listed_as_a_part(self):
        g = self.run_guest([comp("PROTO1", fp='"dino_proto_interface:DINO_PROTO_Interface"'), comp("R1")],
                           [net("A", ("PROTO1", "J6.2", ""), ("R1", "1", ""))])
        self.assertEqual([p["ref"] for p in g["parts"]], ["R1"])
        self.assertEqual(g["proto"]["pads"], {"J6.2": "A"})

    def test_garbage_is_a_clear_error_not_a_hang(self):
        import tempfile
        with tempfile.NamedTemporaryFile("w", suffix=".net", delete=False) as f:
            f.write("(export (version")
        try:
            with self.assertRaises(Exception):
                pl.guest_json(f.name)
        finally:
            os.remove(f.name)


class TestServerTimeouts(unittest.TestCase):
    def test_the_default_has_a_finite_timeout(self):
        self.assertIsNotNone(pl._Handler.timeout)
        self.assertLess(pl._Handler.timeout, 60)

    def test_a_client_that_promises_a_body_and_never_sends_it_is_let_go(self):
        import socket
        import tempfile
        import threading
        import shutil
        d = tempfile.mkdtemp()
        srv = pl.make_server(web_root=d, layout_path=os.path.join(d, "layout.json"), fixture=pl.FIXTURE, port=0)
        srv.RequestHandlerClass.timeout = 1.0
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            port = srv.server_address[1]
            s = socket.create_connection(("127.0.0.1", port), timeout=5)
            s.sendall(f"POST /api/layout HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-ProtoSnap: 1\r\n"
                      "Content-Type: application/json\r\nContent-Length: 100\r\n\r\n{".encode())
            s.settimeout(5)
            data = s.recv(4096)          # the server answers or closes; it must not hang
            self.assertTrue(data == b"" or b"HTTP/1." in data)
            s.close()
            self.assertFalse(os.path.exists(os.path.join(d, "layout.json")))
        finally:
            srv.shutdown()
            srv.server_close()
            shutil.rmtree(d)

    def test_other_requests_are_served_while_one_client_stalls(self):
        import socket
        import tempfile
        import threading
        import shutil
        import http.client
        d = tempfile.mkdtemp()
        srv = pl.make_server(web_root=d, layout_path=os.path.join(d, "layout.json"), fixture=pl.FIXTURE, port=0)
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            port = srv.server_address[1]
            slow = socket.create_connection(("127.0.0.1", port), timeout=5)
            slow.sendall(b"GET /api/pro")        # half a request line, then silence
            c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            c.request("GET", "/api/project")
            self.assertEqual(c.getresponse().status, 200)
            slow.close()
        finally:
            srv.shutdown()
            srv.server_close()
            shutil.rmtree(d)


class TestServerLayouts(unittest.TestCase):
    """Named layouts: snapshots beside layout.json that you can list, load, save and delete. The server
    writes files named by the client, so most of these tests are about what it refuses."""

    @classmethod
    def setUpClass(cls):
        import tempfile
        import threading
        cls.tmp = tempfile.mkdtemp()
        cls.web = os.path.join(cls.tmp, "web")
        for d in ("src", "vendor", "assets"):
            os.makedirs(os.path.join(cls.web, d))
        with open(os.path.join(cls.web, "index.html"), "w") as f:
            f.write("<title>x</title>")
        cls.layout = os.path.join(cls.tmp, "proj", "layout.json")
        os.makedirs(os.path.dirname(cls.layout))
        cls.srv = pl.make_server(web_root=cls.web, layout_path=cls.layout, fixture=pl.FIXTURE, port=0)
        cls.port = cls.srv.server_address[1]
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        import shutil
        cls.srv.shutdown()
        cls.srv.server_close()
        shutil.rmtree(cls.tmp)

    def setUp(self):
        import shutil
        shutil.rmtree(os.path.join(os.path.dirname(self.layout), "layouts"), ignore_errors=True)
        if os.path.exists(self.layout):
            os.remove(self.layout)

    def req(self, method, path, obj=None, headers=None, raw=None):
        import http.client
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        path = path.replace(" ", "%20")
        h = {"Content-Type": "application/json", "X-ProtoSnap": "1"}
        h.update(headers or {})
        body = raw if raw is not None else (json.dumps(obj).encode() if obj is not None else None)
        c.request(method, path, body=body, headers=h)
        r = c.getresponse()
        data = r.read()
        c.close()
        return r.status, (json.loads(data) if data else None)

    DOC = {"version": 1, "parts": {"U1": {"origin": {"x": 1, "y": 2}, "rot": 0}}, "wires": [], "jumpers": []}

    def test_empty_to_start_with(self):
        st, body = self.req("GET", "/api/layouts")
        self.assertEqual(st, 200)
        self.assertEqual(body["layouts"], [])
        self.assertIsNone(body["active"])

    def test_save_list_load_delete_round_trip(self):
        st, _ = self.req("POST", "/api/layouts/First try", self.DOC)
        self.assertEqual(st, 200)
        st, body = self.req("GET", "/api/layouts")
        self.assertEqual([l["name"] for l in body["layouts"]], ["First try"])
        self.assertEqual((body["layouts"][0]["parts"], body["layouts"][0]["wires"], body["layouts"][0]["jumpers"]), (1, 0, 0))
        st, doc = self.req("GET", "/api/layouts/First%20try")
        self.assertEqual(st, 200)
        self.assertEqual(doc["parts"]["U1"]["rot"], 0)
        st, _ = self.req("DELETE", "/api/layouts/First%20try")
        self.assertEqual(st, 200)
        self.assertEqual(self.req("GET", "/api/layouts")[1]["layouts"], [])
        self.assertEqual(self.req("GET", "/api/layouts/First%20try")[0], 404)
        self.assertEqual(self.req("DELETE", "/api/layouts/First%20try")[0], 404)

    def test_autosave_with_a_layout_name_also_snapshots_it_and_marks_it_active(self):
        doc = dict(self.DOC, layoutName="Bench A")
        self.assertEqual(self.req("POST", "/api/layout", doc)[0], 200)
        body = self.req("GET", "/api/layouts")[1]
        self.assertEqual(body["active"], "Bench A")
        self.assertEqual([l["name"] for l in body["layouts"]], ["Bench A"])
        self.assertTrue(self.req("GET", "/api/layouts/Bench%20A")[1]["parts"])

    def test_layout_json_is_untouched_by_layouts_calls(self):
        self.req("POST", "/api/layout", dict(self.DOC, layoutName="A"))
        before = open(self.layout).read()
        self.req("POST", "/api/layouts/B", self.DOC)
        self.req("DELETE", "/api/layouts/B")
        self.assertEqual(open(self.layout).read(), before)

    def test_names_that_could_escape_or_confuse_are_refused(self):
        for bad in ("..", "../x", "a/b", "a%2Fb", "%2e%2e", "", ".hidden", "x" * 61, "a\\b", "con\x00"):
            quoted = bad.replace("\x00", "%00")
            st, _ = self.req("POST", "/api/layouts/" + quoted, self.DOC)
            self.assertIn(st, (400, 404), bad)
        self.assertEqual(os.listdir(os.path.dirname(self.layout)), [] if not os.path.exists(os.path.join(os.path.dirname(self.layout), "layouts")) else ["layouts"])
        self.assertEqual(self.req("GET", "/api/layouts")[1]["layouts"], [])
        # nothing was written outside the layouts folder
        self.assertFalse(os.path.exists(os.path.join(self.tmp, "x.json")))

    def test_a_bad_autosave_name_is_ignored_not_fatal(self):
        st, _ = self.req("POST", "/api/layout", dict(self.DOC, layoutName="../evil"))
        self.assertEqual(st, 200)
        self.assertTrue(os.path.exists(self.layout))
        self.assertEqual(self.req("GET", "/api/layouts")[1]["layouts"], [])

    def test_names_are_case_insensitive_one_file(self):
        self.req("POST", "/api/layouts/Alpha", self.DOC)
        self.req("POST", "/api/layouts/alpha", dict(self.DOC, wires=[{"id": "w1"}]))
        body = self.req("GET", "/api/layouts")[1]
        self.assertEqual(len(body["layouts"]), 1)
        self.assertEqual(body["layouts"][0]["wires"], 1)

    def test_post_and_delete_need_the_header_and_json(self):
        self.assertEqual(self.req("POST", "/api/layouts/A", self.DOC, headers={"X-ProtoSnap": "0"})[0], 403)
        self.assertEqual(self.req("DELETE", "/api/layouts/A", headers={"X-ProtoSnap": "0"})[0], 403)
        self.assertEqual(self.req("POST", "/api/layouts/A", self.DOC, headers={"Content-Type": "text/plain"})[0], 415)
        self.assertEqual(self.req("POST", "/api/layouts/A", raw=b"not json")[0], 400)
        self.assertEqual(self.req("POST", "/api/layouts/A", raw=b"[1,2]")[0], 400)

    def test_a_broken_snapshot_file_does_not_break_the_list(self):
        os.makedirs(os.path.join(os.path.dirname(self.layout), "layouts"), exist_ok=True)
        with open(os.path.join(os.path.dirname(self.layout), "layouts", "Bad.json"), "w") as f:
            f.write("{nope")
        self.req("POST", "/api/layouts/Good", self.DOC)
        st, body = self.req("GET", "/api/layouts")
        self.assertEqual(st, 200)
        names = {l["name"]: l for l in body["layouts"]}
        self.assertIn("Good", names)
        self.assertTrue(names["Bad"].get("broken"))
        self.assertEqual(self.req("GET", "/api/layouts/Bad")[0], 500)

    def test_stray_files_in_the_folder_are_not_layouts(self):
        d = os.path.join(os.path.dirname(self.layout), "layouts")
        os.makedirs(d, exist_ok=True)
        for n in ("notes.txt", ".hidden.json", "x.json.tmp-1"):
            open(os.path.join(d, n), "w").write("{}")
        self.assertEqual(self.req("GET", "/api/layouts")[1]["layouts"], [])

    def test_the_old_methods_stay_refused(self):
        self.assertEqual(self.req("PUT", "/api/layouts/A", self.DOC)[0], 405)
        self.assertEqual(self.req("DELETE", "/api/layout")[0], 405)



class TestServerHistory(unittest.TestCase):
    """The safety net: whatever the server overwrites or deletes is kept first, so an empty layout can never
    be the only copy (2026-11-29: a swap overwrote a whole serial-card layout with an empty one)."""

    @classmethod
    def setUpClass(cls):
        import tempfile
        import threading
        cls.tmp = tempfile.mkdtemp()
        cls.web = os.path.join(cls.tmp, "web")
        for d in ("src", "vendor", "assets"):
            os.makedirs(os.path.join(cls.web, d))
        with open(os.path.join(cls.web, "index.html"), "w") as f:
            f.write("<title>x</title>")
        cls.proj = os.path.join(cls.tmp, "proj")
        os.makedirs(cls.proj)
        cls.layout = os.path.join(cls.proj, "layout.json")
        cls.srv = pl.make_server(web_root=cls.web, layout_path=cls.layout, fixture=pl.FIXTURE, port=0)
        cls.port = cls.srv.server_address[1]
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        import shutil
        cls.srv.shutdown()
        cls.srv.server_close()
        shutil.rmtree(cls.tmp)

    def setUp(self):
        import shutil
        shutil.rmtree(os.path.join(self.proj, "layouts"), ignore_errors=True)
        if os.path.exists(self.layout):
            os.remove(self.layout)
        self.saved = (pl.HISTORY_MIN_GAP, pl.HISTORY_KEEP)

    def tearDown(self):
        pl.HISTORY_MIN_GAP, pl.HISTORY_KEEP = self.saved

    def req(self, method, path, obj=None, headers=None):
        import http.client
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        h = {"Content-Type": "application/json", "X-ProtoSnap": "1"}
        h.update(headers or {})
        c.request(method, path.replace(" ", "%20"), body=json.dumps(obj).encode() if obj is not None else None, headers=h)
        r = c.getresponse()
        data = r.read()
        c.close()
        return r.status, (json.loads(data) if data else None)

    @staticmethod
    def doc(n, name=None):
        d = {"version": 1, "parts": {f"U{i}": {"origin": {"x": i, "y": 1}, "rot": 0} for i in range(n)}, "wires": [], "jumpers": []}
        if name:
            d["layoutName"] = name
        return d

    def history(self):
        return self.req("GET", "/api/history")[1]["history"]

    def test_the_accident_an_empty_layout_over_a_full_one_keeps_the_full_one(self):
        pl.HISTORY_MIN_GAP = 10 ** 9              # rate limit off the table: shrinking alone must trigger the backup
        self.req("POST", "/api/layout", self.doc(5, "main"))
        self.req("POST", "/api/layout", self.doc(0, "two"))
        kept = [h for h in self.history() if h["parts"] == 5]
        self.assertTrue(kept, self.history())
        st, doc = self.req("GET", "/api/history/" + kept[0]["file"])
        self.assertEqual(st, 200)
        self.assertEqual(len(doc["parts"]), 5)

    def test_identical_rewrites_make_no_backup(self):
        self.req("POST", "/api/layout", self.doc(3))
        self.req("POST", "/api/layout", self.doc(3))
        self.req("POST", "/api/layout", self.doc(3))
        self.assertEqual(self.history(), [])

    def test_growing_saves_in_a_burst_are_rate_limited_but_the_first_change_is_kept(self):
        pl.HISTORY_MIN_GAP = 10 ** 9
        self.req("POST", "/api/layout", self.doc(1))
        for n in range(2, 8):
            self.req("POST", "/api/layout", self.doc(n))
        self.assertLessEqual(len(self.history()), 2)

    def test_every_change_is_kept_when_the_gap_is_zero(self):
        pl.HISTORY_MIN_GAP = 0
        for n in range(1, 6):
            self.req("POST", "/api/layout", self.doc(n))
        self.assertEqual(len(self.history()), 4)

    def test_deleting_a_named_layout_keeps_a_copy(self):
        self.req("POST", "/api/layouts/Keep me", self.doc(4))
        self.assertEqual(self.req("DELETE", "/api/layouts/Keep me")[0], 200)
        self.assertEqual(self.req("GET", "/api/layouts/Keep me")[0], 404)
        kept = [h for h in self.history() if h["parts"] == 4]
        self.assertTrue(kept)
        self.assertIn("Keep me", kept[0]["stem"])

    def test_overwriting_a_named_snapshot_keeps_the_old_one_when_it_shrinks(self):
        pl.HISTORY_MIN_GAP = 10 ** 9
        self.req("POST", "/api/layouts/Bench", self.doc(6))
        self.req("POST", "/api/layouts/Bench", self.doc(1))
        self.assertTrue([h for h in self.history() if h["parts"] == 6])

    def test_pruning_keeps_only_the_newest(self):
        pl.HISTORY_MIN_GAP = 0
        pl.HISTORY_KEEP = 4
        for n in range(1, 14):
            self.req("POST", "/api/layout", self.doc(n))
        h = self.history()
        self.assertEqual(len(h), 4)
        self.assertEqual(sorted(x["parts"] for x in h), [9, 10, 11, 12])      # the newest four of the replaced versions

    def test_history_files_are_not_layouts_and_names_cannot_escape(self):
        self.req("POST", "/api/layout", self.doc(2, "a"))
        self.req("POST", "/api/layout", self.doc(0, "b"))
        names = {l["name"] for l in self.req("GET", "/api/layouts")[1]["layouts"]}
        self.assertEqual(names, {"a", "b"})                                                  # snapshots only, no history files
        for bad in ("..%2Fx.json", "%2e%2e", "a%2Fb.json", ".hidden.json", "nope.txt", "x" * 200 + ".json"):
            self.assertIn(self.req("GET", "/api/history/" + bad)[0], (400, 404), bad)

    def test_an_empty_layout_is_never_worth_keeping(self):
        pl.HISTORY_MIN_GAP = 0
        self.req("POST", "/api/layout", self.doc(0))
        self.req("POST", "/api/layout", dict(self.doc(0), name="x"))       # changed bytes, still nothing in it
        self.req("POST", "/api/layout", self.doc(3))
        self.assertEqual(self.history(), [])
        self.req("POST", "/api/layouts/Empty", self.doc(0))
        self.req("DELETE", "/api/layouts/Empty")
        self.assertEqual(self.history(), [])

    def test_the_list_is_newest_first_across_different_files(self):
        pl.HISTORY_MIN_GAP = 0
        self.req("POST", "/api/layouts/zzz", self.doc(1))
        self.req("POST", "/api/layouts/zzz", self.doc(2))       # backs up zzz (stem sorts last alphabetically)
        self.req("POST", "/api/layout", self.doc(5))
        self.req("POST", "/api/layout", self.doc(6))            # backs up layout (stem sorts first), and is the newest
        stems = [h["stem"] for h in self.history()]
        self.assertEqual(stems[0], "layout")
        self.assertIn("zzz", stems)
        mt = [h["mtime"] for h in self.history()]
        self.assertEqual(mt, sorted(mt, reverse=True))

    def test_a_restart_with_history_on_disk_still_lists_it(self):
        pl.HISTORY_MIN_GAP = 0
        self.req("POST", "/api/layout", self.doc(2))
        self.req("POST", "/api/layout", self.doc(3))
        before = self.history()
        self.assertEqual(len(before), 1)
        self.assertEqual(pl.list_history(self.layout), before)


class TestServerOpenFile(unittest.TestCase):
    """Open a KiCad project from a file dialog. The server shows the dialog itself and opens only what it returns,
    so the page never supplies a path. The dialog is a stub here."""

    @classmethod
    def setUpClass(cls):
        import tempfile
        import threading
        cls.tmp = tempfile.mkdtemp()
        cls.repo = os.path.join(cls.tmp, "repo")
        cls.per = os.path.join(cls.repo, "peripherals")
        cls.elsewhere = os.path.join(cls.tmp, "elsewhere")
        cls.web = os.path.join(cls.tmp, "web")
        for d in ("src", "vendor", "assets"):
            os.makedirs(os.path.join(cls.web, d))
        open(os.path.join(cls.web, "index.html"), "w").write("<title>x</title>")

        def project(root, name, proto=True):
            d = os.path.join(root, name)
            os.makedirs(d)
            open(os.path.join(d, name + ".kicad_pro"), "w").write("{}")
            open(os.path.join(d, name + ".kicad_sch"), "w").write("(kicad_sch (lib_id \"dino_proto_interface:DINO_PROTO\"))" if proto else "(kicad_sch)")
            return d
        cls.start = project(os.path.join(cls.repo, "peripherals"), "dino_proto_serial")
        cls.other = project(cls.elsewhere, "my_regs")                      # outside the repo: any folder will do
        cls.plain = project(cls.elsewhere, "no_card", proto=False)
        open(os.path.join(cls.other, "layout.json"), "w").write(json.dumps({"parts": {"U1": {}}, "wires": [], "jumpers": []}))
        cls.srv = pl.make_server(web_root=cls.web, guest_dir=cls.start, port=0, repo=cls.repo)
        cls.port = cls.srv.server_address[1]
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        import shutil
        cls.srv.shutdown()
        cls.srv.server_close()
        shutil.rmtree(cls.tmp)

    def setUp(self):
        import shutil
        self.srv.guest_dir = self.start
        self.srv.layout_path = os.path.join(self.start, "layout.json")
        self.srv.picker = lambda start: None
        for d in os.listdir(self.per):
            if d != "dino_proto_serial":
                shutil.rmtree(os.path.join(self.per, d))

    def req(self, method, path, obj=None, headers=None):
        import http.client
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        h = {"Content-Type": "application/json", "X-ProtoSnap": "1"}
        h.update(headers or {})
        c.request(method, path, body=json.dumps(obj if obj is not None else {}).encode(), headers=h)
        r = c.getresponse()
        data = r.read()
        c.close()
        return r.status, (json.loads(data) if data else None)

    def pick(self, path):
        self.srv.picker = lambda start: path

    def test_picking_a_project_switches_to_it_wherever_it_lives_and_reads_its_own_layout(self):
        self.pick(os.path.join(self.other, "my_regs.kicad_pro"))
        st, body = self.req("POST", "/api/open-file")
        self.assertEqual(st, 200)
        self.assertEqual((body["ok"], body["dir"]), (True, "my_regs"))
        self.assertEqual(self.srv.guest_dir, self.other)
        self.assertEqual(self.req("GET", "/api/layout")[1]["parts"], {"U1": {}})

    def test_the_dialog_starts_in_the_folder_that_holds_the_current_design_so_its_neighbours_are_in_view(self):
        seen = []
        self.srv.picker = lambda start: seen.append(start)
        self.req("POST", "/api/open-file")
        self.assertEqual(seen, [self.per])

    def test_cancelling_the_dialog_changes_nothing(self):
        st, body = self.req("POST", "/api/open-file")
        self.assertEqual((st, body), (200, {"cancelled": True}))
        self.assertEqual(self.srv.guest_dir, self.start)

    def test_a_project_without_the_card_in_it_is_refused_with_the_reason(self):
        self.pick(os.path.join(self.plain, "no_card.kicad_pro"))
        st, body = self.req("POST", "/api/open-file")
        self.assertEqual(st, 400)
        self.assertIn("PROTO1", body["error"])
        self.assertEqual(self.srv.guest_dir, self.start)

    def test_anything_that_is_not_a_kicad_project_file_is_refused(self):
        for bad in (os.path.join(self.other, "layout.json"), os.path.join(self.other, "my_regs.kicad_sch"), self.other,
                    os.path.join(self.other, "missing.kicad_pro"), "", None):
            self.pick(bad)
            st, body = self.req("POST", "/api/open-file")
            if bad in ("", None):
                self.assertEqual(body, {"cancelled": True}, repr(bad))
            else:
                self.assertEqual(st, 400, repr(bad))
        self.assertEqual(self.srv.guest_dir, self.start)

    def test_a_dialog_that_fails_is_reported_not_fatal(self):
        def boom(start):
            raise RuntimeError("no display")
        self.srv.picker = boom
        st, body = self.req("POST", "/api/open-file")
        self.assertEqual(st, 500)
        self.assertIn("no display", body["error"])
        self.assertEqual(self.req("GET", "/api/layout")[0] in (200, 404), True)

    def test_it_needs_the_header_and_json_and_the_page_cannot_name_a_path(self):
        self.pick(os.path.join(self.other, "my_regs.kicad_pro"))
        self.assertEqual(self.req("POST", "/api/open-file", headers={"X-ProtoSnap": "0"})[0], 403)
        self.assertEqual(self.req("POST", "/api/open-file", headers={"Content-Type": "text/plain"})[0], 415)
        st, body = self.req("POST", "/api/open-file", {"path": os.path.join(self.plain, "no_card.kicad_pro")})
        self.assertEqual(body["dir"], "my_regs")                              # the client's path is ignored; only the dialog's answer counts

    def test_the_old_list_and_switch_endpoints_are_gone(self):
        self.assertEqual(self.req("GET", "/api/projects")[0], 404)
        self.assertEqual(self.req("POST", "/api/open", {"dir": "x"})[0], 405)

    def test_new_design_writes_a_starter_project_and_never_overwrites(self):
        st, body = self.req("POST", "/api/new-design", {"name": "blank"})
        self.assertEqual((st, body["dir"]), (200, "dino_proto_blank"))
        sch = os.path.join(self.per, "dino_proto_blank", "dino_proto_blank.kicad_sch")
        self.assertIn("DINO_PROTO", open(sch).read())
        self.assertEqual(self.srv.guest_dir, os.path.join(self.per, "dino_proto_blank"))          # and it is the open design now
        open(sch, "a").write("; hand work")
        self.assertEqual(self.req("POST", "/api/new-design", {"name": "blank"})[0], 409)
        self.assertIn("; hand work", open(sch).read())
        self.assertEqual(self.req("POST", "/api/new-design", {"name": "serial"})[0], 409)

    def test_new_design_names_must_be_plain(self):
        for bad in ("", "..", "../x", "a/b", "a b", ".hidden", "x" * 41, 5, None, "dino_proto_"):
            self.assertEqual(self.req("POST", "/api/new-design", {"name": bad})[0], 400, repr(bad))
        self.assertEqual(sorted(os.listdir(self.per)), ["dino_proto_serial"])
        self.assertEqual(self.req("POST", "/api/new-design", {"name": "dino_proto_ok1"})[1]["dir"], "dino_proto_ok1")

    def test_the_fixture_server_has_one_design_and_refuses_both(self):
        import threading
        os.makedirs(os.path.join(self.tmp, "fx"), exist_ok=True)
        srv = pl.make_server(web_root=self.web, layout_path=os.path.join(self.tmp, "fx", "layout.json"), fixture=pl.FIXTURE, port=0, repo=self.repo)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        old, self.port = self.port, srv.server_address[1]
        try:
            self.pick(os.path.join(self.other, "my_regs.kicad_pro"))
            self.assertEqual(self.req("POST", "/api/open-file")[0], 400)
            self.assertEqual(self.req("POST", "/api/new-design", {"name": "blank"})[0], 400)
        finally:
            self.port = old
            srv.shutdown()
            srv.server_close()


if __name__ == "__main__":
    unittest.main()

