#!/usr/bin/env python3
"""proto_fit_gen.py: the fit-test slab of the proto card.

The slab is the card's exact outline, flat, 1.6 mm, printed on the Core One
(250 x 220 mm bed) to prove the clearance and the tab in the Sullins socket
before a board is ordered (Rico, 2026-11-29). The file must be the card as
proto_card_gen.py draws it today and must fit the bed.
"""
import os
import struct
import sys
import unittest

from repo_paths import NOTES as HERE  # docs/notes: the generators the tests exercise
sys.path.insert(0, HERE)
import proto_card_gen as pc  # noqa: E402

REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
STL = os.path.join(REPO, "peripherals", "dino_proto", "dino_proto_fit_test.stl")
BED_X, BED_Y = 250.0, 220.0
THICKNESS = 1.6


def bbox(path):
    """(min, max) per axis of a binary STL."""
    with open(path, "rb") as f:
        data = f.read()
    n = struct.unpack_from("<I", data, 80)[0]
    assert len(data) == 84 + 50 * n, "not a binary STL"
    lo, hi = [1e9] * 3, [-1e9] * 3
    for i in range(n):
        v = struct.unpack_from("<12f", data, 84 + 50 * i)
        for k in range(3):
            for j in range(3):
                x = v[3 + 3 * j + k]
                lo[k], hi[k] = min(lo[k], x), max(hi[k], x)
    return lo, hi


class TestFitSlab(unittest.TestCase):
    def test_slab_is_the_card_outline_as_drawn(self):
        lo, hi = bbox(STL)
        self.assertAlmostEqual(hi[0] - lo[0], pc.WIDTH, 2)
        self.assertAlmostEqual(hi[1] - lo[1], pc.HEIGHT + pc.TAB_H, 2)
        self.assertAlmostEqual(hi[2] - lo[2], THICKNESS, 3)

    def test_slab_prints_flat_on_the_core_one(self):
        lo, hi = bbox(STL)
        self.assertLessEqual(hi[0] - lo[0], BED_X - 2.0)
        self.assertLessEqual(hi[1] - lo[1], BED_Y)


if __name__ == "__main__":
    unittest.main()
