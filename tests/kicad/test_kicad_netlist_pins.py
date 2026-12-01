"""kicad_netlist.build_report on a design whose pin numbers are not numbers.

A design drawn on the Proto card has one symbol whose pins are the card's pads: `J5.1`, `JP2.2`,
`+5V`. build_report sorted pins with int() and crashed on them (2026-11-30)."""
import os

import kicad_netlist as kn
from repo_paths import REPO


def test_pin_key_orders_numbers_numerically_and_puts_pad_names_after():
    pins = ["12", "3", "J5.10", "J5.2", "+5V", "JP2.2", "1"]
    assert sorted(pins, key=kn._pin_key) == ["1", "3", "12", "+5V", "J5.2", "J5.10", "JP2.2"]


def test_build_report_reads_a_design_on_the_proto_card():
    sch = os.path.join(REPO, "peripherals", "dino_proto_serial", "dino_proto_serial.kicad_sch")
    lines = kn.build_report(sch)[0]
    text = "\n".join(lines)
    assert "PROTO1" in text and "J5.1" in text and "U103" in text
