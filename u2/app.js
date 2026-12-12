// Flight Brief — offline store (decrypt on device, keep in Cache Storage)
const $ = id => document.getElementById(id);
const DATA = 'fb-data';
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const enc = new TextEncoder(), dec = new TextDecoder();
let KEY = null, META = null, TIDX = null;
const ls = { get: k => { try { return localStorage.getItem(k) } catch (e) { return null } }, set: (k, v) => { try { localStorage.setItem(k, v) } catch (e) {} }, del: k => { try { localStorage.removeItem(k) } catch (e) {} } };

async function deriveKey(pass) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b64(META.salt), iterations: META.iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
}
async function decBuf(buf) {
  const u = new Uint8Array(buf);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(0, 12) }, KEY, u.slice(12)));
}
async function get(path) { const r = await fetch(path, { cache: 'no-store' }); if (!r.ok) throw new Error(path + ' ' + r.status); return r.arrayBuffer(); }
async function getDec(path) { return decBuf(await get(path)); }
async function getJSON(path) { return JSON.parse(dec.decode(await getDec(path))); }
const abs = p => new URL(p, location.href).href;
const MIME = n => n.endsWith('.json') ? 'application/json' : n.endsWith('.png') ? 'image/png' : 'image/jpeg';
async function put(cache, key, bytes) { await cache.put(abs(key), new Response(bytes, { headers: { 'Content-Type': MIME(key) } })); }

async function unlock(pass, remember) {
  KEY = await deriveKey(pass);
  try { const ok = dec.decode(await decBuf(b64(META.check))); if (ok !== 'FB-OK') throw 0; } catch (e) { KEY = null; throw new Error('암호가 틀렸습니다'); }
  if (remember) { const raw = await crypto.subtle.exportKey('raw', KEY); ls.set('fb-key', btoa(String.fromCharCode(...new Uint8Array(raw)))); }
}
async function restoreKey() {
  const k = ls.get('fb-key'); if (!k) return false;
  KEY = await crypto.subtle.importKey('raw', b64(k), 'AES-GCM', true, ['decrypt']);
  try { return dec.decode(await decBuf(b64(META.check))) === 'FB-OK'; } catch (e) { KEY = null; return false; }
}

async function saveFlight(f, prog) {
  const cache = await caches.open(DATA);
  prog('데이터');
  const dbytes = await getDec(`d/${f.id}/data.enc`);
  const data = JSON.parse(dec.decode(dbytes));
  const apIdx = await getJSON(`d/${f.id}/ap.idx.enc`);
  prog('공항 차트');
  if (Object.keys(apIdx).length) {
    const ap = await getDec(`d/${f.id}/ap.bin`);
    for (const [n, [o, l]] of Object.entries(apIdx)) await put(cache, `c/f/${f.id}/ap/${n}`, ap.slice(o, o + l));
  }
  if (!TIDX) TIDX = await getJSON('tiles/idx.enc');
  const need = {};
  for (const t of data.tiles) {
    const k = t[1].replace(/^t\//, '');
    if (await cache.match(abs('c/t/' + k))) continue;
    const e = TIDX[k]; if (!e) continue;
    (need[e[0]] = need[e[0]] || []).push([k, e[1], e[2]]);
  }
  const packs = Object.keys(need); let i = 0;
  for (const p of packs) {
    prog(`항로도 ${++i}/${packs.length}`);
    const b = await getDec(`tiles/${p}`);
    for (const [k, o, l] of need[p]) await put(cache, 'c/t/' + k, b.slice(o, o + l));
  }
  await put(cache, `c/f/${f.id}/v`, enc.encode(f.v || ''));
  await put(cache, `c/f/${f.id}/data.json`, dbytes);  // last: marks the flight as complete
  prog('');
}
async function isSaved(id) { const c = await caches.open(DATA); return !!(await c.match(abs(`c/f/${id}/data.json`))); }
async function savedVer(id) { const c = await caches.open(DATA); const r = await c.match(abs(`c/f/${id}/v`)); return r ? await r.text() : ''; }
async function delFlight(id) {
  const c = await caches.open(DATA);
  for (const r of await c.keys()) if (r.url.includes(`/c/f/${id}/`)) await c.delete(r);
}

async function render() {
  let list = null;
  try { list = await getJSON('flights.enc'); ls.set('fb-list', JSON.stringify(list)); }
  catch (e) { try { list = JSON.parse(ls.get('fb-list') || '[]'); } catch (_) { list = []; } }
  const rows = [];
  for (const f of list) { const saved = await isSaved(f.id); rows.push({ f, saved, old: saved && f.v && f.v !== await savedVer(f.id) }); }
  $('list').innerHTML = rows.map(({ f, saved, old }) => `<div class="fl" data-id="${f.id}">
    <div class="fi"><b>${f.flight}</b> <span>${f.route}</span><div class="sm">${f.date} · ETD ${f.etd} → ETA ${f.eta}</div></div>
    <div class="st ${old ? 'up' : saved ? 'ok' : ''}">${old ? '새 버전 있음 — 다시 받기' : saved ? '오프라인 저장됨' : '저장 안 됨'}</div>
    <div class="bt">${saved ? `<a class="b pri" href="f/${f.id}/">열기</a><button class="b${old ? ' pri' : ''}" data-act="re">다시 받기</button><button class="b" data-act="del">삭제</button>` : `<button class="b pri" data-act="save">오프라인 저장</button>`}</div>
    <div class="pg"></div></div>`).join('') || '<p class="sm">올라온 브리핑이 없습니다.</p>';
  $('list').querySelectorAll('button').forEach(b => b.onclick = async () => {
    const box = b.closest('.fl'), id = box.dataset.id, f = list.find(x => x.id === id), pg = box.querySelector('.pg');
    box.querySelectorAll('button').forEach(x => x.disabled = true);
    try {
      if (b.dataset.act === 'del') await delFlight(id);
      else { if (b.dataset.act === 're') await delFlight(id); await saveFlight(f, t => pg.textContent = t ? '받는 중 · ' + t : ''); }
    } catch (e) { pg.textContent = '실패: ' + e.message; }
    render();
  });
  try { const est = await navigator.storage.estimate(); $('quota').textContent = `저장 사용량 ${(est.usage / 1048576).toFixed(0)}MB`; } catch (e) {}
}

(async () => {
  if ('serviceWorker' in navigator) { try { await navigator.serviceWorker.register('sw.js'); } catch (e) { $('warn').textContent = '이 브라우저는 오프라인 저장을 지원하지 않습니다: ' + e.message; } }
  else $('warn').textContent = '이 브라우저는 오프라인 저장(서비스 워커)을 지원하지 않습니다.';
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
  try { META = JSON.parse(dec.decode(await get('meta.json'))); ls.set('fb-meta', JSON.stringify(META)); }
  catch (e) { META = JSON.parse(ls.get('fb-meta') || 'null'); }
  if (!META) { $('warn').textContent = '처음 한 번은 인터넷 연결이 필요합니다.'; return; }
  $('logout').onclick = () => { ls.del('fb-key'); location.reload(); };
  if (await restoreKey()) { $('lock').hidden = true; $('main').hidden = false; render(); return; }
  $('lock').hidden = false;
  $('go').onclick = async e => {
    e.preventDefault(); $('err').textContent = '';
    try { await unlock($('pw').value, $('rem').checked); $('lock').hidden = true; $('main').hidden = false; render(); }
    catch (x) { $('err').textContent = x.message; }
  };
})();
