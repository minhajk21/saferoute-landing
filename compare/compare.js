// /compare/ — two or three areas of ONE city, in the order picked. It says no
// winner, sorts nothing and marks no difference: the numbers are the figures on
// each area's own page (compare/data/<city>.json, written by render-pages.mjs).
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const city = $('city'), picks = [...document.querySelectorAll('select.area')], out = $('out'), status = $('status');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const BAND = { low: 'Low risk', moderate: 'Moderate', elevated: 'Elevated', high: 'High risk' };
  let data = null, asked = 0;

  const chosen = () => picks.map(p => p.value).filter(Boolean);
  const blank = () => { for (const p of picks) { p.innerHTML = '<option value="">Pick an area</option>'; p.disabled = true; } };

  function draw() {
    // One area is picked once: the others can't offer it.
    for (const p of picks) for (const o of p.options) o.disabled = Boolean(o.value) && o.value !== p.value && chosen().includes(o.value);
    const hash = city.value ? `#${[city.value, chosen().join(',')].filter(Boolean).join('/')}` : '';
    if (location.hash !== hash) history.replaceState(null, '', location.pathname + hash);
    const list = data ? chosen().map(s => data.areas.find(a => a[0] === s)) : [];
    if (list.length < 2) { out.innerHTML = ''; return; }
    const row = (name, cell) => `<tr><th scope="rowgroup" colspan="${list.length}">${name}</th></tr><tr>${list.map(a => `<td>${cell(a)}</td>`).join('')}</tr>`;
    const samePeriod = list.every(a => a[6] === list[0][6]);
    out.innerHTML = `<table class="side"><thead><tr>${list.map(a => `<th scope="col"><a href="/safety/${esc(city.value)}/${esc(a[0])}/">${esc(a[1])}</a>${a[7] ? '*' : ''}</th>`).join('')}</tr></thead><tbody>${
      row('Safety index, higher is safer', a => `<span class="v">${Number(a[2])}<small>/100</small></span><br><span class="band ${esc(a[3])}">${BAND[a[3]] || ''}</span>`)
      + row(`${data.calls ? '911 calls' : 'Reports'} within 1 km`, a => `<span class="v">${Number(a[4]).toLocaleString('en-US')}</span>${samePeriod ? '' : `<br>${esc(a[6])}`}`)
      + row(data.calls ? 'Most calls' : 'Most reported', a => esc(a[5] || '—'))}</tbody></table>
<p class="notice">${samePeriod ? `${esc(list[0][6])}. ` : ''}${data.calls ? 'A call is not a confirmed crime. ' : ''}In the order you picked. Counted by area, not per resident, so busy places read lower. Small differences mean little.${list.some(a => !a[4]) ? ' No reports doesn’t mean safe.' : ''}${list.some(a => a[7]) ? ' *Under half the residents live inside this circle.' : ''}${data.note ? ` ${data.note}` : ''}</p>`;
  }

  async function open(slug, areas = []) {
    const turn = ++asked;
    data = null; blank(); city.value = slug;
    if (city.value !== slug) city.value = '';
    draw(); status.textContent = '';
    if (!city.value) return;
    try {
      const r = await fetch(`/compare/data/${city.value}.json`);
      if (!r.ok) throw new Error(r.status);
      const got = await r.json();
      if (turn !== asked) return;
      data = got;
    } catch {
      if (turn === asked) { status.textContent = 'Couldn’t load this city. Check your connection and pick it again.'; city.value = ''; }
      return;
    }
    const options = '<option value="">Pick an area</option>' + data.areas.map(a => `<option value="${esc(a[0])}">${esc(a[1])}</option>`).join('');
    picks.forEach(p => { p.innerHTML = options; p.disabled = false; });
    [...new Set(areas)].filter(s => data.areas.some(a => a[0] === s)).slice(0, picks.length).forEach((s, i) => { picks[i].value = s; });
    draw();
  }

  city.addEventListener('change', () => open(city.value));
  for (const p of picks) p.addEventListener('change', draw);
  const fromLink = () => {
    const m = /^#([a-z-]+)(?:\/([a-z0-9,-]*))?$/.exec(location.hash);
    if (m) open(m[1], (m[2] || '').split(','));
  };
  addEventListener('hashchange', fromLink);
  $('pick').addEventListener('submit', e => e.preventDefault());
  fromLink();
})();
