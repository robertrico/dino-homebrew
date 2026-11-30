"""The protoboard 'top': the Proto card's own netlist as the host of a guest design.

A design drawn on the Proto card (peripherals/dino_proto_io, ...) carries one
DINO_PROTO symbol whose pins are the card's pads: `J6.5`, `J5.1`, `JP1.3` (a pin of any connector or header on the card), and the rails
`+5V`, `GND`, ... Each pad is one pin of one connector on the card
(peripherals/dino_proto), so merging the two netlists is exact and mechanical:

    guest net with a PROTO1 pin `J6.5`  ->  the host net that has J6 pin 5
    guest net with a PROTO1 pin `GND`   ->  the host net named GND
    guest net touching no pad           ->  stays the guest's own, prefixed `guest/`

The result is one (comps, nets) like any card's, on the same 37-pin edge from
the host's DINO_BUS_EDGE, so fpga_twin_gen.build() turns it into a card module
with the Proto card's real buffers, '138, '245 and jumpers in the loop, and
the guest's chips behind its pads. Logic, not timing, like the rest of the twin.

A guest that drew a bus signal by label but never wired it to a pad is the
usual mistake: the label means nothing outside its own sheet. merge() reports
those (`unbound`) so a card that reads wrong says why.
"""
import re

RAILS = ('+5V', 'GND', '+3.3V', '+12V', '-12V')
PROTO_VALUE = 'DINO_PROTO'


class MergeError(ValueError):
    pass


def _leaf(n):
    return n.rsplit('/', 1)[-1]


def bind_labels(guest, mapping):
    """A guest whose labelled nets also reach the named pads: {net leaf: pad}.

    A stand-in for wiring those nets to the PROTO1 pad in KiCad, so the twin can
    run a design that is not wired yet. A net that already reaches a pad is left
    alone, so the entry can stay in the registry after the drawing is finished."""
    gc, gn = guest
    protos = [r for r, v in gc.items() if v == PROTO_VALUE]
    if len(protos) != 1:
        raise MergeError(f'guest must have exactly one {PROTO_VALUE} symbol, found {protos}')
    out = {n: list(nodes) for n, nodes in gn.items()}
    for n, nodes in out.items():
        pad = mapping.get(_leaf(n))
        if pad and not any(r == protos[0] for r, _, _ in nodes):
            nodes.append((protos[0], pad, None))
    return gc, out


def merge(host, guest, guest_prefix='guest/'):
    """(host comps, nets), (guest comps, nets) -> (comps, nets, report)."""
    hc, hn = host
    gc, gn = guest
    protos = [r for r, v in gc.items() if v == PROTO_VALUE]
    if len(protos) != 1:
        raise MergeError(f'guest must have exactly one {PROTO_VALUE} symbol, found {protos}')
    proto = protos[0]
    # two KiCad projects number their parts independently (C1, J1 are on both boards): a guest
    # reference the host also has becomes `<ref>_g`; the report says which, for the registry's refs
    renamed = {r: f'{r}_g' for r in gc if r != proto and r in hc}
    if renamed:
        taken = set(hc) | set(gc)
        if any(v in taken for v in renamed.values()):
            raise MergeError(f'cannot rename guest references {sorted(renamed)}: the new names are taken')
        gc = {renamed.get(r, r): v for r, v in gc.items()}
        gn = {n: [(renamed.get(r, r), p, x) for r, p, x in nodes] for n, nodes in gn.items()}

    host_at = {(r, p): n for n, nodes in hn.items() for r, p, _ in nodes}

    def host_net(pad):
        if pad in RAILS:
            if pad not in hn:
                raise MergeError(f'host has no {pad} net')
            return pad
        m = re.fullmatch(r'([A-Z]+\d+)\.(\d+)', pad)
        if not m or (m.group(1), m.group(2)) not in host_at:
            raise MergeError(f'pad {pad} is not on the host')
        return host_at[(m.group(1), m.group(2))]

    # which host nets does each guest net reach through its pads
    reach = {}
    for n, nodes in gn.items():
        hits = {host_net(p) for r, p, _ in nodes if r == proto}
        if hits:
            reach[n] = hits

    # a guest net on two pads shorts those host nets together: union them under one name
    parent = {n: n for n in hn}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x
    for hits in reach.values():
        hits = sorted(hits)
        for other in hits[1:]:
            parent[find(other)] = find(hits[0])

    nets = {}
    for n, nodes in hn.items():
        nets.setdefault(find(n), []).extend(nodes)
    for n, hits in reach.items():
        nets[find(next(iter(sorted(hits))))].extend(x for x in gn[n] if x[0] != proto)
    unbound = []
    for n, nodes in gn.items():
        if n in reach or n.startswith('unconnected-'):
            continue
        nets[guest_prefix + n] = list(nodes)
        if _leaf(n) in {_leaf(h) for h in hn if not h.startswith('unconnected-')} and not n.startswith('/IS'):
            unbound.append(n)
    comps = dict(hc)
    comps.update({r: v for r, v in gc.items() if r != proto})
    report = {'renamed': renamed, 'pads_used': sorted({p for n, nodes in gn.items() if not n.startswith('unconnected-') for r, p, _ in nodes if r == proto}),
              'shorted_host_nets': sorted({find(n) for n in hn if find(n) != n}),
              'unbound': sorted(unbound)}
    return comps, nets, report
