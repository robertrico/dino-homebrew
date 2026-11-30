// Can this part sit here? Pure: the answer is a list of named problems, never an exception.
import { bodyBox, normalizeRot, placePins } from './footprints.js';

const EPS = 1e-6;

function inPolygon(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    // on an edge counts as inside
    const cross = (pt.x - xi) * (yj - yi) - (pt.y - yi) * (xj - xi);
    if (Math.abs(cross) < 1e-9 && Math.min(xi, xj) - EPS <= pt.x && pt.x <= Math.max(xi, xj) + EPS
      && Math.min(yi, yj) - EPS <= pt.y && pt.y <= Math.max(yi, yj) + EPS) return true;
    if ((yi > pt.y) !== (yj > pt.y) && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const overlaps = (a, b) => a.x0 < b.x1 - EPS && b.x0 < a.x1 - EPS && a.y0 < b.y1 - EPS && b.y0 < a.y1 - EPS;

export function validatePlacement(ctx, ref, origin, rot) {
  const { project, index, state } = ctx;
  const problems = [];
  const bad = (code, message, extra = {}) => problems.push({ code, message, ...extra });
  const part = project.guest.parts.find(p => p.ref === ref);
  if (!part) return { ok: false, problems: [{ code: 'unknown-part', message: `${ref} is not a part of this circuit` }] };
  const r = normalizeRot(rot);
  if (r === null) bad('bad-rotation', `Rotation ${rot} is not a multiple of 90 degrees`);
  if (!origin || !Number.isFinite(origin.x) || !Number.isFinite(origin.y)) bad('bad-origin', 'The position is not a point on the card');
  if (problems.length) return { ok: false, problems };
  const spec = project.footprints[part.footprint];
  if (!spec) return { ok: false, problems: [{ code: 'no-footprint', message: `No footprint for ${ref} (${part.footprint})` }] };

  const outline = project.board.outline;
  const pins = placePins(spec, origin, r);
  const box = bodyBox(spec, origin, r);
  const corners = [{ x: box.x0, y: box.y0 }, { x: box.x1, y: box.y0 }, { x: box.x1, y: box.y1 }, { x: box.x0, y: box.y1 }];
  const offPin = pins.find(p => !inPolygon(p, outline));
  if (offPin) bad('off-card', `Pin ${offPin.num} would be off the card`);
  else if (corners.some(c => !inPolygon(c, outline))) bad('off-card', `${ref} would hang off the card`);

  const used = new Map();
  for (const [other, placed] of Object.entries(state.parts || {})) {
    if (other === ref) continue;
    const oPart = project.guest.parts.find(p => p.ref === other);
    const oSpec = oPart && project.footprints[oPart.footprint];
    if (!oSpec) continue;
    for (const q of placePins(oSpec, placed.origin, normalizeRot(placed.rot) ?? 0)) {
      const h = index.at(q.x, q.y);
      if (h) used.set(h.id, `${other}.${q.num}`);
    }
  }
  const seen = new Map();
  for (const p of pins) {
    const h = index.at(p.x, p.y);
    if (!h) { if (!offPin) bad('no-hole', `Pin ${p.num} is not over a hole`, { pin: p.num }); continue; }
    if (h.kind === 'fixed' || h.kind === 'pad') bad('under-fixed', `Pin ${p.num} lands on ${h.id}, a pad of the card`, { pin: p.num, holeId: h.id });
    else if (used.has(h.id)) bad('hole-occupied', `Pin ${p.num} lands on ${h.label}, already used by ${used.get(h.id)}`, { pin: p.num, holeId: h.id });
    if (seen.has(h.id)) bad('pin-collision', `Pins ${seen.get(h.id)} and ${p.num} land in the same hole (${h.label})`, { holeId: h.id });
    seen.set(h.id, p.num);
  }

  for (const f of project.board.fixed) {
    const fSpec = project.footprints[f.footprint];
    if (!fSpec) continue;
    const fBox = bodyBox(fSpec, { x: f.x, y: f.y }, normalizeRot(f.rot) ?? 0);
    if (overlaps(box, fBox)) { bad('collides-fixed', `${ref} would sit on ${f.ref}`, { with: f.ref }); break; }
  }
  for (const [other, placed] of Object.entries(state.parts || {})) {
    if (other === ref) continue;
    const oPart = project.guest.parts.find(p => p.ref === other);
    const oSpec = oPart && project.footprints[oPart.footprint];
    if (!oSpec) continue;
    if (overlaps(box, bodyBox(oSpec, placed.origin, normalizeRot(placed.rot) ?? 0))) {
      bad('collides-part', `${ref} would overlap ${other}`, { with: other });
    }
  }
  return { ok: problems.length === 0, problems };
}
