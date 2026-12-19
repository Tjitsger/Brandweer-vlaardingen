// Kernlogica: P2000-feed ophalen, filteren op brandweer Vlaardingen, locatie + route bepalen, opslaan.
// Gebruikt door server.js (lokaal) en scripts/poll.js (GitHub Actions).
'use strict';
const fs = require('fs');
const path = require('path');

const CONFIG = {
  port: Number(process.env.PORT) || 3000,
  feedUrl: process.env.FEED_URL || 'http://p2000.brandweer-berkel-enschot.nl/homeassistant/rss.asp',
  pollSeconds: 30,              // de feed bevat alleen de laatste ~40 berichten landelijk
  plaats: 'Vlaardingen',
  regio: '17',                  // Veiligheidsregio Rotterdam-Rijnmond
  // Middelpunt Vlaardingen + straal: meldingen met coördinaten binnen deze straal tellen mee
  centrum: { lat: 51.9125, lon: 4.3420 },
  straalKm: 4,
  // Uitrukpunt (kazerne). CONTROLEER deze coördinaten en pas ze aan naar de echte kazerne.
  kazerne: { naam: 'Kazerne Vlaardingen (Hoogstad)', lat: 51.91712, lon: 4.33746 },
  bewaarDagen: 30,
};

const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, '..', 'data', 'meldingen.json');
const UA = 'brandweer-vlaardingen-kaart/1.0 (prive hobbyproject)';

// ---------- opslag ----------
let meldingen = [], status = { ok: null };
try { const d = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); meldingen = Array.isArray(d) ? d : d.meldingen || []; } catch { meldingen = []; }
let gewijzigd = false;
function opslaan() {
  const grens = Date.now() - CONFIG.bewaarDagen * 864e5;
  meldingen = meldingen.filter(m => m.tijd >= grens).sort((a, b) => b.tijd - a.tijd);
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(snapshot(), null, 1));
  gewijzigd = true;
}
const snapshot = () => ({ meldingen, kazerne: CONFIG.kazerne, centrum: CONFIG.centrum, status });

// ---------- RSS parsen (simpel, de feed is plat XML) ----------
const decode = s => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').trim();
function tag(xml, name) {
  const m = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? decode(m[1]) : '';
}
function parseFeed(xml) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map(([, it]) => ({
    capcode: tag(it, 'code'),
    tekst: tag(it, 'message') || tag(it, 'title'),
    lat: parseFloat(tag(it, 'lat')),
    lon: parseFloat(tag(it, 'lon')),
    regio: tag(it, 'RegCode'),
    dienst: tag(it, 'Dienst'),
    tijd: Date.parse(tag(it, 'pubDate')) || Date.now(),
  }));
}

// ---------- filter ----------
function afstandKm(a, b) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
function isVlaardingenBrandweer(it) {
  if (!/brandweer/i.test(it.dienst)) return false;
  if (it.regio && it.regio !== CONFIG.regio) return false;
  if (new RegExp(`\\b${CONFIG.plaats}\\b`, 'i').test(it.tekst)) return true;
  return isFinite(it.lat) && afstandKm(CONFIG.centrum, it) <= CONFIG.straalKm;
}

// ---------- tekst ontleden ----------
// Typisch: "P 1 BRT-01 Woningbrand Koningin Wilhelminahaven Vlaardingen 172131"
function ontleed(tekst) {
  const prio = (tekst.match(/\b(?:P|Prio)\s*([123])\b|\bA([12])\b/i) || [])[1] || '';
  let soort = 'Melding';
  const soorten = ['Woningbrand', 'Gebouwbrand', 'Buitenbrand', 'Voertuigbrand', 'Containerbrand', 'Afvalbak', 'Wegvervoer',
    'Ongeval', 'Hulpverlening', 'Liftopsluiting', 'Gaslekkage', 'Dienstverlening', 'Brandgerucht', 'Rookmelder',
    'Automatische brandmelding', 'OMS', 'Nacontrole', 'Assistentie', 'Waterongeval', 'Stormschade', 'Dier', 'Reanimatie', 'Brand'];
  for (const s of soorten) if (new RegExp(`\\b${s}`, 'i').test(tekst)) { soort = s === 'OMS' ? 'Automatische brandmelding' : s; break; }
  return { prio, soort };
}

// Straatnaam raden: woorden direct vóór "Vlaardingen", na het meldingstype
function straatKandidaten(tekst) {
  const i = tekst.search(new RegExp(`\\b${CONFIG.plaats}\\b`, 'i'));
  if (i < 0) return [];
  const woorden = tekst.slice(0, i).replace(/\(.*?\)/g, ' ').split(/\s+/).filter(Boolean)
    .filter(w => !/^(P|Prio|A[12]|[0-9]+|BR[TV]?-?\d*|[A-Z]{2,4}-\d+|\d+\/\d+)$/i.test(w));
  const out = [];
  for (let n = Math.min(4, woorden.length); n >= 1; n--) out.push(woorden.slice(-n).join(' '));
  return out;
}

// ---------- geocoderen (PDOK Locatieserver: gratis, Nederlandse adressen) ----------
const geoCache = new Map();
async function geocodeer(tekst) {
  for (const straat of straatKandidaten(tekst)) {
    const q = `${straat} ${CONFIG.plaats}`;
    if (geoCache.has(q)) { const c = geoCache.get(q); if (c) return c; continue; }
    try {
      const url = 'https://api.pdok.nl/bzk/locatieserver/search/v3_1/free?rows=1&fq=type:(weg OR adres)&q=' + encodeURIComponent(q);
      const res = await fetch(url, { headers: { 'User-Agent': UA } });
      const doc = (await res.json()).response?.docs?.[0];
      const m = doc?.centroide_ll?.match(/POINT\(([\d.]+) ([\d.]+)\)/);
      const hit = m && new RegExp(CONFIG.plaats, 'i').test(doc.woonplaatsnaam || '') ? { lat: +m[2], lon: +m[1], adres: doc.weergavenaam } : null;
      geoCache.set(q, hit);
      if (hit) return hit;
    } catch (e) { console.warn('geocode mislukt', q, e.message); }
  }
  return null;
}

// ---------- route kazerne -> incident (OSRM demo-server) ----------
async function route(van, naar) {
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${van.lon},${van.lat};${naar.lon},${naar.lat}?overview=full&geometries=geojson`;
    const r = (await (await fetch(url, { headers: { 'User-Agent': UA } })).json()).routes?.[0];
    if (r) return { punten: r.geometry.coordinates.map(([lo, la]) => [la, lo]), duurSec: r.duration, afstandM: r.distance };
  } catch (e) { console.warn('route mislukt', e.message); }
  return { punten: [[van.lat, van.lon], [naar.lat, naar.lon]], duurSec: afstandKm(van, naar) * 90, afstandM: afstandKm(van, naar) * 1000 };
}

// ---------- verwerken ----------
const luisteraars = new Set();
function push(type, data) { for (const f of luisteraars) f(type, data); }

async function verwerk(items) {
  // Meerdere capcodes (eenheden) krijgen hetzelfde bericht: groepeer op tekst
  const groepen = new Map();
  for (const it of items.filter(isVlaardingenBrandweer)) {
    const sleutel = it.tekst.replace(/\s+/g, ' ');
    if (!groepen.has(sleutel)) groepen.set(sleutel, { ...it, capcodes: [] });
    if (it.capcode) groepen.get(sleutel).capcodes.push(it.capcode);
  }
  for (const [sleutel, it] of groepen) {
    const id = Buffer.from(sleutel + Math.round(it.tijd / 6e5)).toString('base64url').slice(0, 24);
    const bestaand = meldingen.find(m => m.id === id);
    if (bestaand) { // extra eenheden gealarmeerd
      const nieuw = it.capcodes.filter(c => !bestaand.capcodes.includes(c));
      if (nieuw.length) { bestaand.capcodes.push(...nieuw); push('update', bestaand); opslaan(); }
      continue;
    }
    let loc = isFinite(it.lat) && it.lat ? { lat: it.lat, lon: it.lon } : null;
    if (!loc) loc = await geocodeer(it.tekst);
    const m = { id, tijd: it.tijd, tekst: it.tekst, capcodes: it.capcodes, ...ontleed(it.tekst), locatie: loc, route: null };
    if (loc) m.route = await route(CONFIG.kazerne, loc);
    meldingen.unshift(m);
    console.log(new Date(m.tijd).toLocaleTimeString('nl-NL'), 'UITRUK:', m.tekst);
    push('melding', m);
    opslaan();
  }
}

async function poll() {
  try {
    const res = await fetch(CONFIG.feedUrl, { headers: { 'User-Agent': UA } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    await verwerk(parseFeed(await res.text()));
    status = { ok: true, laatst: Date.now() };
  } catch (e) {
    status = { ok: false, laatst: Date.now(), fout: e.message };
    console.warn('feed ophalen mislukt:', e.message);
  }
  push('status', status);
}

// ---------- demo ----------
const DEMO = [
  ['Woningbrand', 'Van Hogendorplaan'], ['Buitenbrand', 'Westlandseweg'], ['Liftopsluiting', 'Hoogstraat'],
  ['Automatische brandmelding', 'Koningin Wilhelminahaven'], ['Voertuigbrand', 'Marathonweg'], ['Containerbrand', 'Billitonlaan'],
];
let demoTeller = 0;
const demoStraat = { 'Van Hogendorplaan': [51.9120, 4.3215], 'Westlandseweg': [51.9265, 4.3335], 'Hoogstraat': [51.9068, 4.3434],
  'Koningin Wilhelminahaven': [51.9016, 4.3480], 'Marathonweg': [51.9180, 4.3605], 'Billitonlaan': [51.9210, 4.3480] };
function demoMelding() {
  const [soort, straat] = DEMO[demoTeller++ % DEMO.length];
  const [lat, lon] = demoStraat[straat];
  const prio = soort.includes('brand') && soort !== 'Automatische brandmelding' ? 1 : 2;
  verwerk([{ capcode: '17' + String(20000 + demoTeller).padStart(5, '0'), dienst: 'Brandweerdiensten', regio: '17',
    tekst: `P ${prio} BRT-0${demoTeller % 9 + 1} ${soort} ${straat} Vlaardingen 1729${demoTeller}`,
    lat: lat + (Math.random() - .5) * 0.002, lon: lon + (Math.random() - .5) * 0.003, tijd: Date.now() }]);
}


module.exports = {
  CONFIG, poll, demoMelding, snapshot, push, bewaar: opslaan,
  onEvent: f => luisteraars.add(f),
  get status() { return status; },
  // true als er sinds de vorige aanroep iets is opgeslagen
  isGewijzigd() { const g = gewijzigd; gewijzigd = false; return g; },
};
