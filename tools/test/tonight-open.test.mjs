// /tonight/ opens its map without waiting for the slowest city, and never swaps
// a map that is already open.   node --test tools/test/tonight-open.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../../tonight/index.html', import.meta.url), 'utf8');
const boot = html.slice(html.indexOf('const OPEN_AFTER'), html.indexOf("addEventListener('hashchange'"));

function page({ hash = '' } = {}) {
  const CITIES = ['sf', 'detroit', 'cleveland'].map(id => ({ id, slug: id, region: id }));
  const answer = {}, opened = [], said = {};
  let timer;
  const run = new Function('CITIES', 'fetch', 'setTimeout', 'location', 'document', 'opened', `
    const API='', data={}; let current=null;
    const dec=x=>x, fillRow=()=>{};
    function select(id){ current=id; opened.push(id); }
    ${boot}
    return { choose: select };`);
  const api = run(CITIES, url => new Promise(ok => { answer[url.split('=')[1]] = d => ok({ ok: !!d, json: async () => d }); }),
    fn => { timer = fn; }, { hash },
    { getElementById: id => (said[id] ??= { classList: { add() {} }, setAttribute() {} }) }, opened);
  const settle = () => new Promise(r => setImmediate(r));
  return { opened, said, choose: api.choose, wait: async () => { timer(); await settle(); },
    reply: async (id, min) => { answer[id](min == null ? null : { supported: true, freshestMinutesAgo: min }); await settle(); } };
}

test('a slow city does not hold the map back; the freshest that answered opens', async () => {
  const p = page();
  await p.reply('cleveland', 700); await p.reply('sf', 30);
  assert.deepEqual(p.opened, [], 'waits a moment for the others');
  await p.wait();
  assert.deepEqual(p.opened, ['sf']);
  await p.reply('detroit', 1);
  assert.deepEqual(p.opened, ['sf'], 'a late city does not swap the map');
});
test('a city the reader chose stays', async () => {
  const p = page();
  await p.reply('cleveland', 700); p.choose('cleveland');
  await p.wait(); await p.reply('sf', 30); await p.reply('detroit', 1);
  assert.deepEqual(p.opened, ['cleveland']);
});
test('a city in the address is waited for, and given up on if it fails', async () => {
  const p = page({ hash: '#detroit' });
  await p.reply('sf', 30); await p.wait(); await p.reply('cleveland', 700);
  assert.deepEqual(p.opened, []);
  await p.reply('detroit', 5);
  assert.deepEqual(p.opened, ['detroit']);
  const q = page({ hash: '#detroit' });
  await q.reply('sf', 30); await q.wait(); await q.reply('detroit', null);
  assert.deepEqual(q.opened, ['sf']);
});
test('nobody has answered yet: the first that does opens; if all fail, it says so', async () => {
  const p = page();
  await p.wait(); await p.reply('cleveland', 700);
  assert.deepEqual(p.opened, ['cleveland']);
  const q = page();
  await q.wait(); for (const c of ['sf', 'detroit', 'cleveland']) await q.reply(c, null);
  assert.deepEqual(q.opened, []);
  assert.match(q.said['m-count'].textContent, /Couldn't load/);
});
