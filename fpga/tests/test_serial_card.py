"""The serial design on the Proto card (peripherals/dino_proto_serial) in the FPGA twin.

Fast tests: the registry entry, the merge, the generated card, and the suite's serial checker
(fpga_twin_suite.SERIAL_RUNS). The last test builds the twin with Verilator (about three minutes) and
runs the images; it needs DINO_TWIN_BUILD=1 and ~/oss-cad-suite.
"""
import os
import tempfile

import pytest

import fpga_card_gen
import fpga_cards
import fpga_proto_top as pt
import fpga_twin_gen as g
import fpga_twin_suite as suite

NAME = 'dino_proto_serial'
HOST = 'peripherals/dino_proto/dino_proto.kicad_sch'


@pytest.fixture(scope='module')
def merged():
    d = tempfile.mkdtemp()
    host = g.netlist('dino_proto', HOST, d)
    guest = g.netlist(NAME, fpga_cards.CARDS[NAME]['sch'], d)
    return pt.merge(host, guest), d


def test_the_entry_seats_the_serial_design_on_the_proto_host_at_window_1():
    c = fpga_cards.CARDS[NAME]
    assert c['kind'] == 'kicad' and c['host'] == HOST and c['window'] == 1
    assert c['oracle'] is None                         # the UART is temporal
    assert c['outputs'] == {'sout': 'io_SOUT'} and c['bind']['io_SIN_xo'] == 'sin'


def test_the_shunts_are_slot_1_and_the_245_enable_and_not_the_direction_link(merged):
    (comps, nets, _), _ = merged
    pin_net = {(r, p): n for n, nodes in nets.items() for r, p, _ in nodes}
    shunts = fpga_cards.CARDS[NAME]['shunts']
    assert ('JP1', '3', '4') in shunts and ('JP3', '1', '2') in shunts
    assert not [s for s in shunts if s[0] == 'JP2']     # DIR is the 16550's DDIS: the link stays open
    # JP1 column 1: top O1 (pin 3) to the bottom ~{CARD_SEL} (pin 4), the same host nets the '138's Y1 and the guest chip-select sit on
    assert pin_net[('JP1', '3')] != pin_net[('JP1', '4')]
    assert any(r == 'U103' and p == '14' for r, p, _ in nets[pin_net[('JP3', '1')]])   # SEL pad = the 16550's chip select
    # JP2 pin 2 (DIR) is what the 16550's DDIS (U103.23) drives
    assert any(r == 'U103' and p == '23' for r, p, _ in nets[pin_net[('JP2', '2')]])


def test_the_ftdi_header_is_renamed_and_the_entry_still_finds_it(merged):
    (comps, _, rep), _ = merged
    assert rep['renamed']['J1'] == 'J1_g' and comps['J1_g'] == 'FTDI I/O'
    assert rep['unbound'] == [] and rep['shorted_host_nets'] == []


def test_the_generated_card_has_the_proto_chips_and_the_uart_and_the_two_serial_ports(merged):
    _, d = merged
    info = fpga_card_gen.generate(NAME, out_dir=d)
    assert {'U1', 'U2', 'U3', 'U4', 'U5', 'U103', 'U104', 'Y1'} <= set(info['chips'])
    text = open(os.path.join(d, f'{NAME}.v')).read()
    assert 'io_SIN_xo' in text and 'io_SOUT' in text


def test_the_slot_table_builds_with_the_card_in_j2_and_sout_driven_by_it():
    import fpga_slots_gen
    v = fpga_slots_gen.system({'J1': 'dino_proto_io', 'J2': NAME, 'J3': 'deadbeef_card'})
    assert f'{NAME} j2' in v and '.io_SIN_xo(sin)' in v and 'assign sout = j2_io_SOUT' in v


# ---- the checker --------------------------------------------------------------------

def row(**kw):
    return {'img': 'x', 'end': 'HALT', 'ob': 0x53, 'sout': b'', **kw}


def run_(end='HALT', ob='53', sout=(), contention=0):
    return {'end': end, 'OB': ob, 'sout': list(sout), 'contention': contention, 'ticks': 1}


def test_a_matching_run_passes():
    assert suite.serial_ok(row(), run_(), {0x53}, b'')[0]


@pytest.mark.parametrize('r, why', [
    (run_(ob='54'), 'OB'), (run_(end='TIMEOUT'), 'ended'), (run_(contention=3), 'contention'),
    (run_(sout=[0x41]), 'SOUT')])
def test_a_wrong_run_fails_and_says_why(r, why):
    ok, msg = suite.serial_ok(row(), r, {0x53}, b'')
    assert not ok and why in msg


def test_the_sout_forms():
    ok = lambda so, data: suite.serial_ok(row(), run_(sout=data), None, so)[0]      # noqa: E731
    assert ok(('chars', b'.'), b'...') and not ok(('chars', b'.'), b'') and not ok(('chars', b'.'), b'.x')
    assert ok(('contains', b'28'), b'a 28 b') and not ok(('contains', b'28', b'29'), b'a 28 b')
    assert ok(('pattern', rb'RM(IM)+I?'), b'RMIMIMI') and not ok(('pattern', rb'RM(IM)+I?'), b'RMMMM')


def test_the_oracle_rows_take_their_expectation_from_the_oracle():
    r = [x for x in suite.SERIAL_RUNS if x['img'] == 'sertx'][0]
    ob, so, _ = suite.serial_expect(r)
    assert ob == {0x53} and so == b'DINO\r\n'
    r = [x for x in suite.SERIAL_RUNS if x['img'] == 'serid_aa'][0]
    assert suite.serial_expect(r)[0] == {0xAA}


def test_every_serial_image_the_netsim_suite_skips_is_either_in_the_rows_or_named_here():
    import netsim_suite
    rows = {r['img'] for r in suite.SERIAL_RUNS}
    # not run on purpose: probes with no result to judge (scope stimulus, baud rates, soaks), the
    # monitor/hello/txsoak family the hosts load programs into, and the ladder steps that show a
    # count on OB for a millisecond (intresume)
    waived = {'serprobe', 'serbaud', 'serlcr', 'serlive', 'sertx00', 'serrx0', 'serrxlcr', 'serrxlive',
              'rxsoak', 'txsoak', 'txlive', 'monitor', 'hello', 'intresume'}
    stems = {f[5:-4] for f in os.listdir(os.path.join(suite.ROOT, 'roms'))
             if f.startswith('PROG_') and f.endswith('.bin') and netsim_suite.NEEDS_CARD.match(f[:-4])}
    assert stems - {'deadbeef'} - rows - waived == set()


@pytest.mark.skipif(not os.environ.get('DINO_TWIN_BUILD') or not os.path.isdir(os.path.expanduser('~/oss-cad-suite')),
                    reason='builds the twin with Verilator (~3 min): DINO_TWIN_BUILD=1')
def test_the_quick_serial_images_run_on_the_built_twin():
    d = tempfile.mkdtemp()
    twin = suite.build(1, {'J1': 'dino_proto_io', 'J2': NAME, 'J3': 'deadbeef_card'}, out_dir=d)
    for r in SERIAL_QUICK:
        row_ = [x for x in suite.SERIAL_RUNS if x['img'] == r][0]
        ob, so, _ = suite.serial_expect(row_)
        res = suite.run(twin, f'PROG_{r}', extra=row_['args'], cwd=d)
        ok, why = suite.serial_ok(row_, res, ob, so)
        assert ok, f'{r}: {why}'


SERIAL_QUICK = ['sertx', 'serid', 'serlsr', 'seriir', 'serloop', 'inthalt']
