"""The DINO Proto card data that the ProtoSnap app bundles must match what this repo generates.

ProtoSnap lives in its own repo (protosnap-app) and carries copies of the card: the board
(boards/dino-proto.json, read from dino_proto.kicad_pcb), the interface library, the lib symbol
and the schematic fragment that "add the DINO card to my schematic" inserts. proto_card_gen.py and
the PCB stay the source of truth; these tests fail when the app's copies drift from them.

They need a checkout of the app: set PROTOSNAP_APP to its folder. Without it (CI, other machines)
every test skips.
"""
import json
import os
import re

import pytest

import proto_card_gen as pc
from repo_paths import REPO

APP = os.environ.get("PROTOSNAP_APP")
pytestmark = pytest.mark.skipif(not APP or not os.path.isdir(os.path.join(APP or "", "boards")),
                                reason="PROTOSNAP_APP is not set to a protosnap-app checkout")
DATA = os.path.join(APP or "", "boards", "dino-proto")
CORE_KEYS = ("origin", "pitch", "outline", "holes", "strips", "pads", "fixed")      # the app adds id, name, model, size, view
INTERFACE = os.path.join(REPO, "peripherals", "dino_proto_interface")


def read(*parts):
    with open(os.path.join(*parts)) as f:
        return f.read()


def squash(text):
    return re.sub(r"\s+", " ", text).strip()


def test_the_bundled_board_has_the_core_of_a_fresh_export_of_the_card():
    import proto_board_gen as pg                                  # reads the PCB with KiCad's python
    if not os.path.exists(pc.KICAD_PY):
        pytest.skip("KiCad's python")
    mine = pg.board_json()
    theirs = json.load(open(os.path.join(APP, "boards", "dino-proto.json")))
    for k in CORE_KEYS:
        assert mine[k] == theirs[k], f"boards/dino-proto.json differs from the PCB export in '{k}'"


def test_the_bundled_interface_library_is_the_one_in_this_repo_byte_for_byte():
    assert read(DATA, "interface", "dino_proto_interface.kicad_sym") == read(INTERFACE, "dino_proto_interface.kicad_sym")
    assert (read(DATA, "interface", "dino_proto_interface.pretty", "DINO_PROTO_Interface.kicad_mod")
            == read(INTERFACE, "dino_proto_interface.pretty", "DINO_PROTO_Interface.kicad_mod"))


def test_the_bundled_lib_symbol_is_the_interface_symbol_with_the_library_prefix():
    assert squash(read(DATA, "lib_symbol.txt")) == squash(pc.interface_symbol_block("dino_proto_interface:"))


def test_the_schematic_fragment_places_the_four_units_of_the_interface_symbol():
    frag = read(DATA, "schematic_fragment.txt")
    assert frag.count('(lib_id "dino_proto_interface:DINO_PROTO")') == 4
    assert {int(u) for u in re.findall(r"\(unit (\d)\)", frag)} == {1, 2, 3, 4}
    assert '(reference "PROTO1")' in frag
    assert "{PROJECT}" in frag and "{ROOT}" in frag                # the placeholders the app fills in


def test_the_fragment_carries_the_same_rail_labels_as_the_starter_schematic():
    frag = read(DATA, "schematic_fragment.txt")
    ours = re.findall(r'\(global_label "([^"]+)"', pc.guest_schematic())
    theirs = re.findall(r'\(global_label "([^"]+)"', frag)
    assert sorted(set(ours)) == sorted(set(theirs)), (ours, theirs)
