// Keyboard access, focus handling and per-page titles. Purely presentational: it only reads the DOM that app.js renders
// and forwards keyboard activations as clicks, so the app's own handlers do all the work.
{
'use strict';
const $ = s => document.querySelector(s);
// elements the app makes clickable with plain click handlers; give them focus and button semantics
const CLICKABLE = ['.dd', '.boss', '#segRow span', '.pills span', '[data-set]', '[data-set2]:not(a[href])', '.frow .lnk', '.pftab .tgl', '.pftab .thide', '.getrec', '.bot b', '[data-showall]', '#ev-f [data-t]', '.hidbar .chip', 'tr[data-cine]', '.cdots i', 'a:not([href])'].join(',');
const SORTABLE = 'th[data-k], th.sortable';
let scanQueued = false;
function scan() {
  scanQueued = false;
  document.querySelectorAll(CLICKABLE).forEach(el => {
    if (el.dataset.kb || el.closest('#menu,#sugg')) return;
    el.dataset.kb = '1'; if (!el.hasAttribute('tabindex')) el.tabIndex = 0; if (!el.hasAttribute('role') && el.tagName !== 'TR') el.setAttribute('role', 'button');
  });
  document.querySelectorAll(SORTABLE).forEach(el => { if (el.dataset.kb) return; el.dataset.kb = '1'; if (!el.hasAttribute('tabindex')) el.tabIndex = 0; });
  document.querySelectorAll('.itab,.ttab,[data-cam],.pills span').forEach(el => { const on = el.classList.contains('on') ? 'true' : 'false'; if (el.getAttribute('aria-pressed') !== on) el.setAttribute('aria-pressed', on); });
}
const queueScan = () => { if (!scanQueued) { scanQueued = true; requestAnimationFrame(scan); } };
new MutationObserver(queueScan).observe(document.body, { childList: true, subtree: true });

// keyboard activation for the elements above; also keeps Space on a focused control from triggering the replay's play hotkey
let lastKey = 0;
addEventListener('keydown', e => {
  lastKey = performance.now();
  const t = e.target;
  if ((e.key === 'Enter' || e.key === ' ') && t.dataset && t.dataset.kb && !t.closest('input,select,textarea')) { e.preventDefault(); e.stopPropagation(); t.click(); return; }
  if (e.key === ' ' && t !== document.body && t.matches && t.matches('button,a[href],[role=button]')) e.stopPropagation();
}, true);

// dropdown menus (#menu) and search suggestions (#sugg): arrow keys, Enter, Esc
const menu = $('#menu'), sugg = $('#sugg'), gtip = $('#gtip');
let opener = null, suggFrom = null;
addEventListener('pointerdown', () => { lastKey = 0; }, true);
const shown = el => el && el.style.display === 'block';
const items = box => [...box.querySelectorAll(box === menu ? '[data-k]' : '[data-m],[data-p]')];
function prep(box) { items(box).forEach(it => { it.tabIndex = -1; if (box === menu) it.setAttribute('role', 'menuitem'); else it.setAttribute('role', 'option'); }); }
function focusItem(box, k) { const list = items(box); if (!list.length) return; const it = list[(k + list.length) % list.length]; it.focus({ preventScroll: true }); if (box === sugg) it.scrollIntoView({ block: 'nearest' }); }
new MutationObserver(() => {
  if (!shown(menu)) return;
  prep(menu);
  if (performance.now() - lastKey < 600) { opener = document.activeElement; const list = items(menu), on = list.findIndex(x => x.classList.contains('on')); focusItem(menu, on < 0 ? 0 : on); }
}).observe(menu, { attributes: true, attributeFilter: ['style'], childList: true });
new MutationObserver(() => { if (shown(sugg)) { sugg.setAttribute('role', 'listbox'); prep(sugg); } }).observe(sugg, { attributes: true, attributeFilter: ['style'], childList: true });
function closeBox(box, back) { box.style.display = 'none'; if (back && back.focus) back.focus(); }
addEventListener('keydown', e => {
  const a = document.activeElement;
  for (const box of [menu, sugg]) {
    if (!shown(box) || !box.contains(a)) continue;
    const list = items(box), k = list.indexOf(a);
    const back = box === menu ? opener : (suggFrom || $('#q'));
    if (e.key === 'ArrowDown') { e.preventDefault(); focusItem(box, k + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); focusItem(box, k - 1); }
    else if (e.key === 'Home') { e.preventDefault(); focusItem(box, 0); }
    else if (e.key === 'End') { e.preventDefault(); focusItem(box, list.length - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); a.click(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeBox(box, back); }
    else if (e.key === 'Tab') closeBox(box, null);
    return;
  }
// from a search box, arrow down into its suggestions
  if (e.key === 'ArrowDown' && a && (a.id === 'q' || a.id === 'hq') && shown(sugg)) { e.preventDefault(); suggFrom = a; focusItem(sugg, 0); return; }
  if (e.key === 'Escape') { if (shown(menu)) { closeBox(menu, opener && document.contains(opener) ? opener : null); } if (shown(sugg)) sugg.style.display = 'none'; gtip.style.display = 'none'; }
});

// hover cards also open when their element gets keyboard focus
addEventListener('focusin', e => {
  const t = e.target.closest && e.target.closest('[data-tip]'); if (!t || !t.dataset.tip) return;
  gtip.innerHTML = t.dataset.tip; gtip.style.display = 'block';
  const r = t.getBoundingClientRect(), w = gtip.offsetWidth, h = gtip.offsetHeight;
  let x = Math.min(innerWidth - w - 6, Math.max(6, r.left)), y = r.bottom + 6; if (y + h > innerHeight - 6) y = r.top - h - 6;
  gtip.style.left = x + 'px'; gtip.style.top = y + 'px';
});
addEventListener('focusout', e => { if (e.target.closest && e.target.closest('[data-tip]')) gtip.style.display = 'none'; });

// skip link: focus the content without changing the route
const skip = $('.skip'); if (skip) skip.addEventListener('click', e => { e.preventDefault(); const c = $('#content'); c.focus({ preventScroll: true }); c.scrollIntoView(); });

// current section in the nav bars
function markNav() {
  const seg = (location.hash.slice(1).split('/')[0] || 'home');
  document.querySelectorAll('.nav a[href^="#"], .hlinks a[href^="#"]').forEach(a => { if (a.getAttribute('href').slice(1) === seg) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
}

// per-page <title>
const BASE = document.title;
const txt = el => el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
function setTitle() {
  markNav();
  const rep = $('#rep'), seg = location.hash.slice(1).split('/')[0];
  let t = '';
  if (rep && rep.style.display !== 'none') {
    const pl = txt($('#pName')), map = txt($('#mapName')).replace(/\s*\((Linear|Staged)\)$/, ''), mode = txt($('#modeTabs .itab.on')), view = txt($('#viewTabs .itab.on')), type = txt($('#typeTabs .ttab.on'));
    const tab = mode && mode !== 'Analyze' ? mode : [view, view !== 'Log format' ? type : ''].filter(Boolean).join(' · ');
    if (pl && pl !== '—') t = `${pl} · ${map}${tab ? ' · ' + tab : ''}`;
  } else if (seg && seg !== 'home') {
    const h = $('#content h1'); let ht = h ? txt(h).replace(/[✖×]/g, '').replace(/\s+you$/i, '').replace(/^About KSFlogs$/, 'About').trim() : '';
    if (seg === 'players' && ht) ht += ' rankings';
    if (seg === 'map' && ht && location.hash.split('/').length > 2 && !/ on /.test(ht)) { const nm = txt($('#content .phead .big, #content .pn, #content .plink')); if (nm) ht = `${nm} · ${ht}`; }
    t = ht || ({ maps: 'Maps', players: 'Rankings', library: 'Logs', uploads: 'Upload logs', about: 'About', privacy: 'Privacy' })[seg] || '';
  }
  document.title = t ? `${t} · KSFlogs` : BASE;
}
let titleQueued = false;
const queueTitle = () => { if (!titleQueued) { titleQueued = true; setTimeout(() => { titleQueued = false; setTitle(); }, 30); } };
new MutationObserver(queueTitle).observe($('#content'), { childList: true });
addEventListener('hashchange', queueTitle);
queueTitle(); queueScan();
}
