// Click-to-point wire routing as a small state machine. No DOM: the view feeds it clicks on holes
// and draws what it holds. Every wire it produces is orthogonal and changes face only at a hole.
import { COLORS, GAUGES, routeL } from './wires.js';

const FACES = ['front', 'back'];

export function createRouter({ index, autoFinish = null }) {
  let active = false, color = null, gauge = null, startHoleId = null;
  let points = [];
  let nextFlip = false;

  const reset = () => { active = false; points = []; nextFlip = false; startHoleId = null; };
  const pointAt = (hole, face, withHole = true) => ({ x: hole.x, y: hole.y, face, ...(withHole ? { holeId: hole.id } : {}) });

  function finish() {
    const moved = points.some(p => Math.hypot(p.x - points[0].x, p.y - points[0].y) > 1e-6);
    const wire = active && points.length >= 2 && moved ? { gauge, color, points: points.map(p => ({ ...p })) } : null;
    reset();
    return wire;
  }

  return {
    get active() { return active; },
    get points() { return points.map(p => ({ ...p })); },
    get color() { return color; },
    get gauge() { return gauge; },
    start({ holeId, color: c, gauge: g, face }) {
      const hole = index.byId(holeId);
      if (!hole) return { ok: false, error: `${holeId} is not a hole` };
      if (!COLORS.includes(c)) return { ok: false, error: `${c} is not a spool colour` };
      if (!GAUGES[g]) return { ok: false, error: `${g} AWG is not available` };
      if (!FACES.includes(face)) return { ok: false, error: `${face} is not a face` };
      reset();
      active = true; color = c; gauge = g; startHoleId = holeId;
      points = [pointAt(hole, face)];
      return { ok: true };
    },
    click(holeId, face) {
      if (!active) return { ok: false, error: 'no wire in progress', events: [] };
      const hole = index.byId(holeId);
      if (!hole) return { ok: false, error: `${holeId} is not a hole`, events: [] };
      if (!FACES.includes(face)) return { ok: false, error: `${face} is not a face`, events: [] };
      const last = points[points.length - 1];
      const events = [];
      if (hole.id === last.holeId) {
        if (face === last.face) return { ok: true, events: [{ type: 'ignored' }] };
        points.push({ ...last, face });
        events.push({ type: 'face', face });
      } else {
        if (face !== last.face) { points.push({ ...last, face }); events.push({ type: 'face', face }); }
        const route = routeL(last, hole, nextFlip);
        for (let i = 1; i < route.length; i++) {
          points.push(i === route.length - 1 ? pointAt(hole, face) : { x: route[i].x, y: route[i].y, face });
        }
        events.push({ type: 'point', holeId });
      }
      nextFlip = false;
      if (autoFinish && hole.id !== startHoleId && autoFinish(hole.id, startHoleId)) {
        const wire = finish();
        events.push({ type: 'finish' });
        return { ok: true, events, wire };
      }
      return { ok: true, events };
    },
    toggleBend() { nextFlip = !nextFlip; },
    undoPoint() {
      if (points.length <= 1) return;
      points.pop();
      while (points.length > 1 && !points[points.length - 1].holeId) points.pop();
    },
    preview(holeId) {
      const hole = index.byId(holeId);
      if (!active || !hole) return [];
      return routeL(points[points.length - 1], hole, nextFlip);
    },
    finish,
    cancel: reset,
  };
}
