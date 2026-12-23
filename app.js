'use strict';
// ---- Réglages ----
const ZONE = { sud: 50.735, ouest: 2.17, nord: 50.84, est: 2.35 };
const VITESSE_MAX = 6; // km/h, en bateau (livret de l'office de tourisme)
const ZOOM_DETAIL = 15; // fossés, parkings et toilettes : visibles à partir de ce zoom
const DELAI_VERIF = 7 * 864e5; // recherche d'une carte plus récente : une fois par semaine
const SERVEURS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter'
];
const POINTS = {
  slipway: ["Mise à l'eau", '#1676b8'], bird_hide: ['Observatoire', '#5d3a9b'],
  picnic_table: ['Pique-nique', '#2e7d32'], picnic_site: ['Pique-nique', '#2e7d32'],
  nature_reserve: ['Réserve naturelle', '#2e7d32'], viewpoint: ['Point de vue', '#5d3a9b'],
  attraction: ['À visiter', '#5d3a9b'], information: ['Information', '#5b6b66'],
  parking: ['Parking', '#5b6b66'], toilets: ['Toilettes', '#5b6b66'],
  boat_rental: ['Location de bateaux', '#1676b8']
};

const $ = id => document.getElementById(id);
const lire = (cle, defaut) => { try { return JSON.parse(localStorage.getItem(cle)) ?? defaut; } catch { return defaut; } };
const ecrire = (cle, v) => { try { localStorage.setItem(cle, JSON.stringify(v)); return true; } catch { return false; } };
const fr = (n, d = 1) => n.toFixed(d).replace('.', ',');

let mode = lire('mode', 'bateau');
let donnees = null, position = null, suivre = false, enregistre = false, veille = null;
let points = lire('trajet', []);
let signaux = lire('signaux', []);

// ---- Carte ----
const carte = L.map('carte', { preferCanvas: true, zoomControl: false }).setView([50.772, 2.275], 13);
L.control.zoom({ position: 'topleft', zoomInTitle: 'Zoomer', zoomOutTitle: 'Dézoomer' }).addTo(carte);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, attribution: '© contributeurs OpenStreetMap'
}).addTo(carte);
const coucheVoies = L.layerGroup().addTo(carte);
const coucheFins = L.layerGroup(); // petites voies
const couchePoints = L.layerGroup().addTo(carte);
const coucheDetails = L.layerGroup(); // parkings, toilettes, panneaux
function reglerDetail() {
  const proche = carte.getZoom() >= ZOOM_DETAIL;
  for (const c of [coucheFins, coucheDetails]) proche ? c.addTo(carte) : c.remove();
  ordonner();
}
let misesEau = [];
function ordonner() { // les repères passent au-dessus des voies
  for (const g of [coucheDetails, couchePoints]) if (carte.hasLayer(g)) g.eachLayer(m => m.bringToFront());
  misesEau.forEach(m => m.bringToFront());
  coucheSignaux.eachLayer(m => m.bringToFront());
  marqueur?.bringToFront();
}
const coucheSignaux = L.layerGroup().addTo(carte);
const ligneTrajet = L.polyline([], { color: '#f28c00', weight: 5 }).addTo(carte);
let marqueur = null, cercle = null;
carte.on('zoomend', reglerDetail); reglerDetail();

function bulle(titre, texte) { // textContent : aucun HTML venu des données
  const d = document.createElement('div'), b = document.createElement('strong');
  b.textContent = titre; d.append(b);
  if (texte) { d.append(document.createElement('br'), document.createTextNode(texte)); }
  return d;
}
let minuterie;
function message(t, ms = 5000) {
  $('message').textContent = t; $('message').hidden = false;
  clearTimeout(minuterie);
  if (ms) minuterie = setTimeout(() => { $('message').hidden = true; }, ms);
}

// ---- Données OpenStreetMap ----
function requete() {
  const b = `(${ZONE.sud},${ZONE.ouest},${ZONE.nord},${ZONE.est})`;
  return `[out:json][timeout:60];(
way[waterway~"^(river|canal|stream|ditch|drain)$"]${b};
way[highway~"^(path|footway|cycleway|track|bridleway)$"]${b};
nwr[leisure~"^(slipway|bird_hide|picnic_table|nature_reserve)$"]${b};
nwr[tourism~"^(information|picnic_site|viewpoint|attraction)$"]${b};
nwr[amenity~"^(parking|toilets|boat_rental)$"]${b};
);out geom;`;
}
async function garder() {
  try {
    const c = await caches.open('donnees');
    await c.put('donnees-osm.json', new Response(JSON.stringify(donnees)));
    return true;
  } catch { return false; } // pas de HTTPS : la carte ne sera pas gardée hors ligne
}
function annoncer(garde) {
  message(garde ? 'Carte enregistrée : les voies restent visibles sans réseau.' : 'Carte chargée, mais non gardée hors ligne (il faut une adresse en HTTPS).');
}
// Copie des données publiée avec l'appli (carte-marais.json, voir telecharger-carte.sh)
async function copieFournie() {
  try {
    const r = await fetch('carte-marais.json');
    if (!r.ok) return false;
    const j = await r.json();
    if (!j.elements?.length) return false;
    ecrire('verif', Date.now());
    const date = Date.parse(j.osm3s?.timestamp_osm_base) || Date.now();
    if (donnees && donnees.date >= date) return false;
    donnees = { date, elements: j.elements };
    const garde = await garder();
    dessiner(); annoncer(garde);
    return true;
  } catch { return false; }
}
async function telecharger() {
  message('Téléchargement de la carte du marais…', 0);
  for (const url of SERVEURS) {
    try {
      const r = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: requete() }) });
      if (!r.ok) continue;
      const j = await r.json();
      if (!j.elements?.length) continue;
      donnees = { date: Date.now(), elements: j.elements };
      const garde = await garder();
      dessiner(); annoncer(garde);
      return;
    } catch { /* serveur suivant */ }
  }
  if (await copieFournie()) return;
  message(donnees ? 'Mise à jour impossible. La carte déjà enregistrée reste utilisable.' : 'Carte détaillée indisponible. Réessayez avec du réseau, dans « Plus ».', 8000);
}
async function verifier() {
  const age = Date.now() - lire('verif', 0);
  if (age >= 0 && age < DELAI_VERIF) return;
  await copieFournie();
}
async function charger() {
  try {
    const r = await (await caches.open('donnees')).match('donnees-osm.json');
    if (r) { donnees = await r.json(); dessiner(); verifier(); return; }
  } catch { /* cache indisponible */ }
  message('Chargement de la carte du marais…', 0);
  if (!await copieFournie()) await telecharger();
}

function interdit(t) {
  const non = v => v === 'no' || v === 'private';
  const oui = v => ['yes', 'designated', 'permissive'].includes(v);
  const precis = mode === 'bateau' ? t.boat : mode === 'velo' ? t.bicycle : t.foot;
  if (non(precis)) return true;
  return non(t.access) && !oui(precis);
}
function centre(e) {
  if (e.type === 'node') return [e.lat, e.lon];
  if (e.bounds) return [(e.bounds.minlat + e.bounds.maxlat) / 2, (e.bounds.minlon + e.bounds.maxlon) / 2];
  return null;
}
function dessiner() {
  for (const c of [coucheVoies, coucheFins, couchePoints, coucheDetails]) c.clearLayers();
  misesEau = [];
  $('etatDonnees').textContent = donnees ? `Carte détaillée du ${new Date(donnees.date).toLocaleDateString('fr-FR')}.` : 'Carte détaillée pas encore téléchargée.';
  if (!donnees) return;
  for (const e of donnees.elements) {
    const t = e.tags || {};
    const eau = !!t.waterway, chemin = !!t.highway;
    if ((eau || chemin) && e.geometry) {
      const actif = eau === (mode === 'bateau');
      const non = actif && interdit(t);
      const large = t.waterway === 'river' || t.waterway === 'canal';
      const petite = eau ? !large && !t.name : !actif; // une voie qui porte un nom reste visible de loin
      const l = L.polyline(e.geometry.filter(Boolean).map(p => [p.lat, p.lon]), {
        color: non ? '#c62828' : eau ? '#1676b8' : '#a3591b',
        weight: !actif ? 1.5 : chemin ? 3 : large ? 4.5 : t.name ? 3 : 1.5,
        opacity: actif ? 0.9 : 0.35, dashArray: non ? '6 6' : null
      });
      if (actif) l.bindPopup(() => bulle(t.name || (eau ? "Voie d'eau" : 'Chemin'), non ? 'Accès interdit ou privé' : 'Accès non vérifié'));
      l.addTo(petite ? coucheFins : coucheVoies);
      continue;
    }
    const genre = POINTS[t.leisure] || POINTS[t.tourism] || POINTS[t.amenity], c = centre(e);
    if (!genre || !c || t.access === 'private' || t.access === 'no') continue;
    const miseEau = t.leisure === 'slipway' && mode === 'bateau';
    const detail = ['parking', 'toilets'].includes(t.amenity) || t.tourism === 'information';
    const m = L.circleMarker(c, { radius: miseEau ? 11 : detail ? 5 : 7, color: miseEau ? '#17302a' : '#fff', weight: miseEau ? 3 : 2, fillColor: miseEau ? '#35d0e6' : genre[1], fillOpacity: 1 })
      .bindPopup(() => bulle(t.name || genre[0], t.name ? genre[0] : '')).addTo(detail ? coucheDetails : couchePoints);
    if (miseEau) misesEau.push(m);
  }
  ordonner();
}
function choisirMode(m) {
  mode = m; ecrire('mode', m);
  document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === m));
  $('alerte').hidden = true;
  dessiner();
}

// ---- GPS ----
let precedent = null, depasse = 0;
function surPosition(p) {
  const { latitude, longitude, accuracy, speed } = p.coords;
  const ici = L.latLng(latitude, longitude);
  let kmh = null;
  if (speed !== null && speed >= 0) kmh = speed * 3.6;
  else if (precedent) {
    const s = (p.timestamp - precedent.t) / 1000;
    if (s >= 1 && s < 30) kmh = ici.distanceTo(precedent.ici) / s * 3.6;
  }
  precedent = { ici, t: p.timestamp };
  position = { ici, accuracy };
  $('vitesse').textContent = kmh === null ? '–' : fr(kmh);

  // Alerte après 3 mesures de suite, pour ignorer les sauts du GPS
  depasse = mode === 'bateau' && kmh !== null && kmh > VITESSE_MAX && accuracy < 30 ? depasse + 1 : 0;
  if (depasse === 3 && navigator.vibrate) navigator.vibrate([200, 100, 200]);
  $('alerte').hidden = depasse < 3;
  $('alerte').textContent = `Ralentissez : ${VITESSE_MAX} km/h maximum`;

  if (!marqueur) {
    cercle = L.circle(ici, { radius: accuracy, weight: 1, color: '#1676b8', fillOpacity: 0.12, interactive: false }).addTo(carte);
    marqueur = L.circleMarker(ici, { radius: 9, color: '#fff', weight: 3, fillColor: '#f28c00', fillOpacity: 1 }).addTo(carte);
  }
  marqueur.setLatLng(ici); cercle.setLatLng(ici).setRadius(accuracy);
  if (suivre) carte.setView(ici, Math.max(carte.getZoom(), 15));

  if (enregistre && accuracy < 40) {
    const d = points.at(-1);
    if (!d || ici.distanceTo([d[0], d[1]]) > 5) {
      points.push([latitude, longitude, p.timestamp]);
      ecrire('trajet', points); majTrajet();
    }
  }
}
function majTrajet() {
  ligneTrajet.setLatLngs(points.map(p => [p[0], p[1]]));
  let m = 0;
  for (let i = 1; i < points.length; i++) m += carte.distance(points[i - 1].slice(0, 2), points[i].slice(0, 2));
  $('distance').textContent = fr(m / 1000);
}
let suivi = null;
function lancerGps() {
  if (suivi !== null) return true;
  if (!navigator.geolocation || !isSecureContext) { message('Le GPS demande une adresse en HTTPS.', 8000); return false; }
  suivi = navigator.geolocation.watchPosition(surPosition, e => {
    if (e.code === 1) {
      navigator.geolocation.clearWatch(suivi); suivi = null;
      message('Position refusée. Autorisez-la dans les réglages du téléphone.', 8000);
    } else message('Recherche du signal GPS…');
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  return true;
}
function regleSuivi(v) {
  suivre = v; $('centrer').setAttribute('aria-pressed', v);
  if (v && position) carte.setView(position.ici, Math.max(carte.getZoom(), 15));
}
async function garderEcran() { try { veille = await navigator.wakeLock.request('screen'); } catch { veille = null; } }

// ---- Signalements (gardés sur ce téléphone) ----
let lieu = null;
function dessinerSignaux() {
  coucheSignaux.clearLayers();
  for (const s of signaux) {
    L.circleMarker([s.lat, s.lon], { radius: 9, color: '#17302a', weight: 2, fillColor: '#f2b134', fillOpacity: 1 })
      .bindPopup(() => {
        const d = bulle(s.type, `${s.note ? s.note + ' – ' : ''}${new Date(s.date).toLocaleDateString('fr-FR')}`);
        const b = document.createElement('button');
        b.textContent = 'Supprimer'; b.className = 'secondaire'; b.style.cssText = 'display:block;margin-top:8px';
        b.onclick = () => { signaux = signaux.filter(x => x !== s); ecrire('signaux', signaux); dessinerSignaux(); };
        d.append(b); return d;
      }).addTo(coucheSignaux);
  }
}
async function exporter(nom, type, texte) {
  const f = new File([texte], nom, { type });
  if (navigator.canShare?.({ files: [f] })) {
    try { await navigator.share({ files: [f] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(f); a.download = nom; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// ---- Boutons ----
document.querySelectorAll('[data-mode]').forEach(b => { b.onclick = () => choisirMode(b.dataset.mode); });
$('centrer').onclick = () => { if (lancerGps()) regleSuivi(!suivre); };
carte.on('dragstart', () => regleSuivi(false));
$('trace').onclick = () => {
  if (!enregistre) {
    if (points.length && !confirm("Démarrer un nouveau trajet ? L'ancien sera effacé (exportez-le d'abord dans « Plus »).")) return;
    if (!lancerGps()) return;
    points = []; ecrire('trajet', points); majTrajet();
    enregistre = true; regleSuivi(true); garderEcran();
    message("Gardez l'écran allumé : le trajet s'arrête si le téléphone se verrouille.");
  } else { enregistre = false; veille?.release(); veille = null; }
  $('trace').textContent = enregistre ? 'Arrêter' : 'Démarrer';
};
document.addEventListener('visibilitychange', () => { if (!document.hidden && enregistre) garderEcran(); });
$('signaler').onclick = () => {
  lieu = position?.ici || carte.getCenter();
  $('lieuSignal').textContent = position ? 'À votre position GPS.' : 'Au centre de la carte (GPS non actif).';
  $('noteSignal').value = ''; $('dlgSignaler').showModal();
};
$('annulerSignal').onclick = () => $('dlgSignaler').close();
$('validerSignal').onclick = () => {
  signaux.push({ type: $('typeSignal').value, note: $('noteSignal').value.trim(), lat: lieu.lat, lon: lieu.lng, date: Date.now() });
  const ok = ecrire('signaux', signaux);
  dessinerSignaux(); $('dlgSignaler').close();
  message(ok ? 'Signalement enregistré sur ce téléphone.' : "Signalement affiché, mais impossible de l'enregistrer.");
};
$('menu').onclick = () => $('dlgMenu').showModal();
$('fermerMenu').onclick = () => $('dlgMenu').close();
$('majDonnees').onclick = () => { $('dlgMenu').close(); telecharger(); };
$('exportGpx').onclick = () => {
  $('dlgMenu').close();
  if (!points.length) return message("Aucun trajet pour l'instant.");
  const pts = points.map(p => `<trkpt lat="${p[0]}" lon="${p[1]}"><time>${new Date(p[2]).toISOString()}</time></trkpt>`).join('');
  exporter('balade-marais.gpx', 'application/gpx+xml', `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Balade au marais" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Balade au marais</name><trkseg>${pts}</trkseg></trk></gpx>`);
};
$('exportSignaux').onclick = () => {
  $('dlgMenu').close();
  if (!signaux.length) return message("Aucun signalement pour l'instant.");
  exporter('signalements.json', 'application/json', JSON.stringify(signaux, null, 2));
};

choisirMode(mode); majTrajet(); dessinerSignaux(); regleSuivi(false); charger();
if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
