// Snapping a part to the holes: the anchor pad goes to the hole nearest the pointer, and the
// answer says whether that place is valid. The view uses this for the ghost and for the drop.
import { normalizeRot, rotate, originForPin } from './footprints.js';
import { validatePlacement } from './placement.js';

export function snapPart(ctx, ref, point, rot, anchor = '1') {
  const { project, index } = ctx;
  const part = project.guest.parts.find(p => p.ref === ref);
  const spec = part && project.footprints[part.footprint];
  const r = normalizeRot(rot) ?? 0;
  let origin = { x: point.x, y: point.y };
  let anchorHole = null;
  if (spec && spec.pads.length) {
    const pad = spec.pads.find(p => p.num === String(anchor)) ?? spec.pads[0];
    anchorHole = index.nearest(point.x, point.y, index.pitch * 2);
    if (anchorHole) origin = originForPin(spec, pad.num, anchorHole, r);
    else {
      const off = rotate(pad, r);
      origin = { x: point.x - off.x, y: point.y - off.y };
    }
  }
  return { origin, rot, anchorHole, result: validatePlacement(ctx, ref, origin, rot) };
}
