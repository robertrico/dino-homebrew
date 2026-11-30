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

HERE = os.path.dirname(os.path.abspath(__file__))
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


if __name__ == "__main__":
    unittest.main()
