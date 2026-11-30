// Footprint geometry: where a part's pads and body land for a given origin and rotation.
// Rotation is clockwise on screen (y down), multiples of 90 degrees only.

const COS = [1, 0, -1, 0];
const SIN = [0, 1, 0, -1];
const round6 = v => Math.round(v * 1e6) / 1e6;

export function normalizeRot(r) {
  if (typeof r !== 'number' || !Number.isFinite(r) || r % 90 !== 0) return null;
  return ((r % 360) + 360) % 360;
}

export function rotate(pt, rot) {
  const r = normalizeRot(rot);
  if (r === null) throw new Error(`bad rotation: ${rot}`);
  const k = r / 90;
  return { x: pt.x * COS[k] - pt.y * SIN[k], y: pt.x * SIN[k] + pt.y * COS[k] };
}

export function placePins(spec, origin, rot) {
  if (normalizeRot(rot) === null) throw new Error(`bad rotation: ${rot}`);
  return spec.pads.map(p => {
    const r = rotate(p, rot);
    return { num: p.num, x: round6(origin.x + r.x), y: round6(origin.y + r.y) };
  });
}

export function bodyBox(spec, origin, rot) {
  const [x0, y0, x1, y1] = spec.court;
  const pts = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }].map(p => rotate(p, rot));
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  return { x0: round6(origin.x + Math.min(...xs)), y0: round6(origin.y + Math.min(...ys)),
    x1: round6(origin.x + Math.max(...xs)), y1: round6(origin.y + Math.max(...ys)) };
}

export function originForPin(spec, num, hole, rot) {
  const pad = spec.pads.find(p => p.num === String(num));
  if (!pad) throw new Error(`no such pad: ${num}`);
  const r = rotate(pad, rot);
  return { x: round6(hole.x - r.x), y: round6(hole.y - r.y) };
}
