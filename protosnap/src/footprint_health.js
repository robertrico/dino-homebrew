// Is this the right footprint for a perfboard? Pure checks over what the netlist says (the symbol's pins and the
// footprint it names) and what the exporter read from the .kicad_mod (its through-hole pads).
const EPS = 1e-6;

// the distance of every pad from the nearest point of the grid that the first pad sits on
function gridDeviation(pads, pitch) {
  const good = pads.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (good.length < 2) return 0;
  const x0 = good[0].x, y0 = good[0].y;
  let worst = 0;
  for (const p of good) {
    const dx = (p.x - x0) / pitch, dy = (p.y - y0) / pitch;
    const ex = Math.abs(dx - Math.round(dx)) * pitch, ey = Math.abs(dy - Math.round(dy)) * pitch;
    worst = Math.max(worst, Math.hypot(ex, ey));
  }
  return worst;
}

const num = n => Number.parseFloat(n);
const short = list => (list.length <= 3 ? list.join(', ') : `${list.slice(0, 3).join(', ')} and ${list.length - 3} more`);

export function footprintIssues(part, spec, pitch = 2.54) {
  const out = [];
  if (!part) return out;
  const ref = part.ref ?? '?', fp = part.footprint ?? '(none)';
  if (!spec) {
    out.push({ code: 'no-footprint', severity: 'error', message: `${ref}: footprint "${fp}" could not be read, so it cannot be placed` });
    return out;
  }
  const pads = Array.isArray(spec.pads) ? spec.pads : [];
  if (!pads.length || spec.warning) {
    out.push({ code: 'no-pads', severity: 'error', message: `${ref}: footprint "${fp}" has no through-hole pads, so it cannot go on perfboard${spec.warning ? ` (${spec.warning})` : ''}` });
    return out;
  }
  const have = new Set(pads.map(p => String(p.num)));
  const missing = (part.pins ?? []).map(p => String(p.num)).filter(n => !have.has(n)).sort((a, b) => num(a) - num(b) || a.localeCompare(b));
  if (missing.length) {
    out.push({ code: 'missing-pad', severity: 'error',
      message: `${ref}: pin${missing.length > 1 ? 's' : ''} ${short(missing)} ${missing.length > 1 ? 'have' : 'has'} no pad in footprint "${fp}", which has ${pads.length} pads. Is this the right footprint?` });
  }
  const dev = gridDeviation(pads, pitch);
  if (dev > 0.3) out.push({ code: 'off-grid', severity: 'error', message: `${ref}: footprint "${fp}" has pads up to ${dev.toFixed(2)} mm off the ${pitch} mm grid, so its pins cannot all land in perfboard holes` });
  else if (dev > 0.1) out.push({ code: 'near-grid', severity: 'warning', message: `${ref}: footprint "${fp}" has pads ${dev.toFixed(2)} mm off the ${pitch} mm grid; it will seat but be tight` });
  return out;
}

// ref -> issues, healthy parts left out
export function partHealth(project) {
  const pitch = project?.board?.pitch ?? 2.54;
  const out = new Map();
  for (const part of project?.guest?.parts ?? []) {
    const issues = footprintIssues(part, project.footprints?.[part.footprint], pitch);
    if (issues.length) out.set(part.ref, issues);
  }
  return out;
}
