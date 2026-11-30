// DOM panels as plain render functions: they take data and return nothing but markup. Event
// handling is delegated in main.js through data-act attributes. Every dynamic string is escaped.
import { COLORS, GAUGES } from './wires.js';
import { WIRE_HEX, netColor } from './wires3d.js';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export function renderLayoutMenu(el, { layouts, active, error = '', armed = null, oldServer = false, history = [] }) {
  if (oldServer) {
    el.innerHTML = `<div class="lerr" data-testid="layout-old-server"><b>This page is newer than its server.</b> The server cannot snapshot layouts, so swapping is switched off to protect what you have built. Stop it and run <span class="mono">make protosnap</span> again, then reload.</div>`;
    return;
  }
  const rows = layouts.map(l => {
    const meta = l.broken ? 'unreadable' : [plural(l.parts, 'part'), plural(l.wires, 'wire'), ...(l.jumpers ? [plural(l.jumpers, 'jumper')] : [])].join(' · ');
    const isActive = l.name === active;
    return `<div class="lrow" role="button" tabindex="0" data-act="layout-switch" data-name="${esc(l.name)}" aria-current="${isActive}" data-testid="layout-row-${esc(l.name)}">
      <span class="lname">${isActive ? '&#9679; ' : ''}${esc(l.name)}</span><span class="lmeta">${esc(meta)}</span>
      <button class="ldel" data-act="layout-delete" data-name="${esc(l.name)}" data-armed="${armed === l.name}" ${isActive ? 'disabled title="Switch away first"' : ''} data-testid="layout-delete-${esc(l.name)}">${armed === l.name ? 'Sure?' : 'Delete'}</button></div>`;
  }).join('');
  el.innerHTML = `${rows || '<div class="lmeta" style="padding:8px">No layouts yet.</div>'}
    <div class="lform"><input id="layout-name-input" data-testid="layout-name-input" placeholder="Name (optional for New blank)" maxlength="60" autocomplete="off" spellcheck="false">
      <button data-act="layout-new" data-testid="layout-new" title="Keep this layout, start an empty one">New blank</button>
      <button data-act="layout-copy" data-testid="layout-copy" title="Keep this one and continue on a copy with this name">Save copy as</button>
      <button data-act="layout-rename" data-testid="layout-rename" title="Rename the layout you are on">Rename</button></div>
    ${error ? `<div class="lerr" data-testid="layout-error">${esc(error)}</div>` : ''}
    <div class="lhint">Everything you change is saved to the layout you are on. <b>Q</b> swaps back to the last one.</div>
    ${history.length ? `<div class="lhist"><div class="lmeta" style="margin:10px 0 4px">Recent saves (a safety net; Restore opens one as its own layout)</div>${history.slice(0, 8).map(h => `<div class="lrow" data-testid="history-row-${esc(h.file)}"><span class="lname">${esc(h.stem)}</span><span class="lmeta">${esc([plural(h.parts ?? 0, 'part'), plural(h.wires ?? 0, 'wire')].join(' · '))} · ${esc(new Date(h.mtime * 1000).toLocaleTimeString())}</span><button class="ldel" data-act="history-restore" data-file="${esc(h.file)}" data-stem="${esc(h.stem)}">Restore</button></div>`).join('')}</div>` : ''}`;
}

const STATUS_WORD = { ok: 'connected', open: 'open', short: 'short', pending: 'waiting on parts' };
export function renderVerify(el, r, { checked = new Set(), project = null, layoutName = null, stale = false, beepOpen = false } = {}) {
  const id = (kind, k) => `${r.fingerprint}|${kind}|${k}`;
  const beepItems = [...r.beep.mustBeep.map(b => ({ id: id('b', b.wire), text: `${b.a.label}  to  ${b.b.label}`, meta: `${b.kind} ${b.wire} · ${b.note}` })),
    ...r.beep.mustNotBeep.map((b, i) => ({ id: id('n', `${b.a.label}|${b.b.label}`), text: `${b.a.label}  to  ${b.b.label}`, meta: b.why, not: true }))];
  const done = beepItems.filter(b => checked.has(b.id)).length;
  const row = b => `<label class="vrow"><input type="checkbox" data-act="beep-toggle" data-id="${esc(b.id)}" ${checked.has(b.id) ? 'checked' : ''}><span class="vtext">${esc(b.text)}</span><span class="lmeta">${esc(b.meta)}</span></label>`;
  el.innerHTML = `
    <div class="vhead">
      <div><div class="vstamp ${r.verdict}" data-testid="verify-verdict">${r.verdict === 'pass' ? 'PASS' : 'FAIL'}</div>
        <div class="lmeta">${esc(project?.name ?? '')}${layoutName ? ` / ${esc(layoutName)}` : ''} · fingerprint <span class="mono" data-testid="verify-fingerprint">${esc(r.fingerprint)}</span></div></div>
      <div class="vactions"><button data-act="verify-run" data-testid="verify-run">Run again</button><button data-act="verify-copy" data-testid="verify-copy">Copy as Markdown</button><button data-act="verify-download" data-testid="verify-download">Download .md</button><button data-act="verify-close" data-testid="verify-close" aria-label="Close">Close</button></div>
    </div>
    ${stale ? '<div class="vstale">The layout changed after this report. Run it again.</div>' : ''}
    <div class="vsum">${r.summary.nets} nets · ${r.summary.netsOk} verified · ${r.summary.shorts} short · ${r.summary.opens} open · ${r.summary.unplaced} unplaced · ${r.summary.wires} wires, ${r.summary.jumpers} jumpers</div>
    ${r.blockers.length ? `<h4>Blockers <span class="lmeta">${r.blockers.length}</span></h4><div data-testid="verify-blockers">${r.blockers.slice(0, 12).map(b => `<div class="vblock" data-code="${esc(b.code)}">${esc(b.message)}</div>`).join('')}${r.blockers.length > 12 ? `<details class="vmore" data-testid="verify-more"><summary>${r.blockers.length - 12} more</summary>${r.blockers.slice(12).map(b => `<div class="vblock" data-code="${esc(b.code)}">${esc(b.message)}</div>`).join('')}</details>` : ''}</div>` : '<div class="vok">Nothing blocks soldering.</div>'}
    <h4>Nets</h4>
    <table class="vtab" data-testid="verify-nets"><tbody>${r.nets.map(n => `<tr data-net="${esc(n.name)}"><td class="mono">${esc(n.name)}</td><td><span class="vpill ${n.status}">${esc(STATUS_WORD[n.status] ?? n.status)}${n.shortWith.length ? ` with ${esc(n.shortWith.join(', '))}` : ''}</span></td><td class="lmeta">${esc(n.pins.join(', ') || 'no pins placed')}</td></tr>`).join('') || '<tr><td class="lmeta">The netlist has no nets.</td></tr>'}</tbody></table>
    <details class="vacc" data-testid="verify-beep-acc" ${beepOpen ? 'open' : ''}>
      <summary data-testid="verify-beep-summary"><span class="vh">Beep list</span> <span class="lmeta" data-testid="verify-beep-count">${done} of ${beepItems.length} done</span></summary>
      <div class="lmeta">Meter on continuity, power and cards off. Tick each as you test it; ticks are kept for this exact layout.</div>
      <div class="vsub">Each of these should beep</div><div data-testid="verify-beep">${beepItems.filter(b => !b.not).map(row).join('') || '<div class="lmeta">No wires yet.</div>'}</div>
      <div class="vsub">None of these should beep</div><div data-testid="verify-nobeep">${beepItems.filter(b => b.not).map(row).join('') || '<div class="lmeta">Nothing to separate yet.</div>'}</div>
    </details>
    <h4>Solder order</h4>
    <ol class="vorder" data-testid="verify-order">${r.order.map(o => `<li><span class="lmeta">${o.kind === 'jumper' ? 'Jumper' : 'Wire'}</span> <span class="mono">${esc(o.id)}</span> <span class="lmeta">${esc(o.reason)}</span></li>`).join('') || '<li class="lmeta">No wires yet.</li>'}</ol>
    <h4>Cut list</h4>
    <table class="vtab" data-testid="verify-cut"><tbody>${r.cut.map(c => `<tr><td class="mono">${esc(c.id)}</td><td>${esc(c.gauge ? `${c.gauge} AWG` : 'bare')}</td><td>${esc(c.color)}</td><td>${c.lengthMm ? `${c.lengthMm} mm` : '-'}</td><td class="lmeta">${esc(c.from)} &rarr; ${esc(c.to)}</td></tr>`).join('') || '<tr><td class="lmeta">No wires yet.</td></tr>'}</tbody></table>
    ${r.advisories.length ? `<h4>Advisories</h4><div data-testid="verify-advisories">${r.advisories.map(a => `<div class="vadv" data-code="${esc(a.code)}">${esc(a.message)}</div>`).join('')}</div>` : ''}`;
}

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fn = name => (name ? name.replace(/~\{([^}]*)\}/g, '~$1') : '');
const hex = c => `#${WIRE_HEX[c].toString(16).padStart(6, '0')}`;

const THUMBS = { dip40: 'part-dip40.png', dip14: 'part-dip14.png', osc: 'part-osc.png', hdr: 'part-hdr.png', cap: 'part-cap.png', dipsw: 'part-dipsw.png', res: 'part-res.png' };
export function thumbFor(spec) {
  if (!spec) return null;
  if (spec.kind === 'dip') return spec.pads.length >= 28 ? THUMBS.dip40 : THUMBS.dip14;
  if (spec.kind === 'osc') return THUMBS.osc;
  if (spec.kind === 'header') return THUMBS.hdr;
  if (spec.kind === 'dipsw') return THUMBS.dipsw;
  if (spec.kind === 'axial') return THUMBS.res;
  if (['disc', 'radial'].includes(spec.kind)) return THUMBS.cap;
  return null;
}
const pkgLabel = (part, spec) => (spec ? `${spec.kind === 'dip' ? 'DIP' : spec.kind}-${spec.pads.length}` : part.footprint.split(':').pop());

export function renderShelf(el, project, state, selected, openByRef, health = new Map()) {
  const parts = project.guest.parts;
  const placed = parts.filter(p => state.parts[p.ref]).length;
  el.innerHTML = `<div class="row"><span class="h">Shelf</span><span class="muted" data-testid="shelf-count">${placed} of ${parts.length} placed</span></div>` +
    parts.map(p => {
      const spec = project.footprints[p.footprint];
      const th = thumbFor(spec);
      const isPlaced = !!state.parts[p.ref];
      const open = openByRef[p.ref] ?? 0;
      const badge = isPlaced ? `Placed${open ? ` (${open} open)` : ''}` : 'Unplaced';
      return `<div class="part ${isPlaced ? 'placed' : ''} ${selected === p.ref ? 'sel' : ''}" data-act="part" data-ref="${esc(p.ref)}" data-testid="part-${esc(p.ref)}" aria-label="${esc(p.ref)} ${esc(p.value)}" tabindex="0">
        <div class="thumb">${th ? `<img src="/assets/${th}" alt="">` : '<span class="muted">?</span>'}</div>
        <div class="t"><div><span class="ref">${esc(p.ref)}</span> <b>${esc(p.value)}</b></div><span class="muted">${esc(pkgLabel(p, spec))}</span>
        <span class="badge ${isPlaced ? 'placed' : ''}" data-testid="badge-${esc(p.ref)}">${esc(badge)}</span>${health.get(p.ref) ? (() => { const is = health.get(p.ref), sev = is.some(i => i.severity === 'error') ? 'error' : 'warning'; return `<span class="fpwarn ${sev}" data-severity="${sev}" data-testid="fp-warn-${esc(p.ref)}" title="${esc(is.map(i => i.message).join('\n'))}">${sev === 'error' ? 'Wrong footprint?' : 'Footprint: tight'}</span>`; })() : ''}</div></div>`;
    }).join('');
}

export function renderNewDesign(el, { error = '' } = {}) {
  el.innerHTML = `<div class="lform" style="margin-top:0;padding-top:0;border-top:0"><input id="design-name-input" data-testid="design-name-input" placeholder="Name, e.g. regs" maxlength="40" autocomplete="off" spellcheck="false">
      <button data-act="design-new" data-testid="design-new">Create</button></div>
    ${error ? `<div class="lerr" data-testid="design-error">${esc(error)}</div>` : ''}
    <div class="lhint" data-testid="design-help">This makes a new KiCad project with the card's pads already in it as PROTO1 and opens it here. Open the project in KiCad, add your parts, and give each one a through-hole <b>Footprint</b> (DIP-14_W7.62mm, PinHeader 2.54 mm, ...), then press &#8635; to read it again. A wrong footprint is flagged on the shelf.</div>`;
}

export const spoolSvg = c => `<svg aria-hidden="true" width="26" height="32" viewBox="0 0 26 32"><path d="M19 22c3 0 4.5 2 5 6" fill="none" stroke="${hex(c)}" stroke-width="1.8" stroke-linecap="round"/><rect x="5" y="7" width="16" height="18" rx="2" fill="${hex(c)}" stroke="rgba(255,255,255,0.22)" stroke-width="0.8"/><g stroke="rgba(0,0,0,0.28)" stroke-width="0.8"><path d="M5 10.6h16M5 14.2h16M5 17.8h16M5 21.4h16"/></g><rect x="2" y="4" width="22" height="3.4" rx="1.4" fill="#8d959d"/><rect x="2" y="24.6" width="22" height="3.4" rx="1.4" fill="#8d959d"/></svg>`;
const jumpSvg = '<svg aria-hidden="true" width="26" height="32" viewBox="0 0 26 32" fill="none"><path d="M5 25V14a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v11" stroke="#d6d9dd" stroke-width="2.2" stroke-linecap="round"/><circle cx="5" cy="26" r="2.2" fill="#e8ba46"/><circle cx="21" cy="26" r="2.2" fill="#e8ba46"/></svg>';

export function renderTools(el, v) {
  const { tool, shove, color, gauge, items, doneIds, sort, selectedItem, checks, checksOpen, wires, jumpers, wireLen } = v;
  const total = items.length, done = items.filter(i => doneIds.has(i.id)).length;
  const sorted = [...items].sort(sort === 'distance' ? (a, b) => a.lengthMm - b.lengthMm || (a.id < b.id ? -1 : 1) : (a, b) => (a.net < b.net ? -1 : a.net > b.net ? 1 : a.lengthMm - b.lengthMm));
  const errs = checks.errors.filter(e => e.severity === 'error').length, warns = checks.errors.length - errs;
  const label = (e, kind) => (e.kind === 'rail' ? `${e.net} rail` : `${e.ref}.${e.pin}`) + (kind ? '' : '');
  const fnOf = e => (e.kind === 'pin' ? fn(v.pinName(e.ref, e.pin)) : e.kind === 'pad' ? v.padNet(e.pin) : '');
  const cut = wires.map(w => ({ w, len: wireLen(w) })).filter(x => x.len !== null);
  const totalLen = cut.reduce((s, x) => s + x.len, 0);
  el.innerHTML = `
  <div class="sec">
    <div class="row"><span class="h">Wire</span><span data-testid="tool-label" style="color:var(--soft)">${tool === 'jumper' ? 'Jumper' : tool === 'wire' ? `${esc(color)}, ${gauge} AWG` : `Select (pen: ${esc(color)}, ${gauge} AWG)`}</span></div>
    <div class="spools">${COLORS.map(c => `<button class="spool" data-act="spool" data-color="${c}" aria-label="${c} wire" aria-pressed="${color === c}" data-active="${tool === 'wire' && color === c}" data-testid="spool-${c}">${spoolSvg(c)}</button>`).join('')}
      <span class="vsep"></span>
      <button class="jump" data-act="jumper" aria-label="Jumper, bare tinned bar" aria-pressed="${tool === 'jumper'}" data-testid="tool-jumper">${jumpSvg}</button>
</div>
    <div class="gauges" role="group" aria-label="Wire gauge">${Object.keys(GAUGES).map(Number).sort((a, b) => b - a).map(g => `<button class="gauge" data-act="gauge" data-gauge="${g}" aria-pressed="${gauge === g}" data-testid="gauge-${g}"><i style="height:${g === 30 ? 2 : 4}px;background:${hex(color)}"></i><span class="mono" style="font-size:11px">${g} AWG</span></button>`).join('')}</div>
    <div class="toolbtns" role="group" aria-label="Tools">
      <button class="tbtn" data-act="select-tool" aria-label="Select tool: stop wiring" title="Select  V or Esc: stop wiring" aria-pressed="${tool === 'select'}" data-testid="tool-select"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14"><path d="M2 1.5l9 4.6-3.9 1.1L5.9 11z" fill="currentColor"/></svg><span>Select</span><span class="key">V</span></button>
      <button class="tbtn" data-act="shove" aria-label="Shove mode: a wire you lay over another pushes it aside" title="Shove mode  S: a wire you lay over another pushes it one hole aside" aria-pressed="${!!shove}" data-testid="tool-shove"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14"><path d="M1 4h8M7 1.5L9.5 4 7 6.5M13 10H5M7 7.5L4.5 10 7 12.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Shove</span><span class="key">S</span></button>
    </div>
  </div>
  <div class="obj">
    <div style="padding:14px 16px 10px;display:flex;flex-direction:column;gap:8px">
      <div class="row"><span class="h">Objectives</span><span class="mono" style="font-size:12px" data-testid="progress">${done} / ${total}</span></div>
      <div class="bar4 ${total && done === total ? 'done' : ''}" role="progressbar" aria-label="Connections made" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}"><div style="width:${total ? Math.round(done / total * 100) : 0}%"></div></div>
      ${total ? `<div role="group" aria-label="Sort objectives" style="display:flex;gap:4px;font-size:11px"><button data-act="sort" data-sort="net" aria-pressed="${sort !== 'distance'}" style="height:22px;padding:0 8px;border-radius:6px;${sort !== 'distance' ? 'background:var(--line)' : 'color:var(--muted)'}">By net</button><button data-act="sort" data-sort="distance" aria-pressed="${sort === 'distance'}" style="height:22px;padding:0 8px;border-radius:6px;${sort === 'distance' ? 'background:var(--line)' : 'color:var(--muted)'}">By distance</button></div>` : ''}
    </div>
    ${total ? `<div class="list" data-testid="objectives">${sorted.map(i => `<button class="item ${doneIds.has(i.id) ? 'done' : ''}" data-act="item" data-id="${esc(i.id)}" aria-pressed="${selectedItem === i.id}" data-testid="item-${esc(i.id)}">
        <span class="cb" aria-hidden="true"></span><span class="b"><span><span class="dot" style="background:${netColor(i.net).getStyle()}"></span><span class="mono" style="font-weight:500">${esc(fn(i.net))}</span></span>
        <span class="mono muted" style="font-size:11px;white-space:nowrap">${esc(label(i.a))} <span style="color:var(--soft)">${esc(fnOf(i.a))}</span> to ${esc(label(i.b))} <span style="color:var(--soft)">${esc(fnOf(i.b))}</span></span></span>
        <span class="mono muted" style="font-size:11px">${i.lengthMm} mm</span></button>`).join('')}</div>`
      : `<div class="empty" data-testid="objectives-empty"><span style="color:var(--soft)">Place parts to see connections</span><span style="font-size:11px">Drag a part from the shelf onto the card.</span></div>`}
  </div>
  <div class="checks">
    <button data-act="checks-toggle" aria-expanded="${checksOpen}" data-testid="checks-toggle"><span class="h">Checks</span>
      <span class="pill ${errs ? 'bad' : warns ? 'warn' : 'ok'}" data-testid="checks-summary">${errs ? `${errs} problem${errs > 1 ? 's' : ''}` : warns ? `${warns} warning${warns > 1 ? 's' : ''}` : 'No problems'}</span></button>
    ${checksOpen ? `<div style="padding:0 8px 10px;display:flex;flex-direction:column;gap:1px" data-testid="checks">${checks.errors.length ? checks.errors.map((e, k) => `<button class="chk ${e.severity === 'error' ? 'bad' : 'warn'}" data-act="check" data-k="${k}" data-testid="check-${esc(e.code)}"><span aria-hidden="true">${e.severity === 'error' ? '&#9650;' : '&#9679;'}</span><span>${esc(e.message)}</span></button>`).join('') : '<div class="muted" style="padding:6px 8px">No problems.</div>'}</div>` : ''}
  </div>
  <div class="cut" data-testid="cut-list"><div class="row"><span class="h">Cut list</span><span class="mono muted">${cut.length} wire${cut.length === 1 ? '' : 's'}${jumpers.length ? `, ${jumpers.length} jumper${jumpers.length === 1 ? '' : 's'}` : ''}</span></div>
    ${cut.map(x => `<div class="r"><span class="sw" style="background:${hex(x.w.color)}"></span><span class="mono">${esc(x.w.id)}</span><span class="muted">${x.w.gauge} AWG</span><span class="grow"></span><span class="mono">${x.len.toFixed(1)} mm</span></div>`).join('')}
    ${cut.length ? `<div class="r muted"><span class="grow"></span><span class="mono">total ${totalLen.toFixed(0)} mm</span></div>` : ''}</div>`;
}
