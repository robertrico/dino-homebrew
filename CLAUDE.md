# CLAUDE.md — DINO (Discrete Integrated Numeric Operator)

An 8-bit CPU built from discrete 74-series logic on breadboards, designed in
KiCad. Split out of the `hardware` portfolio repo on 2026-07-28 with full
history preserved.

This file states what the machine IS. What it was believed to be and turned
out not to be lives in `.git/sdd/MISTAKES_MISSTEPS.md`, dated. A retraction
goes there, not here; here the corrected fact replaces the wrong one.

## READ `.git/sdd/HANDOFF.md` FIRST

Rico, 2026-09-27: any session in this repo starts by reading
`.git/sdd/HANDOFF.md` -- the live bench state, where the probes are, and
the exact next action. It supersedes anything below that it contradicts.
Rewrite it at the end of each session.

## How this document is written

Every claim is one of three things, and says which:

- **fact** — measured, run, or extracted from the netlist, with the source
  named. Reproducible.
- **inference** — follows from a fact by reasoning.
- **open** — not known. Named so nobody treats it as settled.

A number without a source is not a measurement: delete it or go measure it.

## Working rules — these override default behaviour

1. **Never commit or push without an explicit ask.** Rico commits.
2. **TDD.** Host-testable logic gets a host test first, RED before GREEN.
3. **Rico burns the ROMs** (TL866). Tools verify; they never program.
4. **Netlist-verify before naming a pin or encoding anything.** Never
   write an assertion or a landing list from a reading of the schematic
   or from a pin list in a note — extract it first:

       python3 -c "import sys;sys.path.insert(0,'docs/notes');\
       from kicad_netlist import build_report;\
       print(*build_report('dino_v0_0_2/program_counter.kicad_sch')[0],sep='\n')"

   Two seconds, authoritative.
5. **Schematics first.** Draw it, then wire it, then prove it on the bench.
6. **Work in the main checkout, not a worktree.** Rico, 2026-09-07. The
   bench runs `make load-hello` / `make monitor` from
   `/Users/hambook/Development/dino-homebrew`; `.claude/settings.json`
   sets `worktree.bgIsolation = none`. If a worktree exists, fast-forward
   `main` to it and remove it.
7. **Announce every bench run** — what runs, the hardware state assumed
   (which ROM is seated, caps, probes, reset), what each outcome means —
   and wait for "go". One test, one read-out per turn. Rico ends sessions.
8. **Say which ROM is in `U24` with every reading.** The coverage and test
   images HALT at their own end; the monitor never halts.

## Status, as of 2026-10-06

**FACT — the machine is complete, executes from RAM, has a memory map, a
serial card and a ROM monitor.** Phases B (stack), C (CALL/RET), D
(execute-from-RAM), E (I/O window + DIP card), F (174-instruction ISA), G
(serial card) and G_0 (monitor) are on silicon and drawn. Instruments:
Siglent SDS1204X-E, DSLogic Plus LA (16 ch at 100 MHz in buffer mode,
2026-10-06 CSV headers), DMM, TL866. The ATmega rig is retired (see
"Retired"). The machine has three twins: the breadboard, the netlist
simulation `netsim/` and the FPGA twin (see "The twins").

**FACT — interrupts work (2026-10-06).** The INT core (U80-U87), the
serial card's 7406N (U104) and the ~{IRQ} jumper are wired; every rung of
PHASE_INT SECTION 4 passes at 1.024 MHz: `intmask 0x39`, `inthalt 0x5A`,
`intcount` one interrupt per loop, `intaddrsw` opcode addresses only,
`intflags 0x5A` (10/10 at 1.024 MHz and 500 kHz), `intser` echo. One soft
vector, `0x9090` in RAM: INT pushes PC and jumps there; whoever EIs plants
`JMP handler`. `PROG_imon` is the monitor's language with input on the
RDA interrupt, a 16-byte ring, Ctrl-C break (SECTION "The monitor").

**FACT — SCELBAL BASIC runs on DINO (2026-10-06, on the breadboard).**
`PROG_basic` (crc `0xC34C`): `PROG_imon` verbatim at 0x0000, then SCELBAL
(8008, 1974) translated by `docs/notes/scelbal_xlate.py` into
`asm/basic.asm` (GENERATED). `G 0A00` cold, `G 0A03` warm. On silicon:
HELLO/GOTO loop, LIST, Ctrl-C, `PRINT 2/3` = ` 0.6666667` (the 8008's
digits), `PRINT PEEK(16384)` = 28. Host: byte-for-byte transcripts
against the original on `i8008.py` (`test_scelbal_dino.py`, 93% of the
8008 code executed). U24 is a 28C256 but only 16K is decoded (A14 = M14,
`~CE` needs M14 = 0); ~700 bytes free. Design, rulings, wishlist:
`.git/sdd/PHASE_BASIC.md`.

**FACT — the ISA is bench-proven at 1.024 MHz.** `PROG_isa` reads `0xB4`
(147 subtests), `PROG_isalive` `0xB4` every run, `PROG_isasoak` `0x00` on
50 consecutive runs (470,400 subtest executions), 2026-09-01 after the
GND/VCC starring; `0xB4` and `0x00` again on 2026-09-29 on the interrupt
microcode with the write gate in.

Microcode in the sockets: `U9 0x4102  U15 0x9BC4  U23 0x8A40`, the carry
microcode, burned 2026-10-06 (`isa 0xB4` x10, `isasoak 0x00` x10,
`carry 0xAD` x10). Pinned in `test_microcode_gen.py`; every row outside
0x96-0x99 is byte-identical to the 0x0C0A interrupt image (`test_carry.py`
pins it).

**FACT — ADC/SBB/ACI/SBI work (2026-10-06).** `U76` ('157, ALU board)
picks the '382's CN: `S <- CW16` (`U23.11`), `I0a <- FLAG_C` (`U49.2`),
`I1a <- ALU_CIN` (`U50.13`, the NAND term), `Za -> ALU_CN` (`U38.15`).
`CW16` is low only on the ALU rows of `0x96 ADC`, `0x97 SBB`, `0x98 ACI`,
`0x99 SBI`; `check_word` refuses it anywhere but `src=ALU` with
ADD/SUB/BSUB. `PROG_carry` `0xAD`: 12 subtests x 256 passes, each op with
the carry flipping across it, 10/10 at 1.024 MHz.

Coverage images and their expected `OB` (all oracle-computed, all
bench-green on the dates in `roms/README.md`):

    mardisc 0x6B  pads 0x40  mem 0xC5  flow 0x39  alu 0x39  loop 0x15
    PROG 0x4D     sp1 0x2C   sp2 0x53  sp3 0x2C   sp 0x27
    calladdr 0x5C callraw 0x2A call 0x4B stack 0x27  ramexec 0x6E
    window 0x5A   dip 0x4D   suite (SW1 = 1..12 selects)  test3 0x4D
    romsoak 0x00  serid 0x55 serid_aa 0xAA serlsr 0x60 seriir 0xC1
    serloop 0x53  sertx "DINO" on the host  serrx echo   isa 0xB4
    intmask 0x39  inthalt 0x5A  intflags 0x5A  intaddrsw 0x40/42/43/45
    intcount "MI" per loop  intser echo  (all UNORACLED, terminal-read)
    carry 0xAD

`NOP` is the only opcode that has never executed on silicon, by design.
22 further instructions and the 15-opcode `OUT_` family have never
executed (microcode-soft, PHASE_F.md RESULT 7). Say which kind of unrun
an instruction is: hardware-unproven or microcode-soft.

**FACT — RAM 0x8000-0xFFFF is proven whole** (Rico, 2026-09-07): data
lands and reads back, instructions fetch, across all 32K. The monitor
reserves 0x80E0-0x80FF (its variables and the stack a RET needs).

**FACT — ROM is readable as data** (2026-09-05): `PROG_test3` 0x4D,
`PROG_romsoak` 0x00 (65,536 reads). As built: `ROM_BUF_ON = NOR(READS_IDLE,
~ROM_SEL)` on `U22` g4, `~ROM_BUF_EN -> U19.19 and U24.22`, `LE_MDR =
NAND(+5V, READS_IDLE)` on `U39` g2, `~RAM_OE_G = NAND(RAM_OE_ON, M15)` on
`U74` g3. Path in `.git/sdd/PHASE_G_0.md` SECTION 2.

**FACT — a RET fetched from RAM was latching 0xFF; cause found and fixed in
copper 2026-09-29.** The FETCH row's transparent IR moves the microcode
address during CLK-low; the DST decoder output `U30.7` (code 111 =
`~RAM_LOAD`) runts 14-16 ns on some opcode transitions; the write gate
`NAND(WRITE_DIR, ~CLK)` is open then; the RAM gets a 14 ns `~WE` at PC's
address with its own byte on the bus; the cell survives, the chip's output
is wrong until the next address change, and IR latches 0xFF. From ROM the
same runt is harmless (`M15` = 0). The same runt reached `~IO_WR` and wrote
0x00 into `[MAR]` at every RESET. **Fix, in copper and drawn (2026-09-29,
ERC 0):** the write strobe is gated off in T-state 0, the only state with
the IR open:

    ~RAM_WRITE_EN = NAND(WRITE_DIR, WR_GATE)      WR_GATE = NOR(CLK, ~TO0)
    U62 g4:  11 <- CLK   12 <- ~{TO0} (U56.4)   13 = WR_GATE -> U51.4
    U56 3->4: TO0 (U7.15, one-hot state 0, active low) -> ~{TO0}
    sheets: control_word (U62 g4), root (U56 sec 2), memory (U51.4 label)

Witnesses: `retlda` 40/40 return (was 7/8 halting), no `~WE` pulse under
59 ns in 10 runs on a pulse trigger, `step2`/`retmvi`/`retcrlf`/`callret`/
`retinr`/`retldam`/`rethlsp` 5/5, `bigxfer` returns, a byte planted at
0x8200 survives halt + RESET. Copper beeped against the drawing, six
pins good (2026-09-29). An alternative form, `AND(WRITE_DIR, TO0)` on
`U69` g2 into `U51.5`, is recorded and not built. Record:
`.git/sdd/RAM_RET_FETCH.md`.

**OPEN:**
- `SERIAL_RX_A0.md`: a received byte sometimes read wrong; a 74LS244 at
  the UART stops it on the bench, cause not proven. The fault (2026-11-27,
  Rev 1.0, the card on a breadboard on jumper wires;
  `.git/sdd/tools/uart_witness.py`, scope captures in
  `docs/captures/rev1_0/2026-11-27_ffscope_*`): on the read that clears
  data-ready the 16550 presents register 001 (IER) and the CPU gets
  data AND IER; `~RD`'s falling edge starts a ~60 MHz ring on the card's
  ground and every low input, A0 to 1.2 V; the 16550 was also Master Reset
  in mid-run. Old breadboard, best state: first read of 0xFF wrong 12%
  (0.6% with 200 ohm in `~RD`), typed digits wrong 0.09% FIFO off, 1.75%
  FIFO on. **2026-11-28, a 74LS244 added beside `U103` on the same breadboard
  card, nothing else changed** (enables grounded; A0-A2, `~RD`, `~WR`, then `RESET_B` to
  MR, all from the slot through it; no series resistor, no caps; U24 =
  PROG_basic, `J14` 1-2; `docs/captures/rev1_0/2026-11-28_uart_witness.log`):
  with five signals buffered and MR direct, 1 wrong first read in 2400, 2
  Master Resets and 1 hang in 9 runs; with MR buffered too, 0 wrong in
  4000 first reads, 0 resets in 10 runs, typed digits 0 wrong in 9000 FIFO
  off and 0 in 9000 FIFO on. The same card without the '244 is the 11-27 numbers above. Open: 10
  runs are a small count for the resets (2 in 9 before); the '244 is `U105`, drawn in the serial card's schematic 2026-11-28 (the design was retired from the tree 2026-11-30; it is in git history) (ERC 0 errors,
  the 3 old warnings; netlist as built; FPGA twin with it in J2's card:
  132/132 vs the oracle and the nine `--cards` runs byte-identical to
  10-30; its `.kicad_pcb` did not have it yet).
  Measured with a 5 cm probe ground (null +-0.08 V): A0 at `U103.28` rides
  at 0.20 V and peaks 0.44-0.64 V, 34-36 ns after `~RD` falls, four
  captures, none above 0.8 V. A clip-lead probe reads 0.25-1.2 V of pickup
  on its own ground here and over-read this pin's peak by about 0.18 V
  (x1.3) on the day. Estimate, not measured (Rico's ruling, 11-28): the
  11-27 clip-lead 1.04-1.20 V without the '244 was about 0.8-1.0 V at the
  pin, so the buffer takes a third to a half off the spike; "grounds
  0.5 V apart" is dropped. Closed on the counts (SERIAL_RX_A0.md 36-41). The ROMs still turn the FIFO on
  and read once; no ROM change is needed on this evidence.
- One halt at PC 0x000x mid serial payload, 2026-09-29, once; RESET not
  probed at the time. ROM bytes 0x0001/0x0004 are 0xFF operands.
- `CN+4` after a LOGIC function on the '382 has never been measured; the
  oracle raises on a `JNC` that depends on it rather than guess.
- The 23 `SETTLE` rows (23 instructions load an ALU operand and consume it
  the next state): cost a T-state, necessity unproven, revert candidates
  at the next burn (PHASE H). The OUT settle was reverted 2026-09-29.
- Bus levels have never been characterised on a healthy machine.
- Seven boards sit at 124-180 mV of ground offset after the starring
  (`HANDOFF_HALT.md`); first suspects if anything analog returns.
- Why `isa` passed for months before the INT build if `U47` was this
  marginal (load/ground current on the ALU board? unmeasured), and why
  100 pF on `U47.11` helped (the race model predicts worse). No cap is on
  `U47` now (Rico, 2026-10-29); the serial card's 22 pF on `U103.28` came off
  2026-11-26, so there is no pF-level cap on the machine.
- Rev 1.0: `RDY` (edge pin 22) has its pull-up, `R33` 10k (Rico, 2026-10-28;
  PROPOSAL_DMA D6). The edge keeps `~{DMARQ}`/`~{DMAAK}`/`RDY`; the core
  does not honour `RDY`. The floppy card owns its timing (16 us/byte at
  1.44M, 32 us at 720K).
- The PCB (Rev 1.0): 299 x 270 mm, 4 layers, with the S4 fab-gate parts in
  (JP3/J13 CLKIN, R34 on CLK_B, Sullins EBC25DCWN sockets) and CLK_B on
  edge pin 1, the row end (was 17; Rico 2026-10-29). Pre-order batch
  (2026-10-29, e99efb9): no fuse (F1 removed, J9's +5V solid to the
  plane), clock-select header J14 at U27.3 (taps + debounced STEP on
  SW3/R35/C93 into U56 5->6), LA header J15 (16 signals + 16 GND), OB LED
  power J16, DNP cap pads C94/C95/C96 on CLK at U6.2 / CLK_ALU at U47.11 /
  CW15 at U61.5, bulk C97-C100 100 uF, U6 moved beside U27, C1/R1 beside
  U56, thermal gap 0.3 mm, minimum track 0.2 mm. Placed and routed,
  KiCad DRC 0 unconnected / 0 errors, schematic parity 0, silk and text
  warnings only. Signals on F.Cu/B.Cu;
  In1.Cu GND and In2.Cu +5V are solid planes, one piece each. Five
  grounded M3 holes H1-H5. Netclasses: Default 0.2/0.15 mm, CLK 0.3/0.4,
  RESET 0.3/0.6, PWR 1.0, PWR_IN 2.0. Placement by an annealing script,
  routing by Freerouting 2.5.0 on JDK 25. 2.1.0 headless cannot finish
  this board: it never joins two neighbouring pins on one net. Scripts are
  in `.git/sdd/pcbwork/tools/`.
  Copper per clock net: CLK_B 162 mm, CLK 296, ~{CLK} 283, CLK_ALU 48,
  CLK_R 177, CLK_INT 183; `test_pcb_envelope.py` passes 7/7. Test points
  (Keystone 5005-5009): 15 GND loops, TP1-TP5 and TP7-TP16, every IC but
  two within 50 mm of one (U59, U4 at 52), for a short scope ground lead;
  TP6 +5V. Fab zip
  `dino_v0_0_2/fabrication/dino_rev_1_0_gerbers_20261029_1153.zip`. CLK and
  RESET runs reviewed net by net 2026-10-29 (`docs/captures/rev1_0/`); the
  reset RC node's 301 mm run to SW2 passes 50 mm beside M7 and is left as
  is (10 uF at U56.11 swamps the coupling; Rico). 5 boards ordered from PCBWay 2026-10-30 (through their audit 10-29). Power is an old ATX tower supply into
  `J9` (`.git/sdd/POWER.md` SECTION 8; draw 1.25-1.34 A); open: the unit's
  make and 5V rating, group regulation (TASK 2).
  Boards are in hand (2026-11-14). Board 1 is soldered (sockets, passives,
  `Y1`) and its clock and reset run on a 5 V bench supply into TP6
  (2026-11-26, `U20 U27 U56` only: `U27.5` 1.024 MHz, `U27.9` follows
  `SW2`; Rico's scope). Fully populated the same day, `PROG_probe` reads OB
  `0x39`, `PROG_isa` `0xB4`, `PROG_isasoak` `0x00` on 10 of 10 runs (no
  cards, 1.024 MHz, bench supply, no bodge). It draws 1.34 A; VCC at the
  IC furthest from the entry is 4.84 V on the bench supply's clip leads and
  5.01 V on the ATX supply through `J9` (Rico, DMM). With the serial
  card connected to a slot, `PROG_basic` (`0xC34C`) in `U24` gives the imon
  prompt, `W`/`D`/`O` work and `G 0A00` runs SCELBAL (Rico, 2026-11-26):
  serial, the RDA interrupt and BASIC run on the PCB. Card zero (DIP) is
  not connected. The chips came off the breadboard machine, which no
  longer exists (2026-11); every breadboard reading in this file is
  history. Unmeasured on the PCB: GND offsets, the T0 gate's margin.
  Sockets: every IC socketed,
  machined on the ROMs `U9 U15 U23 U24`, stamped elsewhere (`U26`
  included), `Y1` soldered; a ZIF does not fit (the body covers each ROM's
  decoupling cap). Sockets for boards 1-2 in the Mouser cart 2026-11-14;
  boards 3-5 wait on board 1. Counts, parts, ZIF check:
  `dino_v0_0_2/rev1_0_sockets.md`.

## Architecture, netlist-extracted

**Control.** Horizontal microcode, no pipeline. Three AT28C64B (`U9`, `U15`,
`U23`) hold a 24-bit control word; the address is `IRB0-7` through `U16`
and the T-count bits `T0-T3` through `U17`, `A12` grounded. Nothing else
addresses the EEPROMs. `T0..T3` are the '163 `U6`'s Q0..Q3, the COUNT
bits; the one-hot states are `U7`/`U8` outputs `TO0..TO11`, active low
(`TO0` = `U7.15`). T0 (count 0) is the universal FETCH row for all 256
opcodes; the T-counter steps until `END`. SRC/DST/MISC are 3-bit '138
banks; bank 1 (`U70`/`U71`) is selected by disabling `U28`.

**The machine invariant.** Everything that changes state is clock-qualified
and commits on CLK low:

    register/IR/MAR/ALU loads   NOR(~LOAD, CLK)
    ALU output latch U47 LE     CLK_ALU = INV(~CLK), U37 inv 5 (a gate, not
                                raw CLK: see "Rules", 2026-10-06)
    RAM write                   NAND(WRITE_DIR, WR_GATE), WR_GATE = NOR(CLK, ~TO0)
    PC load                     NAND(PC_LOAD, ~CLK)
    PC clear                    NOR(~PC_CLEAR, CLK)
    PC count                    NAND(PC_UP, ~CLK)
    T-state clear/hold          the '163's synchronous clear and CET

Bus output enables are ungated. During an execute row the microcode
address only moves at CLK rise, so decode runts land in CLK-high and reach
nothing. During the FETCH row the IR is transparent in CLK-low, so decode
runts DO land in the write window; the T0 gate above closes that hole.
Flags (`U49`, '273) clock on `~CLK`. The SP ('169s) clocks on `CLK`,
because MAR/registers are transparent while CLK is low. The machine is
fully static; the clock can stop.

**Buses.** `MDR0-7` is the internal bus; `W` is the ALU/destination side;
`U25` bridges them, `DIR = NAND(~ALU_OUT, ~IO_RD)` (`U39.8`). Whenever any source is
active the bridge is on and both buses carry the byte: MAR and IR latch
from W, registers from MDR. Every bank-1 source lands on MDR. MDR sources:
ROM `U19`, RAM `U21`, REG A/B/C `U41-43`, SP `U67`/`U68`, PC `U72`/`U73`,
MDR replay `U18`. MDR has three permanent DC loads (`U18.3`, `U63.3`,
`U65.3`); worst-case sink ~1.5 mA against the weakest driver's 2.1 mA.

**OB latches MDR, not the accumulator** (`U44` '245 -> `U35` '373 on
`~REG_OUT_LOAD`/`~REG_OUT_LE`). `src=REG_A` on `OUT` is a microcode
convention.

**ALU.** Two '382s (`U38`, `U40`), ripple carry `U38.14 -> U40.15`.
`ALU_CIN = NAND(SA1, SA0)` (`U53` '08 + `U50` g4 as inverter): `ADD` gets
CIN=0, `SUB`/`BSUB` CIN=1, and `CN+4` is a NOT-borrow (`FLAG_C` = 1 means
A >= B unsigned). `U76` section a passes `ALU_CIN` to `U38.15` while `CW16`
is high and `FLAG_C` while it is low (ADC/SBB/ACI/SBI); CN = FLAG_C is
right for both ADC and SBB because CN is a not-borrow on SUB. All four flags latch in `U49`; `U48` ('157, select
`~ALU_OUT`) makes them update when the ALU is the source and hold
otherwise. `U62` g1 computes `COND_TAKEN = NOR(~COND, COND_FLAG)`,
`COND_FLAG` off `U77.4`; `CW21` is a real crossing, `CW22`/`CW23` are
no-connects and `word()` refuses flags or polarities that would need them.

**Memory-indirect addressing** (`LDAM`/`LDBM`/`STAM`/`JMPM`/`JZM`/`JCM`):
the pointer's LO byte parks in C, MAR is re-pointed at the HI byte, that
byte parks in MDR and is replayed immediately; the assembler emits `addr`
and `addr+1`. Clobbers C, B survives.

**CALL pushes PC+1, not PC+3** (pushes at T3/T7 precede the operand fetch
at T9/T10); `RET`'s T12/T13 `PC_UP` states step over the operand bytes and
are load-bearing. `src=RAM` cannot write MAR in the same word (live loop
through the transparent '373s). All 15 `src=ROM` rows carry `mux_pc=True`.
`misc=MDR_OUT` must follow the read that parked the byte, at most one
`src=NONE` settle between, `pc_up` on the settle. These are `check_word`/
`check_table` rules.

**Memory map.** ROM 0x0000-0x3FFF (`U24`), I/O window 0x4000-0x7FFF
(`U74` '00 + `U75` '32 on the memory board; eight 2K slots decoded on
M11-M13), RAM 0x8000-0xFFFF (`U26`). Card 0 = the DIP switch at 0x4000
(`peripherals/dino_proto_io/`, drawn on the Proto card: its `U1` '138 decodes the slot and its `U3` '245 carries the switches, DIR strapped low,
enabled by `~CARD_RD`). Card 1 = the serial card at 0x4800 (breadboard: `U101` '138, `U102`
'245, `U103` PC16550D, `U105` '244; that KiCad design is retired, in git history; the rebuild on the Proto card is
`peripherals/dino_proto_serial/`), 9600 8N1, 3.6864 MHz can.
`U105` (enables grounded) buffers the slot's control lines at the UART
(netlist 2026-11-28): `M0-M2` 2/4/6 -> 18/16/14 -> `U103.28/.27/.26` (`SA0-SA2`),
`~IO_RD_Q` 11 -> 9 -> `U103.21` (`~SER_RD`), `~IO_WR` (`U75.6`) 13 -> 7 ->
`U103.18` (`~SER_WR`), `RESET_B` 15 -> 5 -> `U103.35` (`SER_MR`). Cards see `M0-M15` as an input only;
nothing but the CPU drives it: no DMA on DINO (Rico, 2026-10-28).

**Analog parts of the design.** `R2` 100R series in the SP board's CLK
branch (without it the '169s double-clock). `C1` 10 uF / `R1` 10k reset RC
through two sections of `U56` (`SN7414`), ~90 ms power-on reset; the
16550's `MR` comes off `U75` g3 (`RESET_B`). GND and VCC starred to every
board (2026-09-01). The RESET wire runs clear of CLK and the buses and is
GND-wrapped (2026-09-06/27). The 22 pF on `U103.28` came off 2026-11-26
(see OPEN).

**Free gate sections** (netlist 2026-10-06): `U83` g3/g4 ('00, INT
board; inputs strapped GND), `U36` g4 (PC board, '00), `U69` g2/g3/g4 (SP board, '08), `U56`
13->12 ('14, root; 5->6 is the Rev 1.0 STEP debounce), `U78` five inverters (peripheral bus), `U61` g3/g4
('02, root), `U5` g4 ('08), `U10` g4 ('02), `U50` g3 ('02); netlist
2026-10-29. `U74` and `U75` are fully used. `U62` g4 and `U56` 3->4 are
taken by the T0 write gate (`WR_GATE`). `U37` inv 5 is `CLK_ALU`.
`U76` b/c/d ('157, ALU board) are grounded and hostage to `CW16`'s select,
like `U77` b/c/d to `CW21`: not a spare-gate resource.

**Clock.** 4.096 MHz can divided to 1.024 MHz; on the breadboard a jumper
at `U27.3` picks a slower tap (500 kHz for timing discrimination). Rev 1.0
has it as `J14`: 1-2 1.024 MHz, 3-4 512 kHz, 5-6 256 kHz, 7-8 128 kHz,
9-10 STEP (one press of `SW3` = one CLK edge; 10/10 on board 1, 2026-11-26). `CLK` = `U27.5`, `RESET` = `U27.9`, both '74 totem-pole.
Taps, named by the CLK they give (`U27` divides by two, so the pin itself
runs at twice that: `U20.14` is 2.048 MHz on a scope): `U20.14` 1.024 MHz,
`.13` 512 kHz, `.12` 256 kHz, `.11` 128 kHz;
**`U20.15` is TC, NOT a tap** (also 128 kHz: hit 2026-10-06).
On the breadboard STEP-CLOCK has no driver since the rig left; Rev 1.0 has
`SW3` debounced through `U56` 5->6 onto `J14` pin 9, and `J13`/`JP3` 2-3
take an external clock at `U20.2`.

**The monitor** (`asm/monitor.asm`, `PROG_monitor.bin`): `D addr`,
`W addr,val`, `O addr`, `L addr,len` + hex, `G addr` (a CALL, so a RET
returns to the prompt). Host side: `docs/notes/dinoload.py` (load, `--go`),
`docs/notes/serprobe_host.py`, `.git/sdd/tools/mon.py` (commands),
`listen.py`, `sinstop.py` (RX witness). RAM programs live in `asm/ram/`,
`.org 0x8100`.

**`PROG_imon`** (`asm/imon.asm`, crc `0xC12B`, banner `DINO IMON`) is the
same language with input on the 16550 RDA interrupt: every prompt plants
`JMP isr` at `0x9090`, sets IER = 0x01 and EIs; `isr` puts bytes in a ring
at `0x80A0-0x80AF` and Ctrl-C (0x03) resets SP and returns to the prompt.
`putc 0x0345`, `puthex 0x02C4`, `crlf 0x036B`, `puts 0x0376` are pinned to
the polling monitor's addresses (`test_imon.py`). Reserved: `0x80A0-0x80FF`,
stack `0x80DF` down. HALT in a G program waits for a key: Ctrl-C returns,
any other key resumes. `asm/ram/spin.asm` is the Ctrl-C witness.

## Decisions

- 2025-07-18: control words come out of an EEPROM addressed by opcode and
  T-state, not gates. 2025-07-25: 3-bit '138 banks make bus sources
  mutually exclusive by construction.
- 2026-07-28: integration is control-first and black-box (the block law:
  sample at block level only what depends on more than one member; the
  driven-wire count may not rise). The ladder and its classifier were
  retired with their tests 2026-10-30 (Rico): they described the rig's
  bring-up order and predate the interrupt board.
- 2026-08-24: the ATmega rig and the (VHDL) FPGA twin are retired, not repaired.
- 2026-10-30: three twins (Rico, "triplets"): the breadboard, `netsim/`
  (the TTL exactly as drawn, no rewiring) and a net-new FPGA twin generated
  from the same netlists; the old VHDL FPGA twin is deleted. The FPGA twin
  has slots J1-J8 and one card API, for proving RTL cards before copper.
- 2026-08-25: phases E, F and G are independent in both directions.
- 2026-08-27: `0x00` stays `NOP`; `IN` is retired from the ISA (`0x52`
  free); `0x9x` reserved for hardware-gated opcodes; high nibble = family.
- 2026-09-01: computers are analog; when a fault is not in the program,
  measure the rails before building a logic model.
- 2026-09-04: ROM-as-data fixed in copper, not worked around in software.
- 2026-09-07: RAM is proven whole; a frozen RAM program is a control-path
  question.
- 2026-09-08: the breadboard phase is over; one mainboard (now 4-layer),
  the phase E slots as its only connectors, power designed and measured
  first; S-100 style cards rejected.
- 2026-09-24: DMA stays off this board, Rev 1.0 included; interrupts go on.
- 2026-09-29: mistakes and retractions live in
  `.git/sdd/MISTAKES_MISSTEPS.md`, not here.
- 2026-10-28: no DMA on DINO; DMA goes to DINO 2.0 (16-bit, probably a
  real CPU). Next: PCB, then CF and a floppy hack (PROPOSAL_DMA header).

## Rules derived from specific failures

Each is a rule because something broke. The narrative behind each is in
`.git/sdd/MISTAKES_MISSTEPS.md` under its date.

- **No raw CLK on a latch pin at the end of a stub.** A gate output
  regenerates the edge. `U47`'s LE on raw CLK sat at 1.0-1.2 V for ~20 ns
  while TMP_A opened on the same edge; the ALU latched half its next
  answer. Same class as the SP '169s and `R2`. (2026-10-06)
- **A blip is not a failure.** Run the image that would fail before
  prescribing copper (the ~FLAGS_OUT gate: intflags passed ungated).
  (2026-10-06)
- **An interrupt source the CPU starts is not random relative to it.**
  THRE after four characters lands in a ~7-clock window; slide it (SW1)
  before trusting "all boundaries were hit". (2026-10-06, intaddr)
- **Rails first.** Random, probe-sensitive, program-independent faults:
  DMM GND and VCC of every board against the supply terminal, machine
  running, before any logic model. (2026-09-01: 460 mV of ground.)
- **A fault independent of what the machine executes is not in the
  datapath.** When changing the program changes nothing, the program is
  not the variable. (2026-09-01)
- **A voltage inside a Schmitt's hysteresis band is a random-event
  generator**; suspect the whole package, and lift before replacing.
  (2026-09-01, `U56`)
- **A component value is copper too.** A beep cannot tell 1 uF from
  10 uF; when a timing is 10x off, suspect the passive. (2026-09-04, `C1`)
- **A loosely seated decoupling cap is worse than no cap.** Behaviour that
  depends on power-up history is a passive, not logic; reseat after any
  chip swapping. (2026-08-27)
- **A runt cured by capacitance anywhere on a net is pickup along the
  run**; look at what runs beside the wire. The UART is the only device
  that counts strobes or has an asynchronous reset: a serial-only fault
  with `isa` clean is a strobe or a reset. (2026-09-06)
- **The instrument can be the cure.** When probing changes the answer,
  that is the measurement; A/B the probe; prefer an OB-only ROM witness.
  (2026-08-24, `U63.2`)
- **Rate is not data on this machine.** Halt rates moved 7/8 -> 1/22 with
  probes, a cap and warmth. Use a witness that cannot miss: a pulse
  trigger, a planted byte, a soak with a count. (2026-09-29)
- **A change that is logically identical and only faster is a timing
  change, and the oracle is blind to it.** List every transparent latch
  open across the boundary before re-sourcing a pin. (2026-09-05, twice)
- **A witness that rewrites the same value is mirror-blind.** Every plant
  must differ from what the cell held. (2026-09-05, `MVI`)
- **Mirror-witness.** A round trip through one bus bank or one address is
  blind to permutation and to a pointer that never moved; every module
  needs an asymmetric path, every pointer an image that reads a cell only
  a MOVED pointer reaches. (`PROG_sp2`/`sp3`)
- **Before a new image burns, list everything it does that no green image
  ever did.** (2026-09-04, ROM as data)
- **A single-shot test on a marginal board reports noise.** Repeat inside
  one image, pass on unanimity.
- **Before reading a cell as evidence, list every image loaded since it
  was planted.** (2026-09-29)
- **Say which ROM is seated with every reading.** (2026-09-29)
- **Any addition must hand-check the old-chip pins it wakes up**: the
  continuity walk lists only nets touching NEW designators. (`U28.6`,
  `U30.6`, `U29.11`)
- **One-hole slips on adjacent gate pins are the most common wiring
  fault**; beep against both neighbours. Never beep a live board. A pin
  that beeps to every chip is on a rail. As-built slot maps are copper.
- **No blind counters.** A failing assertion names the lying signal.
- **A stand-in better than the hardware hides defects.** (the '169 and
  the oracle both power SP up non-zero; `simulate()` refuses to invent a
  carry)
- **KiCad names a net after the alphabetically first label.** Any alias
  on a `CWnn` net must sort after it (`~{` guarantees it). Every sheet
  touching an aliased net must declare the same label set
  (`alias_splits()` guards). An alias binds only when its consumer pin
  exists. Diff ERC JSON against a baseline; only the delta is readable.
- **A tool's silence is not coverage. A test nothing calls is not a
  test.** Enumerate `test_` functions; `test_suite_reachability.py`
  guards.
- **An instruction's T-state cost is `1 + len(rows)`**; T0 is implicit.
- **A 3-bit field decode is bank-blind**; fold the bank bits in.
- **Phantom power**: rig lines fed DUT VCC through clamp diodes; any level
  measured with a rig attached is suspect.

## Everything is generated, nothing is retyped

    docs/notes/kicad_contracts.py   contracts + crossing lists
                                    --continuity <refs>  what to land
                                    --since <rev>        what changed, classified
                                    --stamp              MODULE CONTRACT blocks
    docs/notes/microcode_gen.py     microcode ROM images + CRCs + header
    docs/notes/progrom_gen.py       program ROMs, and the Python oracle
    docs/notes/isatest_gen.py       the ISA self-test family (isa, isacount,
                                    isaid, isasoak, isalive, isawhere)
    docs/notes/layout_gen.py        breadboard placement, slot maps, guides
    docs/notes/kicad_netlist.py     build_report() — the netlist oracle
    docs/notes/roms_readme_gen.py   roms/README.md
    docs/notes/netsim_gen.py        the twin: Rev 1.0 netlist -> gate-level Verilog
    docs/notes/netsim_run.py        run a ROM (or --ram program) on the twin
    docs/notes/netsim_suite.py      every runnable image on the twin vs the
                                    oracle (`make twin`)
    fpga/generators/fpga_twin_gen.py     FPGA twin engine and the card API
    fpga/generators/fpga_core_gen.py     mainboard -> dino_core, slots J1-J8
    fpga/generators/fpga_card_gen.py     one KiCad card -> one card module
    fpga/generators/fpga_cards.py        card registry: source, window, oracle
    fpga/generators/fpga_slots_gen.py    SLOTS, the slot table -> dino_system
    fpga/generators/fpga_twin_suite.py   every image on the FPGA twin vs the
                                    oracle (`make fpga-twin`)
    docs/notes/case_gen.py          the case from the Rev 1.0 PCB: STEP + STL
                                    pieces for a Core One (`make case`,
                                    `make case-test`; build123d venv)
    docs/notes/case_render.py       studio renders of the case + brand in
                                    Blender Cycles (`make case-render`)
    docs/brand/build.py             the DINO wordmark, monogram and front
                                    panel SVGs; case_gen reads the panel
    docs/notes/proto_board_gen.py   the Proto card as data: every pad from the
                                    PCB, the holes and rails, one board JSON.
                                    The ProtoSnap app (its own repo,
                                    protosnap-app) bundles a copy;
                                    test_protosnap_app_sync.py holds the copy
                                    to it when PROTOSNAP_APP is set
                                    (`make protosnap PROTOSNAP_APP=<checkout>`)
    docs/notes/proto_card_gen.py --interface   the interface library
                                    `peripherals/dino_proto_interface/` and the starter
                                    `peripherals/dino_proto_io/`, board untouched

`simulate()` in `progrom_gen.py` interprets the real microcode rows and
computes what `OB` should read; it is the answer key, and it is not the
twin. `python3 docs/notes/progrom_gen.py --expected`. Host tests live
beside what they test, never in `docs/notes/` (which holds the generators and
tools, except the FPGA twin's, which live in `fpga/generators/`): the machine in `tests/system/`, the KiCad tooling in `tests/kicad/`,
each peripheral in `peripherals/<card>/tests/`, the bus library in
`dino_bus/tests/`, the FPGA twin in `fpga/tests/`, netsim in `netsim/tests/`,
the case in `case/tests/`.
`pytest.ini` puts `docs/notes` on the import path; `make test` runs them all,
`make test-system|test-kicad|test-peripherals|test-fpga` a part. Adding an instruction costs a three-ROM
burn; CRCs are pinned literals so a reburn is always deliberate. New
programs are `.asm` under `asm/`, never Python lists.

## The twins

**netsim** (`netsim/`, 2026-10-30): the TTL exactly as
drawn, simulated in Icarus. `netsim_gen.py` exports the netlist the PCB is
routed from and emits one Verilog instance per chip, wired by pin number;
`netsim/ttl_models.v` holds one model per part type (datasheet function
tables, typical delays); `netsim/tb_dino.v` seats the burned ROMs and
reads OB. It has no option to rewire a pin, by ruling, and
`test_netsim.py` holds the generated Verilog pin-for-pin against the
netlist (1530 chip pins; 12 pull-ups, 4 series R, 2 jumper shunts, no
floating net).

    make twin                                                 # the suite
    python3 docs/notes/netsim_run.py PROG_isa [--seed N]
    python3 docs/notes/netsim_run.py --ram asm/ram/retlda.asm   # as L + G

Models, stated so nobody reads more into a pass than is there: stateful
parts power up random per seed; nothing changes state for the first 1 us
(the rail ramp); memory outputs move each differing bit once at a random
moment inside the access time; outputs pass any pulse of 4 ns or more;
open TTL inputs float high; uninitialised RAM reads x; '382 Cn+4 in
logic modes is x.

**FACT (2026-10-30):** `make twin`: 43 images x 3 power-up seeds, 129/129
match the oracle, HALT, no unknown machine state (C and V after a logic
op excepted: the '382's unmeasured Cn+4/OVR, held x), no RAM write under
tWP. Includes isa `0xB4`, isasoak `0x00`, carry `0xAD`, ramexec `0x6E`.
The oracle runs each burned image as the twin sees the board: slots
empty, so SW1 reads `0xFF` and there is no serial card. Not run, listed
by the suite: the serial and interrupt images (they need the card),
four images that never HALT, and `PROG_diag` (an older ISA). `retlda`
returns from RAM. `test_netsim.py` 33/33.

The breadboard had a fetch glitch that the T0 write gate (the NOR, U62 g4)
fixed. Unmeasured on the PCB. Both simulation twins are logically
identical, NOR included.

**The FPGA twin** (`fpga/`, `fpga/README.md`, 2026-10-30): the mainboard and
its cards as synthesizable Verilog, one instance per chip by pin number from
the same netlists, on a 48 MHz `clk_sys` (CLK 1.0 MHz). Runs in Verilator
and on the ECP5-5G Versa. Logic, not timing: zero-delay gates, one-tick
registered memory and '245 data. The mainboard's J1-J8 are eight copies of
one card API (the 37 non-rail pins of `bus_gen.BUS`, `eP_S_xo/_xe` in,
`_do/_de` out; `fpga_twin_gen.py` docstring); `fpga_slots_gen.SLOTS` seats
J1 `dino_proto_io` (card zero, DIP), J2 `dino_proto_serial`, J3 the DEADBEEF card (RTL, window 2,
0x5000). A card drawn on the Proto card is merged with the Proto card's own netlist
(`fpga/generators/fpga_proto_top.py`: guest pad `J6.5` = host connector J6 pin 5) and its edge comes from the
host's `DINO_BUS_EDGE` by pin.
A hand-written card starts from `fpga/cards/proto_card.v`: '138 on M11-M13
enabled by `~{IO_SEL}`, W driven only on `~{IO_RD_Q}` (PHASE_G's rule).

    make fpga-twin                    # every image, 3 seeds, vs the oracle; then the serial and interrupt images
    make -C fpga bit IMAGE=basic      # Versa bitstream; prog loads it

**FACT (2026-10-30):** `make fpga-twin`: 44 images x 3 seeds, 132/132 match
the oracle with the slot table, HALT, no contention; `deadbeef` `0x5A`. The
slot rewrite left every pre-existing result byte-identical, ticks included
(`docs/captures/fpga_twin/2026-10-30_suite_{before,after}_slots.log`).
`fpga/tests/test_twin.py` 32/32 (chip pins against all three netlists, every
f_ model against its netsim model), `test_fpga_slots.py` 37/37 (both since
retired or trimmed to the mainboard alone, 2026-11-30: with the machine on a
PCB, tests that combine peripherals are not worth keeping); 17 planted
faults (pin swaps, a dropped driver, a crossed edge or socket pin, a
miswired slot, model bugs, a card driving on a write) all caught. Bitstreams
build at 123.6 MHz Fmax (PASS at 48). On the Versa at 1.0 MHz (before the
slot rewrite): `PROG_isa` `0xB4`, imon, SCELBAL 11/11 sessions
byte-identical to the 8008 when echo-paced; pasted input drops characters
at 0-2 ms per character (16-byte ring, no flow control), clean at 5 ms or
more. After it, on the Versa with the slot table: `PROG_deadbeef` `0x5A`
(card 2 answering through J3; Rico read the LEDs). Versa LEDs read OB
bit 7 on D25; DIPs are SW1, bit 7 on H2.

**FACT (2026-11-30):** the twin's default slot table is now the two designs
on the Proto card plus the DEADBEEF card (`dino_io`, the old card zero, is
deleted). `python3 fpga/generators/fpga_twin_suite.py --seeds 1` (what
`make fpga-twin` runs): every oracled image matches, then the serial and
interrupt images with a host-side serial line (21 rows: sertx, serid,
serlsr, serrx, imon, basic, intmask, inthalt, intflags, intcount, intaddr,
intser, ...) all pass, 0 failing, contention 0. Interrupt rows are
UNORACLED: a pass means the run matches the image's asm header, not the
oracle. The twin is logic only, so it says nothing for or against the
`SERIAL_RX_A0` analog fault. A '245 enabled by `~CARD_SEL` on card zero drove
`CD0-7` high into closed switches on every write to the window (twin:
contention); `dino_proto_io` straps DIR low and enables it from `~CARD_RD`.

**FACT (2026-11-30):** `pytest` from the repo root (the whole host suite,
nothing ignored, Python 3.14 + pytest, `~/.venvs/dino-cad`): 804 passed, 1
skipped, 4 failed, 12m28, with ProtoSnap and its 126 Python tests moved out to
their own repo (908 passed with them; 910 before the serial card's own 26 tests
were retired; 966 before the card-combination tests were retired that day). The four failures all predate that move: `test_case_gen.py`
(`test_brand_panel_matches_the_case_panel`, `test_parted_for_glue`) and
`test_proto_card.py` (`test_routed_board_is_drc_silent_and_complete`: the
stroke of Rico's TrueType text block, red until that text changes;
`test_schematic_on_disk_is_the_generators`: Rico re-saved `dino_proto`'s
schematic in KiCad). The tools follow the schematic as built
(Rico): the continuity tool joins a label shared between sheets as KiCad
does; card zero's edge follows the 10-29 bus pinout (`bus_gen`); the
block ladder and the rig pinmap are retired with their tests.
Plain `python3` here has no pytest.

## Retired

**The ATmega2560 rig** (2026-08-24). Bench verification is continuity
against the generated crossing list, TL866 read-back, and the coverage
ROMs' `OB`. The ROM burn targets in `tests/dino_bringup/Makefile` are not
rig code and must survive any cleanup. Do not extend `POOL`.

**The VHDL FPGA twin** (retired 2026-08-24, deleted 2026-10-30).
Synthesisable VHDL generated from an earlier schematic; perfect logic, so
it could not produce the faults that mattered (analog, and the 09-29 fetch
runt). Deleted with it: the old `fpga/` tree, `fpga_gen.py`,
`coverage_lint.py`, `dino_fpga_vplan.md`, `test_fpga_gen.py`,
`test_vplan.py`, `test_netlist_integrity.py`. `.git/sdd/BRINGUP_FPGA.md`
is kept as history. Superseded by `netsim/` and the net-new FPGA twin
("The twins").

## Where to read next

**`.git/sdd/` is not versioned, and that is settled.** Rico knows; do not
raise it. Process documents (bring-up, plans, investigations, handoffs)
live there; the repo keeps design and reference docs plus everything
generated. Any stale in-tree reference to a process doc resolves to
`.git/sdd/<name>`.

LIVE:

    .git/sdd/HANDOFF.md                 bench state and the next action. FIRST
    .git/sdd/PHASE_BASIC.md             SCELBAL on DINO: translator, rulings,
                                        UDF/PEEK/POKE, microcode wishlist
    .git/sdd/MISTAKES_MISSTEPS.md       every retraction and wrong model, dated
    .git/sdd/RAM_RET_FETCH.md           the RAM-fetch halt: chase, cause, gate,
                                        witnesses. CLOSED and DRAWN 2026-09-29
    .git/sdd/SERIAL_RX_A0.md            RX first read wrong; '244 at the UART stops it (11-28)
    .git/sdd/PHASE_INT.md               interrupts: microcode, images, plan
    .git/sdd/PHASE_G_0.md               the monitor and ROM-as-data path
    .git/sdd/PHASE_G.md                 the serial card
    .git/sdd/PHASE_E.md, PHASE_E_PLAN.md   memory map, I/O window, card zero
    .git/sdd/PHASE_F.md                 the ISA extension and the opcode map
    .git/sdd/PHASE_I.md                 CompactFlash: specced, not drawn
    .git/sdd/POWER.md                   PCB power: supply choice, tasks
    .git/sdd/GROUNDING.md               ground is a wire. Read before wiring
    .git/sdd/CLOCK_DISTRIBUTION.md      the 100R and the PCB consequence
    .git/sdd/HANDOFF_HALT.md            per-board ground offsets after starring
    .git/sdd/RIG_RETIREMENT.md          what is dead and what must not be deleted
    .git/sdd/dino_hardware_growth_plan.md   planned and priced
    docs/notes/dino_isa_for_basic.md    the instruction set roadmap
    roms/README.md                      every image, CRC, expected OB, subtest map

HISTORICAL (accurate for their moment, not procedure): `PHASE_C.md`,
`PHASE_D.md`, `SP_BEEP.md`, `SP_DEBUG.md`, `dino_stack_bringup_handoff.md`,
`dino_mar_lo_investigation.md`, `BRINGUP.md`, `README.md`,
`dino_test_bringup_design.md`, `HANDOFF_ARCHIVE_2026-09-27_28.md`.
