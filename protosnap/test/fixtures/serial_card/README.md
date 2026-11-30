# serial_card: a frozen test input

The schematic of the retired DINO serial card (16550 UART, 7406, '138, '245,
'244, a 3.6864 MHz can, an FTDI header), kept as a real-world *guest circuit*
for ProtoSnap's tests: parsing a netlist, reading footprints, binding a design
to the Proto card's pads. It is a fixture, not a peripheral: nothing here is
built, and nothing in `peripherals/` may depend on it.

The card itself is in git history (the last commit that has `peripherals/dino_serial/`).
