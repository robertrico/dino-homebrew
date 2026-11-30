# DINO — top-level Makefile. Source in, ROM image out, chip burned.
#
#     make assemble-hello        asm/hello.asm -> roms/PROG_hello.bin
#     make listing-hello         annotated listing, writes nothing
#     make list-asm              what can be assembled, straight off disk
#     make assemble-all          every asm/*.asm
#
#     make burn-prog-hello       re-assemble IF stale, then burn U24
#     make burn-prog-isa         regenerate the ISA family, then burn
#     make gen-isa               PROG_isa/isacount/isaid/isasoak/isalive/isawhere
#     make burn-real-u9          microcode, CW0-7
#     make list-prog             what can be burned, straight off disk
#     make id-rom                name whatever chip is in the socket
#
#     make monitor               minicom on the serial card, 9600 8N1
#     make kill-monitor          kill minicom, free the port
#     make load-hello            asm/ram/hello.asm into DINO RAM via L
#     make go-hello              the same, then G runs it
#
# The burn targets carry the SAME NAMES as tests/dino_bringup/Makefile on
# purpose. Two vocabularies for one action is how `make burn-prog-window` died
# at the bench with the chip already in the programmer -- a name that works in
# one tree and not the other is the same failure with extra steps.
#
# Rico burns. These targets are reachable from the root as of 2026-08-27
# (Rico's call: the machine is complete, every image is generated from a
# pinned source, and there is little left to clobber). Nothing here runs
# minipro without being asked by name.

PY   ?= python3
ASM   = docs/notes/asm.py
SRCS  = asm
ROMS  = roms
RIG   = tests/dino_bringup

# The image depends on more than its source. Opcodes, byte lengths and operand
# shapes are all read out of microcode_gen at assembly time -- so a microcode
# edit changes the bytes with the .asm untouched, and a rule keyed on the .asm
# alone would report "up to date" while holding a stale image. progrom_gen
# supplies build_image_from_bytes and the oracle.
ASMDEPS = $(ASM) docs/notes/microcode_gen.py docs/notes/progrom_gen.py

ASM_SRCS = $(wildcard $(SRCS)/*.asm)
ASM_TAGS = $(patsubst $(SRCS)/%.asm,%,$(ASM_SRCS))

# ---- assemble ----------------------------------------------------------
# ONE PATTERN RULE, NOT A HAND-WRITTEN LIST -- same reason burn-prog-% is one.
# A tag list is a step someone has to remember, and the one time it is not
# remembered is at the bench with the chip already in the programmer.
#
# --run comes BEFORE -o on purpose: the oracle prints the expected OB, and a
# coverage image with no expected value is a program with no answer key.
$(ROMS)/PROG_%.bin: $(SRCS)/%.asm $(ASMDEPS)
	$(PY) $(ASM) $< --run -o $@

# The guard is the point: a typo names itself and lists what IS available,
# instead of dying with make's "No rule to make target".
assemble-%:
	@test -f $(SRCS)/$*.asm || { \
	  echo "no such source: $(SRCS)/$*.asm"; \
	  echo "available:"; \
	  for t in $(ASM_TAGS); do echo "    $$t"; done; \
	  exit 1; }
	@$(MAKE) --no-print-directory $(ROMS)/PROG_$*.bin

listing-%:
	@test -f $(SRCS)/$*.asm || { \
	  echo "no such source: $(SRCS)/$*.asm"; \
	  echo "available:"; \
	  for t in $(ASM_TAGS); do echo "    $$t"; done; \
	  exit 1; }
	@$(PY) $(ASM) $(SRCS)/$*.asm --list

# What can be assembled right now, straight off disk. No list to fall stale.
list-asm:
	@for t in $(ASM_TAGS); do echo "$$t"; done

assemble-all: $(patsubst %,$(ROMS)/PROG_%.bin,$(ASM_TAGS))

# ---- load ----------------------------------------------------------------
# RAM-resident programs: asm/ram/*.asm, `.org 0x8100`, end with RET. They
# go over the serial card through the monitor's L/G commands, never through
# the programmer. asm/ram/ sits OUTSIDE the assemble-% wildcard on purpose:
# a RAM origin cannot be padded into a ROM image.
#
#     make load-hello            asm/ram/hello.asm -> DINO RAM, sum checked
#     make go-hello              the same, then G: run it
#     make list-ram              what can be loaded
#
# minicom holds the port: `make kill-monitor` first. DINO_PORT overrides.
RAMSRCS  = $(SRCS)/ram
RAM_TAGS = $(patsubst $(RAMSRCS)/%.asm,%,$(wildcard $(RAMSRCS)/*.asm))
LOADER   = docs/notes/dinoload.py

load-%:
	@test -f $(RAMSRCS)/$*.asm || { \
	  echo "no such source: $(RAMSRCS)/$*.asm"; \
	  echo "available:"; \
	  for t in $(RAM_TAGS); do echo "    $$t"; done; \
	  exit 1; }
	$(PY) $(LOADER) $(RAMSRCS)/$*.asm

go-%:
	@test -f $(RAMSRCS)/$*.asm || { \
	  echo "no such source: $(RAMSRCS)/$*.asm"; \
	  echo "available:"; \
	  for t in $(RAM_TAGS); do echo "    $$t"; done; \
	  exit 1; }
	$(PY) $(LOADER) $(RAMSRCS)/$*.asm --go

list-ram:
	@for t in $(RAM_TAGS); do echo "$$t"; done

# ---- burn --------------------------------------------------------------
# This is the ONE thing the root can do that $(RIG) cannot: an image with an
# .asm source is REBUILT before it is burned. $(RIG) burns whatever bytes are
# on disk, which is correct there and stale here -- the assembler reads its
# opcodes out of microcode_gen, so `make -C $(RIG) burn-prog-hello` after a
# microcode edit burns the OLD encoding without a word.
#
# Images with no .asm source (PROG_alu, PROG_suite, everything progrom_gen
# emits) pass straight through untouched. Regenerate those with gen-progrom.
# The ISA family has no .asm either: isatest_gen writes all six images in one
# run (1.6s) and never committed them, so on a fresh checkout `burn-prog-isa`
# died at "no such image". Regenerate before burning, same rule as the .asm
# case -- the subtests read their opcodes out of microcode_gen at build time.
ISA_GEN  = docs/notes/isatest_gen.py
ISA_TAGS = isa isacount isaid isasoak isalive isawhere

burn-prog-%:
	@if test -f $(SRCS)/$*.asm; then \
	  $(MAKE) --no-print-directory $(ROMS)/PROG_$*.bin; \
	elif case " $(ISA_TAGS) " in *" $* "*) true;; *) false;; esac; then \
	  $(MAKE) --no-print-directory gen-isa; \
	fi
	@test -f $(ROMS)/PROG_$*.bin || { \
	  echo "no such image: $(ROMS)/PROG_$*.bin"; \
	  echo "available:"; \
	  ls $(ROMS)/PROG_*.bin | sed 's|.*/PROG_||; s|\.bin$$||; s|^|    |'; \
	  exit 1; }
	$(MAKE) -C $(RIG) burn-prog-$*

# Microcode. No source-rebuild hook: microcode_gen writes U9/U15/U23 whole,
# and the CRCs are pinned as literals in test_microcode_gen.py so a reburn is
# always deliberate. Run gen-microcode and let the host test rule on it first.
burn-real-u9 burn-real-u15 burn-real-u23 burn-prog burn-prog-diag:
	$(MAKE) -C $(RIG) $@

list-prog read-prog id-rom verify-prog verify-prog-diag \
verify-real-u9 verify-real-u15 verify-real-u23:
	@$(MAKE) --no-print-directory -C $(RIG) $@

# ---- generate ----------------------------------------------------------
# The images that are NOT assembled: microcode, and the built-in program ROMs.
gen-microcode:
	$(PY) docs/notes/microcode_gen.py

gen-progrom:
	$(PY) docs/notes/progrom_gen.py

# All six at once; the generator has no per-image switch and takes 1.6s.
gen-isa:
	$(PY) $(ISA_GEN) --write

expected:
	@$(PY) docs/notes/progrom_gen.py --expected

test:
	$(PY) -m pytest -q

# the same suite in parts: the machine, the KiCad tooling, each peripheral, the FPGA twin
test-system:
	$(PY) -m pytest -q tests/system
test-kicad:
	$(PY) -m pytest -q tests/kicad
test-peripherals:
	$(PY) -m pytest -q peripherals dino_bus
test-fpga:
	$(PY) -m pytest -q fpga/tests

# the twin: every ROM-only coverage image on the Rev 1.0 netlist vs the oracle
twin:
	$(PY) docs/notes/netsim_suite.py --seeds 3

# the FPGA twin with its slot table (fpga/generators/fpga_slots_gen.py SLOTS)
fpga-twin:
	$(PY) fpga/generators/fpga_twin_suite.py --seeds 3

# ---- case ------------------------------------------------------------------
# The case, generated from the Rev 1.0 PCB (docs/notes/case_gen.py). build123d
# lives in its own venv:  python3 -m venv ~/.venvs/dino-cad &&
# ~/.venvs/dino-cad/bin/pip install build123d pytest
#     make case                  STEP + STL per piece in case/gen/<variant>_<power>/
#     make case CASE_POWER=pico  DC jack instead of the ATX cable slot
#     make case-test             test_case_gen.py, solids included
#     make case-render           Blender studio renders in case/gen/render/
#                                (brew install --cask blender; pip shapely cairosvg)
CAD_PY     ?= $(HOME)/.venvs/dino-cad/bin/python
CASE_VAR   ?= plain
CASE_POWER ?= atx

case:
	$(CAD_PY) docs/notes/case_gen.py --variant $(CASE_VAR) --power $(CASE_POWER)

case-render:
	$(CAD_PY) docs/notes/case_render.py

case-test:
	$(CAD_PY) -m pytest -q -p no:warnings case/tests/test_case_gen.py

# ---- ProtoSnap ---------------------------------------------------------
# The 3D layout tool for the DINO Proto card (docs/superpowers/specs/2026-11-29-
# proto-layout-design.md). The page is protosnap/; docs/notes/protosnap_gen.py
# builds its project from a KiCad guest project and serves it on localhost.
#     make protosnap                    serve peripherals/dino_proto_io on :8765
#     make protosnap-fixture            rewrite the committed test fixture
#     make protosnap-test               pytest, node unit tests, Playwright e2e
# The e2e run needs only Chrome and Node: it serves the fixture, no KiCad.
PROTOSNAP_GUEST ?= peripherals/dino_proto_io

# 'protosnap' is also a directory: without this, make calls the target up to date
.PHONY: protosnap protosnap-fixture protosnap-test

protosnap:
	$(CAD_PY) docs/notes/protosnap_gen.py --serve $(PROTOSNAP_GUEST)

protosnap-fixture:
	$(CAD_PY) docs/notes/protosnap_gen.py --fixture

protosnap-test:
	$(CAD_PY) -m pytest -q -p no:warnings protosnap/test/python
	cd protosnap && npm ci --no-audit --no-fund && node --test "test/unit/*.test.mjs"
	cd protosnap && npx playwright test

# ---- serial ------------------------------------------------------------
# Copied from intel-8008-vhdl/projects/b8008_monitor 2026-09-04. The serial
# card (phase G) runs 9600 8N1: divisor 24 at 3.6864MHz, see asm/serbaud.asm.
#
#     make monitor               open minicom on the card
#     make kill-monitor          kill minicom, free the port
#     SERIAL_PORT=/dev/tty.xxx make monitor
SERIAL_PORT ?= /dev/tty.usbserial-AB0JK5WC
SERIAL_BAUD ?= 9600
MINICOM     ?= minicom

monitor:
	@test -e $(SERIAL_PORT) || { echo "ERROR: $(SERIAL_PORT) not present (ls /dev/tty.usbserial*)"; exit 1; }
	$(MINICOM) -D $(SERIAL_PORT) -b $(SERIAL_BAUD) -c on -w

# minicom does not die on the spot: on SIGTERM it "hangs up" (drops DTR,
# restores the tty) and only then exits. Opening the port during that window
# corrupts the first bytes of a send. So: wait for the process to actually be
# gone, then give the driver SERIAL_SETTLE seconds to release the device.
SERIAL_SETTLE ?= 2

kill-monitor:
	@if pkill -x minicom; then \
	    n=0; while pgrep -x minicom >/dev/null && [ $$n -lt 50 ]; do sleep 0.1; n=$$((n+1)); done; \
	    if pgrep -x minicom >/dev/null; then echo "minicom still running after 5 s - pkill -9 -x minicom"; exit 1; fi; \
	    echo "minicom killed; settling $(SERIAL_SETTLE)s for $(SERIAL_PORT)"; sleep $(SERIAL_SETTLE); \
	else \
	    echo "minicom not running"; \
	fi

.PHONY: test-system test-kicad test-peripherals test-fpga list-asm assemble-all gen-microcode gen-progrom gen-isa expected test twin fpga-twin case case-test case-render \
        burn-real-u9 burn-real-u15 burn-real-u23 burn-prog burn-prog-diag \
        list-prog read-prog id-rom verify-prog verify-prog-diag \
        verify-real-u9 verify-real-u15 verify-real-u23 \
        monitor kill-monitor list-ram
.PRECIOUS: $(ROMS)/PROG_%.bin
