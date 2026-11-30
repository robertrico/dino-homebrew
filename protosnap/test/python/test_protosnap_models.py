#!/usr/bin/env python3
"""protosnap_models_gen.py: generic 3D parts for the layout tool's prototype.

Pin 1 sits at the origin, pins run down +y in the left column and back up the
right column, like the KiCad DIP footprints: DIP-40 W15.24 has pads at x = 0
and 15.24, y = 0 .. 19 * 2.54. z = 0 is the board face.
"""
import os
import sys
import importlib.util
import unittest

from repo_paths import NOTES as HERE  # docs/notes: the generators the tests exercise
sys.path.insert(0, HERE)
import protosnap_models_gen as m  # noqa: E402

PITCH = 2.54


def size(shape):
    s = shape.bounding_box().size
    return s.X, s.Y, s.Z


HAVE_B123D = importlib.util.find_spec('build123d') is not None


class TestModels(unittest.TestCase):
    @unittest.skipUnless(HAVE_B123D, 'build123d')
    def test_dip40_spans_its_pins(self):
        x, y, z = size(m.dip(40, 15.24))
        self.assertAlmostEqual(x, 15.24 + 0.5, delta=2.0)      # two pin columns plus the body overhang
        self.assertAlmostEqual(y, 19 * PITCH, delta=3.0)
        self.assertTrue(4.0 < z < 12.0)

    def test_dip_pin_count_and_columns(self):
        for n, w in ((14, 7.62), (20, 7.62), (40, 15.24)):
            pins = m.dip_pin_positions(n, w)
            self.assertEqual(len(pins), n)
            self.assertEqual(pins[0], (0.0, 0.0))
            self.assertEqual(pins[n // 2 - 1], (0.0, (n // 2 - 1) * PITCH))
            self.assertEqual(pins[n // 2], (w, (n // 2 - 1) * PITCH))      # pin n/2+1 is across from pin n/2
            self.assertEqual(pins[-1], (w, 0.0))

    @unittest.skipUnless(HAVE_B123D, 'build123d')
    def test_header_1x6_is_one_row_of_six(self):
        x, y, z = size(m.header(6))
        self.assertAlmostEqual(y, 5 * PITCH, delta=3.0)
        self.assertTrue(x < 4.0)

    def test_disc_cap_has_two_leads(self):
        self.assertEqual(len(m.disc_cap_pin_positions(5.0)), 2)
        self.assertEqual(m.disc_cap_pin_positions(5.0)[1][0], 5.0)

    def test_half_can_has_pins_1_4_5_8(self):
        pins = m.oscillator_pin_positions()      # as KiCad's Oscillator_DIP-8
        self.assertEqual(pins, {"1": (0.0, 0.0), "4": (7.62, 0.0), "5": (7.62, -7.62), "8": (0.0, -7.62)})

    @unittest.skipUnless(HAVE_B123D, 'build123d')
    def test_write_all_writes_non_empty_stls(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            files = m.write_all(d)
            self.assertIn("generic_dip40.stl", files)
            for f in files:
                self.assertGreater(os.path.getsize(os.path.join(d, f)), 500)


class TestNewParts(unittest.TestCase):
    """The parts dino_proto_io needs and had no model for: the 8-way DIP switch
    (SW_DIP_SPSTx08, 9.78 x 22.5 mm body on 7.62 mm rows), the axial resistor
    (R_Axial_DIN0207, 10.16 mm pitch, laid flat) and the 2.50 mm disc cap."""

    def test_the_switch_has_sixteen_pins_down_two_columns_like_the_footprint(self):
        pins = m.dip_switch_pin_positions(8)
        self.assertEqual(len(pins), 16)
        self.assertEqual(pins[0], (0.0, 0.0))
        self.assertEqual(pins[7], (0.0, 7 * PITCH))
        self.assertEqual(pins[8], (7.62, 7 * PITCH))
        self.assertEqual(pins[15], (7.62, 0.0))

    @unittest.skipUnless(HAVE_B123D, 'build123d')
    def test_the_switch_body_is_the_footprints_size_and_centred_on_its_pins(self):
        bb = m.dip_switch(8).bounding_box()
        self.assertAlmostEqual(bb.size.X, 9.78, delta=0.15)             # the body width, wider than the pin rows
        self.assertAlmostEqual(bb.size.Y, 22.5, delta=0.2)
        self.assertAlmostEqual((bb.min.X + bb.max.X) / 2, 3.81, delta=0.1)
        self.assertAlmostEqual((bb.min.Y + bb.max.Y) / 2, 7 * PITCH / 2, delta=0.1)
        self.assertAlmostEqual(bb.min.Z, -m.LEG, delta=0.01)              # pins go 3 mm into the board
        self.assertGreater(bb.max.Z, m.SW_SLIDER_TOP_Z)                   # the sliders stand above the body

    def test_the_resistor_is_laid_flat_between_its_two_pads(self):
        self.assertEqual(m.axial_pin_positions(10.16), [(0.0, 0.0), (10.16, 0.0)])

    @unittest.skipUnless(HAVE_B123D, 'build123d')
    def test_the_resistor_body_is_a_cylinder_of_the_footprints_size_between_the_pads(self):
        bb = m.resistor_axial(10.16).bounding_box()
        self.assertAlmostEqual(bb.size.X, 10.16 + 0.5, delta=0.1)         # lead to lead
        self.assertAlmostEqual(bb.size.Y, 2.5 + 0.12, delta=0.15)         # the body is 2.5 mm across (bands a hair more)
        self.assertAlmostEqual(bb.min.Z, -m.LEG, delta=0.01)
        self.assertAlmostEqual(bb.max.Z, m.RES_AXIS_Z + 1.25 + 0.06, delta=0.1)
        self.assertEqual(len(m.RES_BANDS), 4)
        for off in m.RES_BANDS:
            self.assertLess(abs(off), 6.3 / 2)                            # every band is on the body

    @unittest.skipUnless(HAVE_B123D, 'build123d')
    def test_the_small_disc_cap_is_five_millimetres_across_on_two_and_a_half_mm_leads(self):
        self.assertEqual(m.disc_cap_pin_positions(2.5), [(0.0, 0.0), (2.5, 0.0)])
        bb = m.disc_cap(2.5, radius=2.5).bounding_box()
        self.assertAlmostEqual(bb.size.X, 5.0, delta=0.1)
        self.assertAlmostEqual(bb.size.Y, 2.5, delta=0.1)
        self.assertAlmostEqual((bb.min.X + bb.max.X) / 2, 1.25, delta=0.05)
        big = m.disc_cap(5.0).bounding_box()                              # the existing 10 mm disc is unchanged
        self.assertAlmostEqual(big.size.X, 10.0, delta=0.1)

    @unittest.skipUnless(HAVE_B123D, 'build123d')
    def test_write_all_writes_the_three_new_files(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            files = m.write_all(d)
            for f in ("dip_switch8.stl", "resistor_axial_p10.stl", "disc_cap_p2_5.stl"):
                self.assertIn(f, files)
                self.assertGreater(os.path.getsize(os.path.join(d, f)), 500)

    def test_the_page_colours_the_resistor_by_the_same_numbers_the_generator_used(self):
        js = open(os.path.join(HERE, "..", "..", "protosnap", "src", "parts3d.js")).read()
        import re
        bands = [float(x) for x in re.search(r"RES_BANDS = \[([^\]]*)\]", js).group(1).split(",")]
        self.assertEqual(bands, m.RES_BANDS)
        self.assertAlmostEqual(float(re.search(r"RES_AXIS_Z = ([0-9.]+)", js).group(1)), m.RES_AXIS_Z)
        self.assertAlmostEqual(float(re.search(r"SW_SLIDER_TOP_Z = ([0-9.]+)", js).group(1)), m.SW_SLIDER_TOP_Z)


if __name__ == "__main__":
    unittest.main()
