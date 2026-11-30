#!/usr/bin/env python3
"""Host tests for docs/notes/dinoload.py -- the L/G loader.

The port under the loader is OraclePort: a fake serial port whose far end
is the REAL monitor image run through simulate(serial_in=...). Every write
appends to the script, every read re-runs the whole session and hands back
the transcript's unread tail. Deterministic, so replaying is exact. What is
under test is the PROTOCOL: the sync, the L line, the raw stream, the sum
check, the G line -- against the same bytes the chip will see.
"""
import os
import sys

sys.path.insert(0, __import__("repo_paths").NOTES)
import asm                                                    # noqa: E402
import dinoload                                               # noqa: E402
import progrom_gen as pg                                      # noqa: E402

from repo_paths import NOTES as HERE  # docs/notes: the generators the tests exercise
ROOT = os.path.join(HERE, "..", "..")
MON = os.path.join(ROOT, "asm", "monitor.asm")
FAILS = []


def check(cond, label):
    print(f"  {'ok  ' if cond else 'FAIL'} {label}")
    if not cond:
        FAILS.append(label)


def check_eq(got, want, label):
    if got == want:
        print(f"  ok   {label}")
    else:
        print(f"  FAIL {label}\n         got  {got!r}\n         want {want!r}")
        FAILS.append(label)


_IMAGE = None


def image():
    global _IMAGE
    if _IMAGE is None:
        r = asm.assemble_text(open(MON).read())
        _IMAGE = pg.build_image_from_bytes(r.code, r.origin)
    return _IMAGE


class OraclePort:
    """The monitor, as a serial port."""

    def __init__(self):
        self.script = bytearray()
        self.consumed = 0
        self.last = None

    def write(self, data):
        self.script += bytes(data)

    def _run(self):
        self.last = pg.simulate(None, image=image(), serial_in=bytes(self.script),
                                max_steps=5_000_000)
        return self.last["tx"]

    def read_until(self, delim, timeout=1.0):
        tx = self._run()
        tail = tx[self.consumed:]
        i = tail.find(delim)
        if i < 0:
            self.consumed = len(tx)
            return tail
        self.consumed += i + len(delim)
        return tail[:i + len(delim)]

    def close(self):
        pass


def prog(text, org=0x8100):
    return asm.assemble_text(f"          .org {org:#06x}\n" + text)


def test_frames_are_the_monitor_language():
    print("framing")
    r = prog("LDAI 0x5A\nOUT\nRET\n")
    check_eq(dinoload.load_line(r.origin, r.code), b"L 8100,4\r",
             "L addr,len in the monitor's hex: LDAI is two bytes")
    check_eq(dinoload.go_line(0x8100), b"G 8100\r", "G addr")
    op = asm.OPCODES
    check_eq(dinoload.csum(r.code),
             (op["LDAI"] + 0x5A + op["OUT"] + op["RET"]) & 0xFF,
             "8-bit sum of the payload")
    check_eq(dinoload.hexed(r.code),
             b"%02X5A%02X%02X" % (op["LDAI"], op["OUT"], op["RET"]),
             "the payload is upper-case hex text, typeable at minicom")


class DropOnce(OraclePort):
    """The machine eats character number `at` of everything the host
    types (counted across the whole session): the monitor sees 0x00 in its
    place, exactly the bench fault of 2026-09-07."""

    def __init__(self, at):
        super().__init__()
        self.at, self.n, self.dropped = at, 0, 0

    def write(self, data):
        for b in bytes(data):
            if self.n == self.at:
                b, self.dropped = 0x00, self.dropped + 1
            self.n += 1
            super().write(bytes([b]))


def test_a_character_dropped_in_the_L_line_is_retried():
    print("the L line loses a character: `?`, back to the prompt, typed again")
    r = prog("LDAI 0x5A\nOUT\nRET\n")
    # session: "\r" (sync) then "L 8100,4\r": drop the second '0'
    port = DropOnce(at=len(b"\rL 810"))
    got = dinoload.load(port, r.code, r.origin)
    check_eq(port.dropped, 1, "one character was eaten")
    check_eq(got, dinoload.csum(r.code), "the retry landed the whole image")
    port.write(b"D 8103\r")
    check_eq(port.read_until(b"> "), b"D 8103\r\n0x%02X\r\n> " % r.code[3],
             "the last byte is there")


def test_a_character_dropped_in_the_payload_is_retried():
    print("a hex digit is eaten mid-payload: the monitor aborts with `?`, "
          "sync escapes with Z, and the load starts over")
    r = prog("LDAI 0x5A\nOUT\nRET\n")
    port = DropOnce(at=len(b"\rL 8100,4\r115A5"))
    got = dinoload.load(port, r.code, r.origin)
    check_eq(port.dropped, 1, "one digit was eaten")
    check_eq(got, dinoload.csum(r.code), "the retry landed the whole image")
    check_eq(port.last["idle"], True, "monitor back on the prompt")


def test_a_payload_error_names_the_absolute_address():
    print("a payload error names the byte's address, not just its place in "
          "a 64-char row (2026-09-27: three 5-bit resets at in-row char 51, "
          "ten candidate rows, no way to tell which)")
    r = prog("NOP\n" * 40 + "RET\n")          # 41 bytes: two rows
    head = b"\r" + dinoload.load_line(r.origin, r.code)
    port = DropOnce(at=len(head) + 2 * 35 + 1)  # byte 35, its low digit
    lines = []
    dinoload.load(port, r.code, r.origin, log=lines.append)
    check_eq(port.dropped, 1, "one digit was eaten")
    check(any("0x8123" in s and "digit 1" in s for s in lines),
          f"the attempt line names byte 0x8123, digit 1: {lines}")


def test_three_drops_is_a_named_error():
    print("a machine that eats a character every time gives up after 3")
    r = prog("LDAI 0x5A\nOUT\nRET\n")

    class DropAlways(OraclePort):
        def write(self, data):
            data = bytes(data)
            if data == b"8":                      # every L line has one
                data = b"\x00"
            super().write(data)
    try:
        dinoload.load(port := DropAlways(), r.code, r.origin)
    except dinoload.LoadError as e:
        check("3 attempts" in str(e) and "echoed" in str(e),
              f"LoadError names the attempts and the echo: {e}")
    else:
        check(False, "no LoadError on a machine that always drops")


def test_load_streams_the_bytes_and_checks_the_sum():
    print("load: sync, L, stream, sum")
    r = prog("LDAI 0x5A\nOUT\nRET\n")
    port = OraclePort()
    got = dinoload.load(port, r.code, r.origin)
    check_eq(got, dinoload.csum(r.code), "the monitor answered the sum")
    check_eq(port.last["idle"], True, "monitor back on the prompt")
    # the bytes are really there: ask the monitor
    port.write(b"D 8100\r")
    check_eq(port.read_until(b"> "), b"D 8100\r\n0x11\r\n> ",
             "D reads back the first byte")


def test_a_wrong_sum_is_a_named_error():
    print("a bad sum raises, and says both sums")
    r = prog("LDAI 0x5A\nOUT\nRET\n")

    class SumLiar(OraclePort):
        # the echo was perfect; what LANDED was not (a STAX that missed)
        def read_until(self, delim, timeout=1.0):
            got = super().read_until(delim, timeout)
            if delim == dinoload.PROMPT and b"0x" in got:
                got = got.replace(b"0xF0", b"0xF1")
            return got
    port = SumLiar()
    try:
        dinoload.load(port, r.code, r.origin)
    except dinoload.LoadError as e:
        check("sum mismatch" in str(e), f"LoadError names the sum: {e}")
    else:
        check(False, "no LoadError on a wrong sum")


def test_sync_swallows_a_stray_byte_and_flushes_first():
    print("a stray 0x81 in the FTDI buffer before the prompt is not fatal")
    r = prog("LDAI 0x5A\nOUT\nRET\n")

    class Stray(OraclePort):
        flushed = 0
        junk = b"\x81"

        def flush_input(self):
            self.flushed += 1

        def read_until(self, delim, timeout=1.0):
            got = super().read_until(delim, timeout)
            j, self.junk = self.junk, b""
            return j + got
    port = Stray()
    got = dinoload.load(port, r.code, r.origin)
    check_eq(got, dinoload.csum(r.code), "loaded through the junk")
    check_eq(port.flushed, 1, "the input queue was flushed before sync")


def test_fdport_keeps_what_arrives_past_the_delimiter():
    print("FdPort: the sum reply glued to the last echo is not thrown away")
    rd, wr = os.pipe()                      # the adapter, as a pipe
    port = dinoload.FdPort(fd=rd)
    # one USB read delivers the last digit's echo AND the whole reply
    os.write(wr, b"4\r\n0xF0\r\n> ")
    check_eq(port.read_until(b"4", 0.5), b"4", "the echo, alone")
    check_eq(port.read_until(b"> ", 0.5), b"\r\n0xF0\r\n> ",
             "the reply that came with it, on the next read")
    check_eq(port.read_until(b"> ", 0.1), b"", "then nothing, promptly")
    os.write(wr, b"ab")
    port.flush_input(settle=0.0)
    os.write(wr, b"> ")
    check_eq(port.read_until(b"> ", 0.5), b"> ",
             "flush drops the buffered leftover too")
    os.close(wr)
    port.close()


def test_view_shows_the_session_as_the_monitor_sends_it():
    print("view: the L line typing itself, the digits, the sum, a counter")
    r = prog("LDAI 0x5A\nOUT\nRET\n")
    seen = []
    port = OraclePort()
    dinoload.load(port, r.code, r.origin, view=seen.append)
    check_eq(b"".join(seen), b"L 8100,4\r\n" + dinoload.hexed(r.code)
             + b"\r\n0xF0\r\n> ",
             "a short load is the monitor's transcript, verbatim")
    big = prog("\n".join(["LDAI 0x11"] * 20) + "\nRET\n")   # 41 bytes
    seen = []
    dinoload.load(OraclePort(), big.code, big.origin, view=seen.append)
    text = dinoload.hexed(big.code)
    check_eq(b"".join(seen),
             b"L 8100,29\r\n" + text[:64] + b"\n  32/41 " + text[64:]
             + b"\r\n0x%02X\r\n> " % dinoload.csum(big.code),
             "a long load breaks into 32-byte rows with a done/total counter")
    seen = []
    port = OraclePort()
    dinoload.load(port, r.code, r.origin)
    dinoload.go(port, r.origin, view=seen.append)
    check_eq(b"".join(seen), b"G 8100\r\n> ", "go shows its echo and the prompt")


def test_go_runs_it_and_returns_the_output():
    print("go: G addr, then whatever the program prints up to the prompt")
    labels = asm.assemble_text(open(MON).read()).labels
    r = prog(f"LDAI 'H'\nCALL {labels['putc']:#06x}\n"
             f"LDAI 'I'\nCALL {labels['putc']:#06x}\n"
             f"CALL {labels['crlf']:#06x}\nRET\n")
    port = OraclePort()
    dinoload.load(port, r.code, r.origin)
    out = dinoload.go(port, r.origin)
    check_eq(out, b"HI\r\n", "the program's own output, prompt stripped")
    check_eq(port.last["idle"], True, "RET returned to the prompt")


def test_go_to_a_halting_program_reports_no_prompt():
    print("go: a HALT never comes back")
    r = prog("LDAI 0x3C\nOUT\nHALT\n")
    port = OraclePort()
    dinoload.load(port, r.code, r.origin)
    out = dinoload.go(port, r.origin)
    check_eq(out, None, "None: no prompt came back")
    check_eq(port.last["halted"], True, "the oracle halted")
    check_eq(port.last["out"], 0x3C, "and OB has the answer")


def test_refuses_rom_and_monitor_state():
    print("addresses the loader will not load")
    for org, why in ((0x0100, "ROM"), (0x80F0, "the monitor's own cells")):
        r = prog("RET\n", org)
        try:
            dinoload.check_placement(r.code, r.origin)
        except dinoload.LoadError:
            check(True, f"refused {org:#06x} ({why})")
        else:
            check(False, f"accepted {org:#06x} ({why})")
    r = prog("RET\n", 0x8100)
    dinoload.check_placement(r.code, r.origin)
    check(True, "0x8100 accepted")


def test_assemble_file_gives_code_and_origin():
    print("the .asm path")
    src = os.path.join(ROOT, "asm", "ram", "hello.asm")
    code, origin = dinoload.assemble_file(src)
    check_eq(origin, 0x8100, "asm/ram/hello.asm sits at 0x8100")
    check(len(code) > 0 and code[-1] == asm.OPCODES["RET"],
          "and ends with RET, so G comes back")


if __name__ == "__main__":
    for _n, _f in sorted((kv for kv in list(globals().items())
                          if kv[0].startswith("test_") and callable(kv[1]))):
        _f()
    if FAILS:
        print(f"\n{len(FAILS)} FAILED")
        for f in FAILS:
            print("  -", f)
        sys.exit(1)
    print("\ndinoload: OK")
