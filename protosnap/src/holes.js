// The card's holes as the tool sees them: an index over the exported board.
// A grid hole is its own node; every hole of a rail strip is one node (the strip id).
// Interface pads (kind "pad") and the pads of fixed parts (kind "fixed") are holes too:
// a wire can land on them, a guest pin cannot.

const ADDRESS = /^([A-Za-z])(\d+)$/;

export function parseAddress(s) {
  if (typeof s !== 'string') return null;
  const m = ADDRESS.exec(s);
  if (!m) return null;
  const col = Number(m[2]);
  return Number.isInteger(col) && col >= 1 ? { row: m[1], col } : null;
}

export function formatAddress(row, col) {
  return `${row}${col}`;
}

export function buildIndex(board) {
  const pitch = board.pitch || 2.54;
  const holes = board.holes.map(h => h);
  const byId = new Map(holes.map(h => [h.id, h]));
  const add = h => { if (!byId.has(h.id)) { byId.set(h.id, h); holes.push(h); } };
  for (const p of board.pads || []) {
    add({ id: p.id, label: p.id, kind: 'pad', x: p.x, y: p.y, row: null, col: null, strip: null, net: p.net, ref: p.ref, pin: p.pin });
  }
  for (const f of board.fixed || []) {
    for (const p of f.pads) {
      add({ id: `${f.ref}.${p.num}`, label: `${f.ref}.${p.num}`, kind: 'fixed', x: p.x, y: p.y, row: null, col: null,
        strip: null, net: p.net, ref: f.ref, pin: p.num });
    }
  }
  const strips = new Map((board.strips || []).map(s => [s.id, s]));
  const buckets = new Map();
  const key = (bx, by) => `${bx},${by}`;
  for (const h of holes) {
    const k = key(Math.floor(h.x / pitch), Math.floor(h.y / pitch));
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(h);
  }
  return {
    pitch,
    holes,
    strips,
    byId: id => byId.get(id),
    at(x, y, tol = 0.3) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      const bx = Math.floor(x / pitch), by = Math.floor(y / pitch);
      let best = null, bestD = Infinity;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        for (const h of buckets.get(key(bx + i, by + j)) || []) {
          const d = Math.hypot(h.x - x, h.y - y);
          if (d <= tol && d < bestD) { best = h; bestD = d; }
        }
      }
      return best;
    },
    nearest(x, y, max = pitch * 2) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      const r = Math.ceil(max / pitch);
      const bx = Math.floor(x / pitch), by = Math.floor(y / pitch);
      let best = null, bestD = Infinity;
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
        for (const h of buckets.get(key(bx + i, by + j)) || []) {
          const d = Math.hypot(h.x - x, h.y - y);
          if (d <= max && (d < bestD - 1e-9 || (Math.abs(d - bestD) <= 1e-9 && best && h.id < best.id))) { best = h; bestD = d; }
        }
      }
      return best;
    },
    nodeOf(id) {
      const h = byId.get(id);
      return h && h.strip ? h.strip : id;
    },
    stripNet(node) {
      const s = strips.get(node);
      return s ? s.net : null;
    },
    railHoles(net) {
      return holes.filter(h => (h.kind === 'rail' || h.kind === 'bias') && h.net === net);
    },
  };
}
