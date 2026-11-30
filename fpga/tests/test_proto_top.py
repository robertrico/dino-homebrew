"""The protoboard top (fpga_proto_top.py): a design drawn on the Proto card, hosted by the card's own netlist.

The merge is mechanical (guest pad `J6.5` = host connector J6 pin 5), so most of it
is tested on tiny hand-made netlists; the last tests run it on the real
peripherals/dino_proto and dino_proto_io.
"""
import tempfile

import pytest

import fpga_card_gen
import fpga_cards
import fpga_proto_top as pt
import fpga_twin_gen as g


def host():
    comps = {'J1': 'DINO_BUS_EDGE', 'J6': 'BUF_A', 'J2': 'BUS_BREAKOUT', 'U3': '74LS245'}
    nets = {'W0': [('J1', '8', 'W0'), ('J2', '8', 'P8'), ('U3', '2', 'A0')],
            'BM0': [('J6', '5', 'P5'), ('U3', '14', None)],
            'BM1': [('J6', '6', 'P6')],
            '+5V': [('J1', '2', None)], 'GND': [('J1', '7', None)]}
    return comps, nets


def guest(extra_nets=None, extra_comps=None):
    comps = {'PROTO1': pt.PROTO_VALUE, 'U9': '74LS244N', **(extra_comps or {})}
    nets = {'+5V': [('PROTO1', '+5V', None), ('U9', '20', None)],
            'GND': [('PROTO1', 'GND', None), ('U9', '10', None)],
            'SIG': [('PROTO1', 'J6.5', None), ('U9', '2', None)],
            'unconnected-(PROTO1-J6.6)': [('PROTO1', 'J6.6', None)],
            **(extra_nets or {})}
    return comps, nets


def test_a_guest_pad_lands_on_the_host_net_of_that_connector_pin():
    _, nets, _ = pt.merge(host(), guest())
    assert ('U9', '2', None) in nets['BM0']
    assert ('U3', '14', None) in nets['BM0']            # the host's own pins stay on it


def test_the_rails_join_the_hosts_rails():
    _, nets, _ = pt.merge(host(), guest())
    assert ('U9', '20', None) in nets['+5V'] and ('U9', '10', None) in nets['GND']


def test_the_guests_pad_symbol_is_not_a_chip_in_the_result_and_its_chips_are():
    comps, nets, _ = pt.merge(host(), guest())
    assert 'PROTO1' not in comps and comps['U9'] == '74LS244N'
    assert all(r != 'PROTO1' for nodes in nets.values() for r, _, _ in nodes)


def test_a_guest_net_on_two_pads_shorts_the_two_host_nets():
    _, nets, rep = pt.merge(host(), guest({'LINK': [('PROTO1', 'J6.5', None), ('PROTO1', 'J6.6', None)]}))
    both = [n for n, nodes in nets.items() if ('J6', '5', 'P5') in nodes]
    assert len(both) == 1 and ('J6', '6', 'P6') in nets[both[0]]
    assert 'BM1' in rep['shorted_host_nets'] or 'BM0' in rep['shorted_host_nets']


def test_a_guest_net_that_touches_no_pad_stays_the_guests_own():
    _, nets, _ = pt.merge(host(), guest({'LOCAL': [('U9', '3', None), ('U9', '4', None)]}))
    assert 'guest/LOCAL' in nets and 'LOCAL' not in nets


def test_a_pad_that_is_not_on_the_host_is_refused():
    with pytest.raises(pt.MergeError, match='J9.1'):
        pt.merge(host(), guest({'X': [('PROTO1', 'J9.1', None)]}))


def test_a_guest_reference_the_host_also_has_is_renamed_and_reported():
    comps, nets, rep = pt.merge(host(), guest({'Q': [('U3', '5', None)]}, extra_comps={'U3': '74LS244N'}))
    assert rep['renamed'] == {'U3': 'U3_g'}
    assert comps['U3'] == '74LS245' and comps['U3_g'] == '74LS244N'      # the host's U3 is untouched
    assert ('U3_g', '5', None) in nets['guest/Q']


def test_a_rename_that_would_collide_again_is_refused():
    with pytest.raises(pt.MergeError, match='taken'):
        pt.merge(host(), guest(extra_comps={'U3': '74LS244N', 'U3_g': '74LS244N'}))


def test_a_guest_needs_exactly_one_pad_symbol():
    gc, gn = guest()
    with pytest.raises(pt.MergeError):
        pt.merge(host(), ({k: v for k, v in gc.items() if k != 'PROTO1'}, gn))


def test_a_bus_label_that_reaches_no_pad_is_reported():
    _, _, rep = pt.merge(host(), guest({'W0': [('U9', '5', None)]}))
    assert rep['unbound'] == ['W0']


def test_bind_labels_wires_the_label_to_its_pad_and_clears_the_report():
    bound = pt.bind_labels(guest({'W0': [('U9', '5', None)]}), {'W0': 'J2.8'})
    _, nets, rep = pt.merge(host(), bound)
    assert rep['unbound'] == [] and ('U9', '5', None) in nets['W0']


def test_bind_labels_leaves_a_net_that_already_reaches_a_pad_alone():
    g0 = guest()
    assert pt.bind_labels(g0, {'SIG': 'J2.8'})[1]['SIG'] == g0[1]['SIG']


# ---- the real projects ----------------------------------------------------------

HOST = 'peripherals/dino_proto/dino_proto.kicad_sch'
GUEST = 'peripherals/dino_proto_io/dino_proto_io.kicad_sch'


@pytest.fixture(scope='module')
def real():
    d = tempfile.mkdtemp()
    return g.netlist('dino_proto', HOST, d), g.netlist('dino_proto_io', GUEST, d), d


def test_the_real_guest_reaches_the_pads_it_needs_and_nothing_is_left_unwired(real):
    h, gu, _ = real
    comps, nets, rep = pt.merge(h, gu)
    assert rep['unbound'] == [] and rep['renamed'] == {}
    assert {f'J5.{i}' for i in range(1, 9)} <= set(rep['pads_used'])          # the switches come in on CD0-7
    assert 'U76' not in comps and 'SWITCH-GATE1' not in comps                   # the card's '138 and '245 do their jobs
    nodes = lambda net: {(r, p) for r, p, _ in nets[net]}
    assert ('JP2', '2') in nodes('GND')                                         # DIR strapped low: the '245 only ever drives W
    assert {('J4', '1'), ('JP3', '2'), ('U3', '19')} <= nodes('~{CARD_RD}')     # enabled on reads only, not on every access
    for i in range(8):                                                          # switch, pull-up, the card's '245 B side, pad J5
        cd = {(r, p) for r, p, _ in nets[f'CD{i}']}
        assert {('SW1', str(i + 1)), (f'R{17 + i}', '1'), ('U3', str(18 - i)), ('J5', str(i + 1))} <= cd


def test_the_registry_entry_generates_a_card_with_the_hosts_chips_and_the_slot_shunts(real):
    _, _, d = real
    info = fpga_card_gen.generate('dino_proto_io', out_dir=d)
    assert set(info['chips']) == {'U1', 'U2', 'U3', 'U4', 'U5'}                # only the Proto card's chips: the guest adds none
    assert fpga_cards.CARDS['dino_proto_io']['window'] == 0                     # card zero answers 0x4000
    assert fpga_cards.CARDS['dino_proto_io']['shunts'] == [('JP1', '1', '2')]          # slot 0; JP2/JP3 open
