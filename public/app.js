{
const UITRUKTIJD = 120;        // seconden tussen alarm en vertrek uit de kazerne (schatting)
const ACTIEF_MIN = 60;         // zo lang geldt een melding als 'actief'
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = id => document.getElementById(id);

const kaart = L.map('kaart', { zoomControl: true }).setView([51.9125, 4.342], 14);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, attribution: '&copy; OpenStreetMap-bijdragers',
}).addTo(kaart);

const wagenIcon = L.divIcon({ className: 'wagen', iconSize: [40, 24], iconAnchor: [20, 12], html:
  '<svg viewBox="0 0 40 24" width="40" height="24"><rect x="1" y="5" width="26" height="13" rx="2" fill="#e6261f" stroke="#fff" stroke-width="1.5"/><path d="M27 8h6l5 5v5H27z" fill="#e6261f" stroke="#fff" stroke-width="1.5"/><rect x="29" y="9.5" width="4" height="3.5" fill="#cfe8ff"/><rect x="4" y="2" width="18" height="2.5" fill="#ddd"/><circle cx="9" cy="19" r="3" fill="#222" stroke="#fff"/><circle cx="32" cy="19" r="3" fill="#222" stroke="#fff"/><rect x="12" y="2" width="4" height="3" fill="#3aa0ff"/></svg>' });

let meldingen = [], lagen = new Map(), geselecteerd = null, klokVerschil = 0, kazerneMarker;

const isActief = m => Date.now() - m.tijd < ACTIEF_MIN * 60e3;
const tijdTekst = t => {
  const d = new Date(t), nu = new Date();
  const zelfdeDag = d.toDateString() === nu.toDateString();
  return (zelfdeDag ? '' : d.toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' }) + ' ') +
    d.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
};

// Positie langs de route op basis van verstreken tijd
function schatPositie(m) {
  const r = m.route; if (!r || r.punten.length < 2) return null;
  const sec = (Date.now() - m.tijd) / 1000 - UITRUKTIJD;
  if (sec < 0) return { pos: r.punten[0], fase: 'Uitruk vanaf kazerne' };
  const f = Math.min(1, sec / Math.max(60, r.duurSec * 0.8)); // met spoed iets sneller dan normaal verkeer
  if (f >= 1) return { pos: r.punten[r.punten.length - 1], fase: 'Ter plaatse (geschat)' };
  // lengte-gewogen interpolatie
  const seg = []; let tot = 0;
  for (let i = 1; i < r.punten.length; i++) { const d = kaart.distance(r.punten[i - 1], r.punten[i]); seg.push(d); tot += d; }
  let doel = f * tot;
  for (let i = 0; i < seg.length; i++) {
    if (doel <= seg[i]) { const a = r.punten[i], b = r.punten[i + 1], t = seg[i] ? doel / seg[i] : 0;
      return { pos: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], fase: `Onderweg · nog ±${Math.ceil((1 - f) * r.duurSec * 0.8 / 60)} min` }; }
    doel -= seg[i];
  }
  return { pos: r.punten.at(-1), fase: 'Ter plaatse (geschat)' };
}

function tekenMelding(m) {
  const oud = lagen.get(m.id); if (oud) oud.groep.remove();
  if (!m.locatie) return;
  const actief = isActief(m), groep = L.layerGroup().addTo(kaart);
  const pin = L.marker([m.locatie.lat, m.locatie.lon], {
    icon: L.divIcon({ className: '', iconSize: actief ? [22, 22] : [14, 14], html: `<div class="pin ${actief ? 'actief' : 'oud'}"></div>` }),
    zIndexOffset: actief ? 1000 : 0,
  }).bindPopup(`<b>${esc(m.soort)}</b>${m.prio ? ' · Prio ' + esc(m.prio) : ''}<br>${esc(tijdTekst(m.tijd))}<br>${esc(m.locatie.adres || '')}<br><small>${esc(m.tekst)}</small>`)
    .on('click', () => selecteer(m.id, false)).addTo(groep);
  let lijn = null, wagen = null;
  if (actief && m.route) {
    lijn = L.polyline(m.route.punten, { color: '#e6261f', weight: 5, opacity: .75, dashArray: '1 8', lineCap: 'round' }).addTo(groep);
    const p = schatPositie(m);
    if (p) wagen = L.marker(p.pos, { icon: wagenIcon, zIndexOffset: 2000 }).bindTooltip(p.fase).addTo(groep);
  }
  lagen.set(m.id, { groep, pin, lijn, wagen });
}

function renderLijst() {
  const ol = $('lijst');
  if (!meldingen.length) return;
  ol.innerHTML = meldingen.map(m => `
    <li tabindex="0" data-id="${esc(m.id)}" class="${m.id === geselecteerd ? 'sel' : ''}">
      <div class="rij"><span class="soort">${m.prio ? `<span class="prio p${esc(m.prio)}">P${esc(m.prio)}</span>` : ''}${esc(m.soort)}</span><span class="tijd">${esc(tijdTekst(m.tijd))}</span></div>
      <div class="tekst">${esc(m.locatie?.adres || m.tekst)}</div>
      ${isActief(m) ? `<div class="actief">● Actief · ${(m.capcodes || []).length || 1} eenhe${(m.capcodes || []).length > 1 ? 'den' : 'id'} gealarmeerd${m.locatie ? '' : ' · locatie onbekend'}</div>` : ''}
    </li>`).join('');
  const nu = new Date(), begin = new Date(nu.getFullYear(), nu.getMonth(), nu.getDate()).getTime();
  $('nVandaag').textContent = meldingen.filter(m => m.tijd >= begin).length;
  $('nWeek').textContent = meldingen.filter(m => m.tijd >= Date.now() - 7 * 864e5).length;
  $('nActief').textContent = meldingen.filter(isActief).length;
}

function selecteer(id, vlieg = true) {
  geselecteerd = id; renderLijst();
  const m = meldingen.find(x => x.id === id), l = lagen.get(id);
  if (m?.locatie && vlieg) {
    if (l?.lijn) kaart.flyToBounds(l.lijn.getBounds().pad(.3), { duration: .6 }); else kaart.flyTo([m.locatie.lat, m.locatie.lon], 16, { duration: .6 });
    l?.pin.openPopup();
  }
}
$('lijst').addEventListener('click', e => { const li = e.target.closest('li[data-id]'); if (li) selecteer(li.dataset.id); });
$('lijst').addEventListener('keydown', e => { if (e.key === 'Enter') { const li = e.target.closest('li[data-id]'); if (li) selecteer(li.dataset.id); } });

// Geluid (WebAudio sirene-tonen); voorkeur onthouden
try { $('geluid').checked = localStorage.getItem('bv-geluid') === '1'; } catch {}
$('geluid').addEventListener('change', e => { try { localStorage.setItem('bv-geluid', e.target.checked ? '1' : '0'); } catch {} });
let audio;
function piep() {
  if (!$('geluid').checked) return;
  try {
    audio ||= new AudioContext();
    [0, .5, 1, 1.5].forEach((t, i) => { const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = i % 2 ? 440 : 587; g.gain.value = .15; o.connect(g).connect(audio.destination);
      o.start(audio.currentTime + t); o.stop(audio.currentTime + t + .45); });
  } catch {}
}

function zetStatus(s, demo) {
  const el = $('status');
  el.className = 'status ' + (s?.ok ? 'ok' : s?.ok === false ? 'fout' : '');
  if (demo) { el.className = 'status ok'; el.textContent = 'DEMO · nep-meldingen elke 45 s'; return; }
  el.textContent = (s?.ok ? `Live · laatst gecontroleerd ${new Date(s.laatst).toLocaleTimeString('nl-NL')}`
    : s?.ok === false ? `Feed niet bereikbaar (${s.fout}) · opnieuw over 30 s` : 'Live P2000 · wachten op eerste ophaalronde…');
}

function laadAlles(d) {
  meldingen = d.meldingen || []; zetStatus(d.status, d.demo); window.__demo = d.demo;
  if (d.kazerne) {
    kazerneMarker?.remove();
    kazerneMarker = L.marker([d.kazerne.lat, d.kazerne.lon], { icon: L.divIcon({ className: '', iconSize: [30, 30], html: '<div class="kazerne">K</div>' }) })
      .bindTooltip(d.kazerne.naam).addTo(kaart);
  }
  lagen.forEach(l => l.groep.remove()); lagen.clear();
  meldingen.slice().reverse().forEach(tekenMelding); renderLijst();
}
function nieuweMelding(m) {
  meldingen = [m, ...meldingen.filter(x => x.id !== m.id)];
  tekenMelding(m); renderLijst(); piep(); selecteer(m.id);
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted')
    new Notification('Brandweer Vlaardingen rukt uit', { body: `${m.soort} – ${m.locatie?.adres || m.tekst}` });
}

// Waar komen de gegevens vandaan?
//  - op GitHub Pages (eigenaar.github.io/repo): uit data/meldingen.json in de repo, via de GitHub-API
//  - lokaal (node server.js): live via Server-Sent Events
const repoParam = new URLSearchParams(location.search).get('repo');
const opGitHub = repoParam || location.hostname.endsWith('.github.io');
if (opGitHub) {
  const repo = repoParam || `${location.hostname.split('.')[0]}/${location.pathname.split('/')[1]}`;
  const url = `https://api.github.com/repos/${repo}/contents/data/meldingen.json?ref=main`;
  let eerste = true;
  async function haal() {
    try {
      // 'no-cache' = opnieuw valideren met ETag; ongewijzigd (304) telt niet mee voor de API-limiet
      const res = await fetch(url, { cache: 'no-cache', headers: { Accept: 'application/vnd.github.raw+json' } });
      if (!res.ok) throw new Error(res.status === 403 ? 'API-limiet bereikt, even geduld' : 'HTTP ' + res.status);
      const d = await res.json();
      if (eerste) { laadAlles(d); eerste = false; }
      else {
        const bekend = new Set(meldingen.map(m => m.id));
        const nieuw = (d.meldingen || []).filter(m => !bekend.has(m.id)).reverse();
        meldingen = meldingen.map(x => d.meldingen.find(m => m.id === x.id) || x);
        nieuw.forEach(nieuweMelding);
        if (!nieuw.length) renderLijst();
      }
      zetStatusGitHub(d.status);
    } catch (e) { $('status').className = 'status fout'; $('status').textContent = 'Gegevens niet op te halen (' + e.message + ')'; }
  }
  function zetStatusGitHub(s) {
    const el = $('status'), t = s?.laatst ? new Date(s.laatst).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' }) : null;
    const oud = s?.laatst && Date.now() - s.laatst > 2.5 * 3600e3;
    el.className = 'status ' + (oud ? 'fout' : 'ok');
    el.textContent = oud ? `Bijwerken lijkt stil te staan (laatst ${t}) · controleer GitHub Actions`
      : 'Live via GitHub · elke 30 s ververst';
  }
  haal(); setInterval(haal, 30000);
} else {
  const bron = new EventSource('api/stream');
  bron.addEventListener('init', e => laadAlles(JSON.parse(e.data)));
  bron.addEventListener('melding', e => nieuweMelding(JSON.parse(e.data)));
  bron.addEventListener('update', e => { const m = JSON.parse(e.data); meldingen = meldingen.map(x => x.id === m.id ? m : x); renderLijst(); });
  bron.addEventListener('status', e => zetStatus(JSON.parse(e.data), window.__demo));
  bron.onerror = () => { $('status').className = 'status fout'; $('status').textContent = 'Verbinding met server verbroken · opnieuw verbinden…'; };
}

// Meldingen-toestemming bij eerste klik
addEventListener('pointerdown', () => { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {}); }, { once: true });

// Elke 2 s wagen-positie bijwerken, elke minuut lijst verversen (actief → afgelopen)
setInterval(() => {
  for (const m of meldingen) {
    const l = lagen.get(m.id); if (!l) continue;
    if (!isActief(m) && l.lijn) { tekenMelding(m); continue; }
    if (l.wagen) { const p = schatPositie(m); if (p) { l.wagen.setLatLng(p.pos); l.wagen.setTooltipContent(p.fase); } }
  }
}, 2000);
setInterval(renderLijst, 60e3);
}
