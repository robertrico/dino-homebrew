#!/usr/bin/env python3
"""Every runnable image on the FPGA twin, simulated, against the oracle.

    python3 fpga/generators/fpga_twin_suite.py [--seeds N] [--only PROG_x] [--cards] [--serial]
                                               [--slots J1=dino_proto_io,J2=dino_proto_serial,...]

The twin is built for the slot table (fpga_slots_gen.SLOTS: card zero in
J1, the DEADBEEF card in J3; --slots seats another, e.g. the serial design on
the Proto card in J2). For each power-up seed
it is regenerated (each stateful part's power-up state) and built with
Verilator, then each image runs until HALT. Pass = HALT, OB as the oracle
says, and no tick with two drivers on one net.

The oracle (progrom_gen.simulate) runs each image with the same slot table
(fpga_cards.oracle_cards): card zero with every switch open reads 0xFF,
the DEADBEEF card its cells. The serial card is not oracled in this list (its
UART is temporal), so the oracle sees slot 1 empty, as netsim_suite does, and
the images that drive it are not in this list: --serial runs them.

--serial needs a seated serial card (dino_proto_serial, by default in J2 with
--slots) and runs SERIAL_RUNS: each image with a host-side serial line
(+SIN= typed at 9600 8N1, SOUT decoded by twin_tb.cpp) and checks HALT or
TIMEOUT, OB, the bytes on SOUT and no contention. Expected values come from
the oracle (progrom_gen.simulate with serial_in, a test double, not a UART
model) where it scores the image, else from the image's own asm header /
roms/README.md, named per row ("src"). Rows the oracle cannot score are
UNORACLED terminal-read images (CLAUDE.md); their SOUT is checked against
what the header says it prints.

--cards runs the images that need a switch setting, on seed 1, and prints
what they show (no oracle: their answers are datasheet-sourced; compare the
log against a known-good one).
"""
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..', '..', 'docs', 'notes'))   # the shared tools: netlist, bus, oracle
import fpga_cards  # noqa: E402
import fpga_slots_gen  # noqa: E402
import netsim_suite  # noqa: E402  (image filter and source check only)
import progrom_gen as pg  # noqa: E402

ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
FPGA = os.path.join(ROOT, 'fpga')
GEN = os.path.join(FPGA, 'gen')
TOOLS = os.path.expanduser('~/oss-cad-suite/bin')
EMPTY = 0xFF                 # SW1 with every switch open

# images that need a card the netsim twin does not have, and which card
CARD_IMAGES = {'PROG_deadbeef': 'deadbeef_card'}


def build(seed, slots=None, out_dir=GEN):
    """Generate the twin for a slot table and build it; -> the executable."""
    fpga_slots_gen.generate(seed=seed, slots=slots, out_dir=out_dir)
    files = open(os.path.join(out_dir, 'dino_system_files.txt')).read().split()
    env = dict(os.environ, PATH=TOOLS + ':' + os.environ['PATH'])
    mdir = os.path.join(out_dir, 'sim_build')
    r = subprocess.run(['verilator', '--cc', '--exe', '--build', '-O3', '-j', '8',
                        '-Wno-fatal', '-Wno-lint', '-Wno-style', '-DSIM', '-DU24_HEX=""',
                        f'-I{out_dir}', '--top-module', 'dino_system', '-Mdir', mdir,
                        '-o', 'twin', os.path.join(FPGA, 'ttl_fpga.v'), *files,
                        os.path.join(FPGA, 'sim', 'twin_tb.cpp')],
                       cwd=FPGA, env=env, capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stdout[-3000:] + r.stderr[-3000:])
    return os.path.join(mdir, 'twin')


def hexfile(stem, out_dir=GEN):
    out = os.path.join(out_dir, f'{stem}.hex')
    data = open(os.path.join(ROOT, 'roms', stem + '.bin'), 'rb').read()
    open(out, 'w').write('\n'.join(f'{b:02x}' for b in data) + '\n')
    return out


def run(twin, stem, max_ticks=2_000_000_000, hexf=None, cwd=GEN, extra=()):
    hexf = hexf or hexfile(stem, cwd)
    for a in extra:                       # a +MAX_TICKS= in extra is the limit (the first plusarg wins)
        if a.startswith('+MAX_TICKS='):
            max_ticks = int(a[11:])
    extra = [a for a in extra if not a.startswith('+MAX_TICKS=')]
    p = subprocess.run([twin, f'+U24={hexf}', f'+MAX_TICKS={max_ticks}', *extra],
                       cwd=cwd, capture_output=True, text=True)
    m = re.search(r'^(HALT|TIMEOUT) OB=(\w+) ticks=(\d+) contention=(\d+)', p.stdout, re.M)
    if not m:
        return {'end': 'ERROR', 'tail': (p.stdout + p.stderr)[-300:]}
    sout = [int(b, 16) for b in re.findall(r'^SOUT (\w\w)', p.stdout, re.M)]
    return {'end': m.group(1), 'OB': m.group(2), 'ticks': int(m.group(3)),
            'contention': int(m.group(4)), 'sout': sout}


def oracle_images(slots, skipped=None):
    """[(stem, expected OB, oracle steps)] for every image the twin can run
    with this slot table, expected values from the oracle with the same
    table."""
    skipped = [] if skipped is None else skipped
    cards = fpga_cards.oracle_cards(slots, {'switches': EMPTY})
    seated = set(slots.values())
    out = []
    for f in sorted(os.listdir(os.path.join(ROOT, 'roms'))):
        stem = f[:-4]
        if not (f.startswith('PROG') and f.endswith('.bin')):
            continue
        if stem in CARD_IMAGES:
            if CARD_IMAGES[stem] not in seated:
                skipped.append((stem, f'needs {CARD_IMAGES[stem]} seated'))
                continue
        elif netsim_suite.NEEDS_CARD.match(stem):
            continue
        if not netsim_suite.source_matches(stem):
            raise SystemExit(f'roms/{f} is not its asm source: rebuild before trusting it')
        img = open(os.path.join(ROOT, 'roms', f), 'rb').read()
        try:
            r = pg.simulate(None, image=img, switches=EMPTY, serial=False,
                            max_steps=5000000, cards=cards)
        except pg.BuildError as e:
            skipped.append((stem, f'oracle: {e}'))
            continue
        if r['halted'] and r['out'] is not None:
            out.append((stem, r['out'], r.get('steps')))
        else:
            skipped.append((stem, 'never HALTs'))
    return out


# --serial: the images that need the serial card, each with a host-side serial line.
#   img      PROG_<img>
#   args     twin_tb.cpp plusargs: +SIN=<typed at 9600 8N1> (\r = CR, ~ = two seconds of idle line),
#            +SW=<card zero's switches, 1 = closed>, +HALT_TICKS, +MAX_TICKS
#   end      HALT, or TIMEOUT for an image that never halts (judged on OB and SOUT at the limit)
#   ob       an int, a set of ints, None (not judged) or 'oracle' (progrom_gen.simulate(**oracle))
#   sout     bytes (exact), ('chars', b) (only those characters, at least one), ('contains', b, ...),
#            ('pattern', regex) or 'oracle'
#   src      where the expectation comes from, printed with the result
# The oracle's serial is a scripted test double, not a UART model (progrom_gen, "the scripted serial
# stimulus"): it scores the images whose result is the same however the clock falls. The interrupt
# images are UNORACLED in roms/README.md (their request lands where the UART's crystal puts it); their
# rows take the image's own header table.
_H = ['+HALT_TICKS=500000', '+MAX_TICKS=300000000']
_WAKE = '+HALT_TICKS=2000000000'      # a HALT that waits for the first typed byte is not the end
SERIAL_RUNS = [
    {'img': 'sertx', 'args': _H, 'end': 'HALT', 'ob': 'oracle', 'sout': 'oracle', 'oracle': {'serial_in': b''}},
    {'img': 'serid', 'args': _H, 'end': 'HALT', 'ob': 'oracle', 'sout': b'', 'oracle': {'serial_in': b''}},
    {'img': 'serid_aa', 'args': _H, 'end': 'HALT', 'ob': 'oracle', 'sout': b'', 'oracle': {'serial_in': b''}},
    {'img': 'serlsr', 'args': _H, 'end': 'HALT', 'ob': 'oracle', 'sout': b'', 'oracle': {'serial_in': b''}},
    {'img': 'seriir', 'args': _H, 'end': 'HALT', 'ob': 0xC1, 'sout': b'',
     'src': 'asm/seriir.asm header (the oracle refuses IIR)'},
    {'img': 'serloop', 'args': _H, 'end': 'HALT', 'ob': 0x53, 'sout': b'',
     'src': 'asm/serloop.asm header (the oracle has no loopback)'},
    {'img': 'serrx', 'args': ['+SIN=Hi', _WAKE, '+MAX_TICKS=40000000'], 'end': 'TIMEOUT', 'ob': 'oracle',
     'sout': 'oracle', 'oracle': {'serial_in': b'Hi', 'serial_echo_paced': True}},
    {'img': 'imon', 'args': ['+SIN=\\rD 0000\\r~', '+MAX_TICKS=150000000'], 'end': 'TIMEOUT', 'ob': 'oracle',
     'sout': 'oracle', 'oracle': {'serial_in': b'\rD 0000\r', 'serial_echo_paced': True}},
    {'img': 'basic', 'args': ['+SIN=\\rG 0A00\\r~PRINT 2/3\\r~PRINT PEEK(16384)\\r~', '+MAX_TICKS=400000000', '+SW=80'],
     'end': 'TIMEOUT', 'ob': None, 'sout': ('contains', b' 0.6666667', b' 127.0'),
     'src': 'CLAUDE.md: SCELBAL PRINT 2/3 = 0.6666667 (the 8008\'s digits); PEEK(16384) reads card zero, '
            'SW=80 closes switch 8 so SW1 reads 0x7F = 127 (switches are active low)'},
    {'img': 'intmask', 'args': ['+MAX_TICKS=100000000'], 'end': 'TIMEOUT', 'ob': 0x39, 'sout': b'.',
     'src': 'asm/intmask.asm header: 0x39 stays, terminal shows "."; a HALT on 0xE7 would be the fail'},
    {'img': 'inthalt', 'args': _H, 'end': 'HALT', 'ob': 0x5A, 'sout': b'DINO', 'src': 'asm/inthalt.asm header'},
    {'img': 'intflags', 'args': ['+HALT_TICKS=500000', '+MAX_TICKS=1500000000'], 'end': 'HALT', 'ob': 0x5A,
     'sout': ('chars', b'.'), 'src': 'asm/intflags.asm header: 0x5A, a dot per interrupt'},
    {'img': 'intcount', 'args': ['+MAX_TICKS=300000000'], 'end': 'TIMEOUT', 'ob': None,
     'sout': ('pattern', rb'RM(IM)+I?'), 'src': 'asm/intcount.asm header: R M I M I ..., one interrupt per loop'},
    *[{'img': 'intaddrsw', 'args': [f'+SW={sw:02x}', '+MAX_TICKS=100000000'], 'end': 'HALT',
       'ob': {0x40, 0x42, 0x43, 0x45}, 'sout': ('chars', b'.'), 'label': f'intaddrsw SW={sw:02x}',
       'src': 'asm/intaddrsw.asm header: an opcode address only'} for sw in (0, 1, 2, 3, 4, 5)],
    {'img': 'intaddr', 'args': ['+MAX_TICKS=100000000'], 'end': 'HALT', 'ob': {0x40, 0x42, 0x43, 0x45},
     'sout': ('chars', b'.'), 'src': 'asm/intaddr.asm header: an opcode address only'},
    {'img': 'intser', 'args': ['+SIN=Hi!', _WAKE, '+MAX_TICKS=40000000'], 'end': 'TIMEOUT', 'ob': ord('!'),
     'sout': b'Hi!', 'src': 'asm/intser.asm header: the char on OB and echoed'},
]


def serial_expect(row):
    """(OB set or None, sout spec, source) for a SERIAL_RUNS row, the oracle's where it says so."""
    ob, so, src = row['ob'], row['sout'], row.get('src', 'oracle')
    if 'oracle' in row:
        img = open(os.path.join(ROOT, 'roms', f'PROG_{row["img"]}.bin'), 'rb').read()
        r = pg.simulate(None, image=img, switches=EMPTY, max_steps=3000000, **row['oracle'])
        if ob == 'oracle':
            ob = r['out']
        if so == 'oracle':
            so = r['tx']
    return (None if ob is None else ({ob} if isinstance(ob, int) else set(ob))), so, src


def serial_ok(row, r, ob, so):
    """Did the twin's run r meet the row's expectation? -> (ok, why-not)."""
    if r['end'] != row['end']:
        return False, f'ended {r["end"]}, want {row["end"]}'
    if r.get('contention'):
        return False, f'contention on {r["contention"]} ticks'
    if ob is not None and int(r['OB'], 16) not in ob:
        return False, f'OB 0x{r["OB"]}, want ' + '/'.join(f'0x{b:02X}' for b in sorted(ob))
    got = bytes(r['sout'])
    if isinstance(so, bytes):
        if got != so:
            return False, f'SOUT {got!r}, want {so!r}'
    elif so[0] == 'chars':
        if not got or set(got) - set(so[1]):
            return False, f'SOUT {got[:40]!r}, want only {so[1]!r}'
    elif so[0] == 'contains':
        if not all(p in got for p in so[1:]):
            return False, f'SOUT {got!r} lacks {[p for p in so[1:] if p not in got]!r}'
    elif so[0] == 'pattern':
        if not re.fullmatch(so[1], got):
            return False, f'SOUT {got[:60]!r} does not match {so[1]!r}'
    return True, ''


def serial_runs(twin, only=None, cwd=GEN):
    """Run SERIAL_RUNS on a built twin; print one line per row. -> number failing."""
    fails = 0
    for row in SERIAL_RUNS:
        name = row.get('label', row['img'])
        if only and only not in (row['img'], 'PROG_' + row['img'], name):
            continue
        ob, so, src = serial_expect(row)
        r = run(twin, f'PROG_{row["img"]}', extra=row['args'], cwd=cwd)
        if r['end'] == 'ERROR':
            ok, why = False, r['tail']
        else:
            ok, why = serial_ok(row, r, ob, so)
        fails += not ok
        want = '-' if ob is None else '/'.join(f'0x{b:02X}' for b in sorted(ob))
        print(f'{name:18s} {"ok  " if ok else "FAIL"} {r["end"]:7s} OB={r.get("OB", "--")} (want {want}) '
              f'sout={bytes(r.get("sout", []))[:30]!r} [{src}]' + ('' if ok else f'\n{"":18s} {why}'))
    return fails


# --cards: (image, plusargs) -- card zero's switches
CARD_RUNS = [
    ('dip', ['+SW=00']), ('dip', ['+SW=e1']),
]


def card_runs(twin, cwd=GEN):
    for img, args in CARD_RUNS:
        r = run(twin, f'PROG_{img}', extra=args, cwd=cwd,
                max_ticks=int(next((a[11:] for a in args if a.startswith('+MAX_TICKS=')),
                                   2_000_000_000)))
        print(f'== {img} {" ".join(args)}')
        line = ''.join(f'{b:02x} ' for b in r['sout'])
        print(f'{line}{r["end"]} OB={r["OB"]} ticks={r["ticks"]} contention={r["contention"]}')


def main(argv):
    seeds = int(argv[argv.index('--seeds') + 1]) if '--seeds' in argv else 3
    only = argv[argv.index('--only') + 1] if '--only' in argv else None
    slots = fpga_slots_gen.SLOTS
    if '--slots' in argv:       # --slots J1=dino_proto_io,J3=deadbeef_card: another slot table for this run
        slots = dict(kv.split('=') for kv in argv[argv.index('--slots') + 1].split(','))
    print('slots: ' + '  '.join(f'{s}={n}' for s, n in sorted(slots.items())))
    if '--cards' in argv:
        card_runs(build(1, slots))
        return 0
    if '--serial' in argv:
        if 'dino_proto_serial' not in slots.values():
            raise SystemExit('--serial needs a serial card seated: --slots J1=dino_proto_io,J2=dino_proto_serial')
        fails = serial_runs(build(1, slots), only)
        print(f'{fails} failing run(s)')
        return fails
    skipped = []
    imgs = [i for i in oracle_images(slots, skipped) if only is None or i[0] == only]
    results = {stem: [] for stem, _, _ in imgs}
    fails = 0
    for seed in range(1, seeds + 1):
        twin = build(seed, slots)
        for stem, want, _ in imgs:
            r = run(twin, stem)
            ok = (r['end'] == 'HALT' and r.get('OB', '').lower() == f'{want:02x}'
                  and r.get('contention') == 0)
            fails += not ok
            cell = ('ok ' if ok else 'FAIL ') + r.get('OB', r['end'])
            if r.get('contention'):
                cell += f' c={r["contention"]}'
            results[stem].append(cell)
    for stem, want, _ in imgs:
        print(f'{stem:18s} want 0x{want:02X}   ' + '  '.join(results[stem]))
    for stem, why in skipped:
        print(f'{stem:18s} not run: {why}')
    if only is None and 'dino_proto_serial' in slots.values():
        print('-- serial and interrupt images, with a host-side serial line (--serial):')
        fails += serial_runs(twin)
    print(f'{fails} failing run(s)')
    return fails


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
