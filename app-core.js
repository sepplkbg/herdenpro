// HerdenPro – modulare Zerlegung – TEIL 1: Core (Firebase, State, Init, Navigation, Render Router, Milch-Chart). Reihenfolge in index.html: app-core.js → app-views.js → app-features.js
// Klassische Scripts (kein type=module): teilen sich denselben globalen Lexical Environment.

// HerdenPro – extrahiertes Hauptskript (vormals inline in index.html, Zeilen 1203–12993)
// Backup der alten app.js liegt unter app.js.legacy.bak


// Firebase compat wrappers
var db_instance = null;
function getDb() { return db_instance || firebase.database(); }
function ref(db, path) {
  // 2 Argumente: db-Objekt + Pfad → normaler Fall: firebase.database().ref(path)
  if(arguments.length >= 2) return firebase.database().ref(path);
  // 1 Argument: entweder String (dann ist es der Pfad) oder db-Objekt (dann Root-Ref)
  if(typeof db === 'string') return firebase.database().ref(db);
  return firebase.database().ref();
}
// Live-Verbindung zu einem DB-Bereich. Bricht Firebase die Verbindung ab
// (z.B. PERMISSION_DENIED nach abgelaufener Anmeldung), wird sie NICHT mehr von
// selbst aufgebaut – die App zeigte dann alte Daten (gelöschte Einträge blieben
// sichtbar). Darum: Anmeldung erneuern und neu verbinden (v54.55).
function onValue(refObj, callback, errCallback) {
  let versuch = 0;
  const pfad = (function(){ try { return decodeURIComponent(refObj.toString().substring(refObj.root.toString().length)); } catch(e) { return '?'; } })();
  const verbinden = function() {
    refObj.on('value', function(snap) {
      versuch = 0;
      if(window._hpSyncAbgebrochen) delete window._hpSyncAbgebrochen[pfad];
      callback(snap);
    }, function(err) {
      console.warn('[Sync] Verbindung zu "' + pfad + '" abgebrochen:', err && err.message);
      window._hpSyncAbgebrochen = window._hpSyncAbgebrochen || {};
      window._hpSyncAbgebrochen[pfad] = Date.now();
      try { (errCallback || function(){})(err); } catch(e) {}
      const warte = Math.min(300000, 3000 * Math.pow(2, versuch++));   // 3 s, 6 s, 12 s … max. 5 min
      setTimeout(async function() {
        try {
          const u = firebase.auth && firebase.auth().currentUser;
          if(u) await u.getIdToken(true);
        } catch(e) {}
        verbinden();
      }, warte);
    });
  };
  verbinden();
}
function set(refObj, val) { return refObj.set(val); }
function update(refObj, val) { return refObj.update(val); }
function remove(refObj) {
  // Bei abgelaufener Anmeldung (PERMISSION_DENIED): Token erneuern + nochmal versuchen
  if(typeof window.withAuthRetry === 'function') return window.withAuthRetry(() => refObj.remove());
  return refObj.remove();
}
function push(refObj, val) { return refObj.push(val); }
function serverTimestamp() { return firebase.database.ServerValue.TIMESTAMP; }

// ── parseFloat: Komma als Dezimaltrennzeichen akzeptieren ────────────────────
// Wrapped die globale parseFloat damit "3,14" und "3.14" beide funktionieren.
// Berührt nur Strings — bei Zahlen-Args bleibt das Verhalten identisch.
(function(){
  var origParseFloat = window.parseFloat;
  window.parseFloat = function(s) {
    if(typeof s === 'string') s = s.replace(',', '.');
    return origParseFloat(s);
  };
  // Number.parseFloat zeigt auf dieselbe Funktion in modernen Browsern, aber
  // sicherheitshalber explizit überschreiben:
  if(Number && Number.parseFloat !== window.parseFloat) Number.parseFloat = window.parseFloat;
})();

// ── Multi-Gruppen-Match: prüft ob Kuh in einer Gruppe ist ─────────────────────
// k.gruppe kann Komma-getrennt mehrere Namen enthalten ("Stall 1, Melkkühe, Bio").
// Zusätzlicher Fallback über gruppen[gid].mitglieder für ältere Datensätze.
window.kuhInGruppe = function(k, gName, kuhId) {
  if(!gName) return true;  // kein Filter aktiv → alles durchlassen
  if(!k) return false;
  // 1) Komma-getrennte k.gruppe prüfen
  const list = String(k.gruppe||'').split(/\s*[,;\/]\s*/).filter(Boolean);
  if(list.includes(gName)) return true;
  // 2) Fallback: window.gruppen[].mitglieder
  if(kuhId && window.gruppen) {
    for(const g of Object.values(window.gruppen)) {
      if(g && g.name === gName && g.mitglieder && g.mitglieder[kuhId]) return true;
    }
  }
  return false;
};

// ── Bottom-Sheet-System (Phase B4) ────────────────────────────────────────────
// markBottomSheet(overlayId) markiert ein vorhandenes form-overlay als Bottom-Sheet.
// Wird einmal pro Overlay aufgerufen. Drag-Handler wird automatisch aktiviert.
window.markBottomSheet = function(overlayId) {
  var ov = document.getElementById(overlayId);
  if(!ov || ov.classList.contains('bottom-sheet')) return;
  ov.classList.add('bottom-sheet');

  // Swipe-down-dismiss am Header
  var sheet = ov.querySelector('.form-sheet');
  if(!sheet) return;
  var header = sheet.querySelector('.form-header') || sheet;
  var startY = 0, dy = 0, dragging = false;

  function onStart(e) {
    if(sheet.scrollTop > 2) return; // nur am oberen Rand erlauben
    var t = e.touches ? e.touches[0] : e;
    startY = t.clientY; dy = 0; dragging = true;
    ov.classList.add('dragging');
  }
  function onMove(e) {
    if(!dragging) return;
    var t = e.touches ? e.touches[0] : e;
    dy = Math.max(0, t.clientY - startY);
    sheet.style.transform = 'translateY('+dy+'px)';
  }
  function onEnd() {
    if(!dragging) return;
    dragging = false;
    ov.classList.remove('dragging');
    if(dy > 80) {
      // dismiss
      sheet.style.transform = 'translateY(100%)';
      setTimeout(function(){
        ov.style.display = 'none';
        sheet.style.transform = '';
      }, 220);
    } else {
      sheet.style.transform = '';
    }
    dy = 0;
  }
  header.addEventListener('touchstart', onStart, {passive:true});
  header.addEventListener('touchmove',  onMove,  {passive:true});
  header.addEventListener('touchend',   onEnd,   {passive:true});

  // Tap auf Backdrop schließt
  ov.addEventListener('click', function(e){
    if(e.target === ov) {
      ov.style.display = 'none';
    }
  });
};
// Bei jedem render() automatisch alle markierten Overlays aktivieren.
// Liste der "kurzen" Forms die als Bottom-Sheet erscheinen (≤5 Felder).
// Lange Forms (Behandlung, Besamung, Kuh, Saisonstart, Wartung-Maschine,
// Lager-Artikel etc.) bleiben Fullscreen.
window._bottomSheetIds = [
  'milch-form-overlay',
  'sp-stall-overlay',
  'sp-kuh-overlay',
  'traenke-overlay',
  'klauen-overlay',
  'kf-vorrat-overlay',
  'kf-lieferung-overlay',
  'gruppe-overlay',
  'kalender-overlay',
  'aufgabe-overlay',
  'abtrieb-overlay',
  'lager-verbrauch-overlay',
  'lager-zugang-overlay',
  'kontakt-overlay'
];
window.applyBottomSheets = function() {
  (window._bottomSheetIds || []).forEach(function(id){
    if(document.getElementById(id)) window.markBottomSheet(id);
  });
};

// ── Pull-to-Refresh (Phase B6) ────────────────────────────────────────────────
// Auf bestimmten Views: bei scrollTop=0 + finger pull-down zeigt sich ein
// Refresh-Indikator. Wenn weit genug gezogen → render() wird neu gefeuert.
window._ptrEnabledViews = ['dashboard','herde','behandlung','bestandsbuch','wetter'];
(function setupPullToRefresh(){
  if(window._ptrInstalled) return;
  window._ptrInstalled = true;
  var startY = 0, currentY = 0, pulling = false, fired = false;
  var THRESHOLD = 70; // px

  // Indikator-Element on demand erzeugen
  function getIndicator() {
    var ind = document.getElementById('ptr-indicator');
    if(!ind) {
      ind = document.createElement('div');
      ind.id = 'ptr-indicator';
      ind.style.cssText = 'position:absolute;top:0;left:50%;transform:translate(-50%,-100%);background:var(--gold);color:#000;font-size:.78rem;font-weight:bold;padding:6px 14px;border-radius:0 0 14px 14px;z-index:60;transition:transform .2s ease,opacity .2s ease;pointer-events:none;opacity:0;box-shadow:0 4px 14px rgba(0,0,0,.4)';
      ind.textContent = '↓ Ziehen zum Aktualisieren';
      document.body.appendChild(ind);
    }
    return ind;
  }

  function activeView() { return window.currentView || (document.body && document.body.getAttribute('data-view')); }
  function isAllowed() {
    var v = activeView();
    return window._ptrEnabledViews.indexOf(v) >= 0;
  }

  document.addEventListener('touchstart', function(e){
    if(!isAllowed()) return;
    var main = document.getElementById('main-content');
    if(!main || main.scrollTop > 2) return;
    if(e.touches.length !== 1) return;
    startY = e.touches[0].clientY;
    pulling = true; fired = false;
  }, {passive:true});

  document.addEventListener('touchmove', function(e){
    if(!pulling) return;
    currentY = e.touches[0].clientY;
    var dy = currentY - startY;
    if(dy <= 0) return;
    var ind = getIndicator();
    var prog = Math.min(1, dy / THRESHOLD);
    ind.style.opacity = String(prog);
    ind.style.transform = 'translate(-50%,'+(Math.min(dy*0.6, 50))+'px)';
    if(dy >= THRESHOLD && !fired) {
      ind.textContent = '↻ Loslassen…';
      ind.style.background = 'var(--green)';
    } else if(dy < THRESHOLD) {
      ind.textContent = '↓ Ziehen zum Aktualisieren';
      ind.style.background = 'var(--gold)';
    }
  }, {passive:true});

  document.addEventListener('touchend', function(){
    if(!pulling) return;
    var dy = currentY - startY;
    var ind = getIndicator();
    if(dy >= THRESHOLD && !fired) {
      fired = true;
      ind.textContent = '✓ Aktualisiert';
      ind.style.background = 'var(--green)';
      if(typeof window.haptic==='function') window.haptic('save');
      try { if(typeof render==='function') render(); } catch(e){ console.warn(e); }
      setTimeout(function(){
        ind.style.opacity='0';
        ind.style.transform='translate(-50%,-100%)';
      }, 600);
    } else {
      ind.style.opacity='0';
      ind.style.transform='translate(-50%,-100%)';
    }
    pulling = false;
    startY = 0; currentY = 0;
  }, {passive:true});
})();

// ── Haptic-Feedback (Phase B7) ───────────────────────────────────────────────
// Aufruf z.B. window.haptic('save') – führt navigator.vibrate aus, wenn vorhanden.
// Settings können mit localStorage 'hapticOff'='1' deaktiviert werden.
window.haptic = function(typ) {
  try {
    if(localStorage.getItem('hapticOff') === '1') return;
    if(!navigator.vibrate) return;
    var pattern;
    switch(typ) {
      case 'tap':    pattern = 5;          break;  // ganz leichter Touch
      case 'save':   pattern = 12;         break;  // erfolgreiches Speichern
      case 'success':pattern = [10,60,30]; break;  // mehrfacher Erfolg/Abschluss
      case 'delete': pattern = [15,40,15]; break;  // Doppel-Tick
      case 'warn':   pattern = 50;         break;  // einmaliger Warnungs-Buzz
      case 'alarm':  pattern = [200,80,200];break; // Wartezeit-Alarm
      default:       pattern = 8;
    }
    navigator.vibrate(pattern);
  } catch(e) { /* iOS Safari etc. – ignore */ }
};


// ── app.js – HerdenPro v2 · Alm-Edition ──────────────────────────────────────




// ══════════════════════════════════════════════════════════════════════════════
//  STATE
// ══════════════════════════════════════════════════════════════════════════════
let db;
let kuehe={}, behandlungen={}, besamungen={}, zaehlSession=null;
let milchEintraege={}, weideTage={}, weiden={}, bauern={};
let saisonInfo=null;
let gruppen={}, fotos={}, zaehlVerlauf={}, chatNachrichten={}, kraftfutter={}, schalmtest={}, zellzahl={};
let milchSperren={};
let sennereiProduktion={};
let sennereiPreisliste={}, sennereiVerkaeufe={};

// ── OFFLINE-CACHE: bei Start Daten aus localStorage laden (sofort verfügbar, auch offline) ──
function _hpLoadCache(name) {
  try { return JSON.parse(localStorage.getItem('cache_' + name) || 'null'); }
  catch(e) { return null; }
}
function _hpSaveCache(name, data) {
  try { localStorage.setItem('cache_' + name, JSON.stringify(data)); }
  catch(e) { /* localStorage voll oder disabled */ }
}
window._hpSaveCache = _hpSaveCache;
window._hpLoadCache = _hpLoadCache;

// ══════════════════════════════════════════════════════════════════════════════
//  HELPER: Ist es eine Trockenstell-Behandlung?
//  Trockenstellen beendet die Laktation → die Kuh gibt einfach keine Milch mehr.
//  Die Behandlung darf NICHT als „Wartezeit → Milch verworfen" gerechnet werden.
// ══════════════════════════════════════════════════════════════════════════════
window.hpIstTrockenstellBehandlung = function(b) {
  if(!b) return false;
  const combined = ((b.diagnose || '') + ' ' + (b.medikament || '') + ' ' + (b.notiz || '')).toLowerCase();
  return combined.includes('trockenstell') ||
         combined.includes('trocken stell') ||
         combined.includes('trockenlegen') ||
         combined.includes('trocken legen');
};

// ══════════════════════════════════════════════════════════════════════════════
//  CARRY-FORWARD GESAMTMILCH-BERECHNUNG
// ══════════════════════════════════════════════════════════════════════════════
// Berechnet die Gesamtmilch mit Carry-Forward-Logik:
//   Jeder gemessene Morgens/Abends-Wert wird bis zum nächsten neuen Messwert
//   dieser Kuh weiterverwendet. Ergibt realistische Saison-Gesamtmenge auch
//   wenn nicht jeden Tag gemessen wird.
// kueheIdsFilter: null/undefined = alle Kühe, sonst Set/Array von IDs
// Returns: { gesamt, morgen, abend, tage, molkerei, sennerei, verworfen } — gerundete Zahlen
// molkerei/sennerei: nur bei Aufruf OHNE Kuh-Filter berechnet (aggregiert per Termin).
// verworfen: Milch aus WZ/Milchsperre-Tagen (nicht verwertbar), regel "neue Messung gilt"
// ── Saison-Zeitraum (v54.19) ────────────────────────────────────────────────
// Milchdaten alter Saisons bleiben in der DB (Historie/Backup), dürfen aber NICHT
// in Summen/Hochrechnungen der aktuellen Saison einfließen. Sonst: letzte Werte
// vom Herbst werden über den Winter fortgeschrieben (E2E-Test: 9 Messungen 2026
// → 16.516 L Phantom-Milch am 1.7.2027).
// Untergrenze = Auftrieb − 30 Tage Toleranz (falls vor dem eingetragenen Auftrieb
// schon gemessen wurde). Ohne Auftriebsdatum: kein Filter (altes Verhalten).
window.hpSaisonVonTs = function() {
  const a = window.saisonInfo && window.saisonInfo.auftriebDatum;
  if(!a) return -Infinity;
  const d = new Date(a); d.setHours(0,0,0,0);
  return d.getTime() - 30 * 86400000;
};
window.hpImSaisonZeitraum = function(ts) { return ts != null && ts >= window.hpSaisonVonTs(); };
window.hpMilchDerSaison = function() {
  const von = window.hpSaisonVonTs();
  const alle = window.milchEintraege || {};
  if(von === -Infinity) return alle;
  const out = {};
  for(const k in alle) { const e = alle[k]; if(e && e.datum >= von) out[k] = e; }
  return out;
};

// ── Neue Rechenregeln (v54.22+) nur für laufende/neue Saisons ─────────────────
// Abgeschlossene Saisons VOR dem 23.09.2026 behalten die alte Rechnung (Abrechnung
// evtl. schon erfolgt) — außer Admin setzt saison/phantomFixRueckwirkend = true.
window.hpNeueRegelnAktiv = function() {
  const s = window.saisonInfo || {};
  const ende = s.saisonEndeDatum || null;
  return !ende || ende >= new Date('2026-09-23T00:00:00').getTime() || s.phantomFixRueckwirkend === true;
};
// ── Wartezeit-Beginn (v54.25): behandelt wird NACH dem Melken ─────────────────
// "morgens" → Morgenmilch des Behandlungstags zählt noch, verworfen ab Abendmelkung.
// "abends"  → Abendmilch zählt noch, verworfen ab nächster Morgenmelkung.
window.hpWzStartTs = function(b) {
  if(!b || !b.datum) return null;
  if(!window.hpNeueRegelnAktiv()) return b.datum;
  const d0 = new Date(b.datum); d0.setHours(0,0,0,0);
  return d0.getTime() + (b.behandlungZeit === 'abend' ? 20 : 8) * 3600000;
};

window.computeCarryForwardGesamt = function(kueheIdsFilter) {
  const _mW = window.milchWert || function(v){ return typeof v === 'number' ? v : (v && v.wert != null ? parseFloat(v.wert) || 0 : parseFloat(v) || 0); };
  const kuehe = window.kuehe || {};
  const ids = kueheIdsFilter
    ? (kueheIdsFilter instanceof Set ? [...kueheIdsFilter] : [...kueheIdsFilter])
    : Object.keys(kuehe);
  const eintraege = Object.values(window.hpMilchDerSaison ? window.hpMilchDerSaison() : (window.milchEintraege || {}))
    .filter(e => e && e.datum && e.prokuh);
  if(!ids.length || !eintraege.length) return { gesamt: 0, morgen: 0, abend: 0, tage: 0, molkerei: 0, sennerei: 0, verworfen: 0 };

  // Wenn Saison offiziell abgeschlossen: nur bis Saisonende-Datum rechnen
  const saisonEndeTs = (window.saisonInfo && window.saisonInfo.saisonEndeDatum) || null;

  // Rückwirkungs-Schutz für den Phantom-Milch-Stopp (v54.22):
  // Saisons, die VOR Einführung des Fixes abgeschlossen wurden, behalten die alte Rechnung
  // (Abrechnung mit den Bauern evtl. schon erfolgt). Admin kann es bewusst einschalten:
  //   saison/phantomFixRueckwirkend = true
  const _stoppAktiv = window.hpNeueRegelnAktiv();
  const heute = new Date(); heute.setHours(23,59,59,999);
  const heuteTs = saisonEndeTs && saisonEndeTs < heute.getTime() ? saisonEndeTs : heute.getTime();
  let sumMorgen = 0, sumAbend = 0;
  let sumMolkerei = 0, sumSennerei = 0, sumVerworfen = 0;
  const tageSet = new Set();

  // Molkerei-Flag pro Termin (aggregiert): wenn IRGENDEIN Eintrag an dem Tag/Zeit
  // Molkerei-Flag hat → gilt für diesen ganzen Termin als Molkerei.
  const molkereiProTermin = {};  // { 'YYYY-MM-DD_zeit': true/false }
  eintraege.forEach(e => {
    const iso = new Date(e.datum).toISOString().slice(0,10);
    const key = iso + '_' + (e.zeit || 'morgen');
    if(!(key in molkereiProTermin)) molkereiProTermin[key] = false;
    if(e.molkerei) molkereiProTermin[key] = true;
  });

  // ── Wartezeit-Perioden pro Kuh vorberechnen ──
  // Quellen: (1) Behandlungen mit wzMilchEnde, (2) milchSperren
  // ⚠ AUSGENOMMEN: Trockenstell-Behandlungen — die beenden die Laktation,
  //   die Kuh gibt einfach keine Milch mehr (kein „Verwerfen")
  const wzPerKuh = {};   // { kuhId: [{von, bis}, ...] }
  const _behandlungen = window.behandlungen || {};
  Object.values(_behandlungen).forEach(b => {
    if(!b || !b.kuhId) return;
    const wzEnde = b.wzMilchEnde || null;
    if(!wzEnde) return;
    // Trockenstell-Behandlung ausschließen
    if(window.hpIstTrockenstellBehandlung && window.hpIstTrockenstellBehandlung(b)) return;
    // Start: nach der Melkung der ersten Behandlung (v54.25) — sonst rückrechnen aus wzMilchTage
    let wzStart = window.hpWzStartTs ? window.hpWzStartTs(b) : (b.datum || null);
    if(!wzStart && b.wzMilchTage) wzStart = wzEnde - (b.wzMilchTage) * 86400000;
    if(!wzStart || wzEnde <= wzStart) return;
    if(!wzPerKuh[b.kuhId]) wzPerKuh[b.kuhId] = [];
    wzPerKuh[b.kuhId].push({ von: wzStart, bis: wzEnde });
  });
  // Zusätzliche Milchsperren (Schritt 2: eigener Node — hier schon vorbereitet)
  const _sperren = window.milchSperren || {};
  Object.values(_sperren).forEach(s => {
    if(!s || !s.kuhId || !s.vonTs || !s.bisTs) return;
    if(s.bisTs <= s.vonTs) return;
    if(!wzPerKuh[s.kuhId]) wzPerKuh[s.kuhId] = [];
    wzPerKuh[s.kuhId].push({ von: s.vonTs, bis: s.bisTs });
  });

  // Prüft ob eine konkrete Melkzeit in einer WZ-Periode liegt.
  // Morgen-Melkung ≈ 06:00, Abend-Melkung ≈ 18:00 (heuristisch).
  // So wird korrekt behandelt: WZ endet Fr 03:00 → Fr morgens (06:00) NICHT mehr WZ.
  function _melkzeitInWZ(kid, melkTs) {
    const list = wzPerKuh[kid];
    if(!list || !list.length) return false;
    return list.some(p => melkTs >= p.von && melkTs <= p.bis);
  }

  ids.forEach(kid => {
    const morgens = [], abends = [];
    eintraege.forEach(e => {
      const val = _mW(e.prokuh[kid]);
      if(val <= 0) return;
      if((e.zeit || 'morgen') === 'abend') abends.push({ ts: e.datum, wert: val });
      else morgens.push({ ts: e.datum, wert: val });
    });
    if(morgens.length === 0 && abends.length === 0) return;
    morgens.sort((a,b) => a.ts - b.ts);
    abends.sort((a,b) => a.ts - b.ts);

    const firstKuhTs = Math.min(
      morgens.length ? morgens[0].ts : Infinity,
      abends.length ? abends[0].ts : Infinity
    );

    // ── Ende von Laktation / Alm-Aufenthalt: Carry-Forward STOPPEN (v54.19) ──
    // Trockenstellen beendet die Laktation, vorzeitiger Abtrieb den Alm-Aufenthalt.
    // Ohne diesen Stopp wurde der letzte Messwert bis heute fortgeschrieben →
    // Phantom-Milch in Saison-, Bauern- und Molkerei-Abrechnung (E2E-Test 23.09.2026).
    // Eine NEUE Messung nach dem Stopp (z.B. neue Laktation) zählt wieder normal.
    const _stopps = [];
    Object.values(_behandlungen).forEach(b => {
      if(!b || b.kuhId !== kid || !b.datum) return;
      if(!(window.hpIstTrockenstellBehandlung && window.hpIstTrockenstellBehandlung(b))) return;
      const d0 = new Date(b.datum); d0.setHours(0,0,0,0);
      // morgens trockengestellt → Morgenmelkung zählt noch; abends → ab nächstem Morgen
      _stopps.push(d0.getTime() + (b.behandlungZeit === 'abend' ? 20 : 8) * 3600000);
    });
    const _vz = kuehe[kid] && kuehe[kid].vorzeitigAbtrieb;
    if(_vz && _vz.datum) {
      const d0 = new Date(_vz.datum); d0.setHours(0,0,0,0);
      _stopps.push(d0.getTime() + 8 * 3600000); // Morgenmelkung am Abtriebstag zählt noch
    }
    const _normMelk = (ts, zeit) => { const d = new Date(ts); d.setHours(0,0,0,0); return d.getTime() + (zeit === 'abend' ? 18 : 6) * 3600000; };
    let _letzteMessung = -Infinity;
    const _istBeendet = melkTs => _stoppAktiv && _stopps.length > 0 && _stopps.some(s => s <= melkTs && s > _letzteMessung);

    const iter = new Date(firstKuhTs); iter.setHours(0,0,0,0);
    let mIdx = 0, aIdx = 0;
    let lastM = 0, lastA = 0;
    let lastMolkM = false, lastMolkA = false;
    while(iter.getTime() <= heuteTs) {
      const dayStart = new Date(iter); dayStart.setHours(0,0,0,0);
      const dayStartTs = dayStart.getTime();
      const dayEnd = new Date(iter); dayEnd.setHours(23,59,59,999);
      const dayTs = dayEnd.getTime();
      while(mIdx < morgens.length && morgens[mIdx].ts <= dayTs) {
        lastM = morgens[mIdx].wert;
        const iso = new Date(morgens[mIdx].ts).toISOString().slice(0,10);
        lastMolkM = !!molkereiProTermin[iso + '_morgen'];
        _letzteMessung = Math.max(_letzteMessung, _normMelk(morgens[mIdx].ts, 'morgen'));
        mIdx++;
      }
      while(aIdx < abends.length && abends[aIdx].ts <= dayTs) {
        lastA = abends[aIdx].wert;
        const iso = new Date(abends[aIdx].ts).toISOString().slice(0,10);
        lastMolkA = !!molkereiProTermin[iso + '_abend'];
        _letzteMessung = Math.max(_letzteMessung, _normMelk(abends[aIdx].ts, 'abend'));
        aIdx++;
      }
      // Separate Prüfung für Morgen- (06:00) und Abend-Melkzeit (18:00)
      const morgenTs = dayStartTs + 6 * 3600 * 1000;
      const abendTs  = dayStartTs + 18 * 3600 * 1000;
      const inWzM = _melkzeitInWZ(kid, morgenTs);
      const inWzA = _melkzeitInWZ(kid, abendTs);

      // MORGEN
      // Regel „neue Messung gilt" für WZ-Tage: nutze nächsten Morgen-Wert AB diesem Tag
      // Fallback wenn keine spätere Messung: letzter bekannter Wert (lastM)
      let wertM = lastM;
      if(inWzM) {
        const naechster = morgens.find(m => m.ts >= dayStartTs);
        if(naechster) wertM = naechster.wert;
      }
      if(_istBeendet(morgenTs)) wertM = 0;   // trockengestellt / vorzeitig abgetrieben
      if(wertM > 0) {
        sumMorgen += wertM;
        tageSet.add(iter.toISOString().slice(0,10) + '_m');
        if(inWzM) sumVerworfen += wertM;
        else if(lastMolkM) sumMolkerei += wertM;
        else sumSennerei += wertM;
      }
      // ABEND
      let wertA = lastA;
      if(inWzA) {
        const naechster = abends.find(a => a.ts >= dayStartTs);
        if(naechster) wertA = naechster.wert;
      }
      if(_istBeendet(abendTs)) wertA = 0;    // trockengestellt / vorzeitig abgetrieben
      if(wertA > 0) {
        sumAbend += wertA;
        tageSet.add(iter.toISOString().slice(0,10) + '_a');
        if(inWzA) sumVerworfen += wertA;
        else if(lastMolkA) sumMolkerei += wertA;
        else sumSennerei += wertA;
      }
      iter.setDate(iter.getDate() + 1);
    }
  });

  return {
    gesamt: Math.round(sumMorgen + sumAbend),
    morgen: Math.round(sumMorgen),
    abend: Math.round(sumAbend),
    molkerei: Math.round(sumMolkerei),
    sennerei: Math.round(sumSennerei),
    verworfen: Math.round(sumVerworfen),
    tage: tageSet.size
  };
};

// ══════════════════════════════════════════════════════════════════════════════
//  WARTEZEITEN & VERWORFEN pro Kuh
// ══════════════════════════════════════════════════════════════════════════════
// Liefert für eine Kuh alle WZ-Ereignisse (aus behandlungen + milchSperren) mit
// Zeitraum, Grund und rechnerisch verworfener Milchmenge.
// Regel "neue Messung gilt": pro Melkung wird der nächste Messwert nach dem Tag
// verwendet (Fallback: letzter Messwert davor).
window.computeKuhWartezeiten = function(kuhId) {
  if(!kuhId) return { ereignisse: [], total: {tage:0, verworfen:0, count:0} };
  const behandlungen = window.behandlungen || {};
  const _mW = window.milchWert || function(v){ return typeof v === 'number' ? v : (v && v.wert != null ? parseFloat(v.wert) || 0 : parseFloat(v) || 0); };
  const eintraege = Object.values(window.milchEintraege || {})
    .filter(e => e && e.datum && e.prokuh);

  // Messwerte dieser Kuh sammeln
  const morgens = [], abends = [];
  eintraege.forEach(e => {
    const val = _mW(e.prokuh[kuhId]);
    if(val <= 0) return;
    if((e.zeit || 'morgen') === 'abend') abends.push({ts: e.datum, wert: val});
    else morgens.push({ts: e.datum, wert: val});
  });
  morgens.sort((a,b) => a.ts - b.ts);
  abends.sort((a,b) => a.ts - b.ts);

  // WZ-Perioden sammeln (Behandlungen + Milchsperren)
  // ⚠ Trockenstell-Behandlungen ausschließen — die beenden die Laktation,
  //   die Kuh gibt einfach keine Milch mehr, kein „Verwerfen"
  const perioden = [];
  Object.values(behandlungen).forEach(b => {
    if(!b || b.kuhId !== kuhId || !b.wzMilchEnde) return;
    if(window.hpIstTrockenstellBehandlung && window.hpIstTrockenstellBehandlung(b)) return;
    let wzStart = window.hpWzStartTs ? window.hpWzStartTs(b) : (b.datum || null);   // v54.25: nach dem Melken
    if(!wzStart && b.wzMilchTage) wzStart = b.wzMilchEnde - b.wzMilchTage * 86400000;
    if(!wzStart || b.wzMilchEnde <= wzStart) return;
    perioden.push({
      von: wzStart,
      bis: b.wzMilchEnde,
      medikament: b.medikament || '',
      diagnose: b.diagnose || '',
      grund: (b.medikament || b.diagnose || 'Behandlung'),
      quelle: 'behandlung',
      tage: Math.max(1, Math.ceil((b.wzMilchEnde - wzStart) / 86400000))
    });
  });
  const _sperren = window.milchSperren || {};
  Object.values(_sperren).forEach(s => {
    if(!s || s.kuhId !== kuhId || !s.vonTs || !s.bisTs) return;
    if(s.bisTs <= s.vonTs) return;
    perioden.push({
      von: s.vonTs,
      bis: s.bisTs,
      grund: s.grund || 'Milchsperre',
      notiz: s.notiz || '',
      quelle: 'sperre',
      tage: Math.max(1, Math.ceil((s.bisTs - s.vonTs) / 86400000))
    });
  });
  perioden.sort((a,b) => a.von - b.von);

  // Verworfene Menge pro Periode berechnen
  const ereignisse = perioden.map(p => {
    let verworfenM = 0, verworfenA = 0;
    let mCount = 0, aCount = 0;
    const iter = new Date(p.von); iter.setHours(0,0,0,0);
    while(iter.getTime() <= p.bis) {
      const dayStartTs = iter.getTime();
      const morgenTs = dayStartTs + 6 * 3600 * 1000;
      const abendTs = dayStartTs + 18 * 3600 * 1000;
      if(morgenTs >= p.von && morgenTs <= p.bis) {
        const naechster = morgens.find(m => m.ts >= dayStartTs);
        let letzter = null;
        for(let i = morgens.length - 1; i >= 0; i--) { if(morgens[i].ts < dayStartTs) { letzter = morgens[i]; break; } }
        const wert = naechster ? naechster.wert : (letzter ? letzter.wert : 0);
        if(wert > 0) { verworfenM += wert; mCount++; }
      }
      if(abendTs >= p.von && abendTs <= p.bis) {
        const naechster = abends.find(a => a.ts >= dayStartTs);
        let letzter = null;
        for(let i = abends.length - 1; i >= 0; i--) { if(abends[i].ts < dayStartTs) { letzter = abends[i]; break; } }
        const wert = naechster ? naechster.wert : (letzter ? letzter.wert : 0);
        if(wert > 0) { verworfenA += wert; aCount++; }
      }
      iter.setDate(iter.getDate() + 1);
    }
    return {
      ...p,
      verworfen: Math.round(verworfenM + verworfenA),
      verworfenM: Math.round(verworfenM),
      verworfenA: Math.round(verworfenA),
      melkungen: mCount + aCount,
      // Vorläufig = keine Messung nach WZ-Ende gefunden
      vorlaeufig: (() => {
        const nachWZ_M = morgens.find(m => m.ts >= p.bis);
        const nachWZ_A = abends.find(a => a.ts >= p.bis);
        return !(nachWZ_M && nachWZ_A);
      })()
    };
  });

  const total = ereignisse.reduce((acc, e) => {
    acc.tage += e.tage;
    acc.verworfen += e.verworfen;
    acc.count += 1;
    return acc;
  }, {tage:0, verworfen:0, count:0});

  return { ereignisse, total };
};

// ══════════════════════════════════════════════════════════════════════════════
//  REALISTISCHE MILCH-PROGNOSE (Laktationskurve-basiert)
// ══════════════════════════════════════════════════════════════════════════════
// Reine lineare Regression ist bei fallenden Kurven katastrophal (führt zu 0L).
// Diese Funktion:
//   1. Berechnet Roh-Trend via Linreg
//   2. CAPT den Slope: max -1% der Baseline pro Tag (aggressive Laktationskurve)
//                     max +0.5% pro Tag (Kühe steigern nicht crazy)
//   3. Floor bei 40% der Baseline (unter dieser Grenze wird Kuh trockengestellt)
// data: Array von {d: timestamp, l: liter} sortiert chronologisch
window.calcRealisticPrognose = function(data, days) {
  days = days || 30;
  const empty = { points: [], rawSlope: 0, cappedSlope: 0, baseline: 0, val14: 0, val30: 0, wasCapped: false };
  if(!data || data.length < 3) return empty;

  const n = data.length;
  // Lineare Regression für Roh-Trend
  let sumX=0, sumY=0, sumXY=0, sumX2=0;
  data.forEach((d,i) => { sumX+=i; sumY+=d.l; sumXY+=i*d.l; sumX2+=i*i; });
  const denom = n*sumX2 - sumX*sumX;
  const rawSlope = denom !== 0 ? (n*sumXY - sumX*sumY) / denom : 0;

  // Baseline = Ø der letzten min(5, n) Werte (aktueller Stand)
  const lastN = Math.min(n, 5);
  const last = data.slice(-lastN);
  const baseline = last.reduce((s,d) => s + d.l, 0) / lastN;
  if(baseline <= 0) return empty;

  // Slope-CAP: realistische Laktationskurve
  const maxDecline  = -baseline * 0.01;   // max 1%/Tag Rückgang
  const maxIncrease =  baseline * 0.005;  // max 0.5%/Tag Zuwachs
  const cappedSlope = Math.min(Math.max(rawSlope, maxDecline), maxIncrease);

  // Floor: nie unter 40% der Baseline (darunter ist Kuh trocken)
  const minValue = baseline * 0.4;

  const lastDay = data[n-1].d || Date.now();
  const startVal = data[n-1].l;
  const points = [];
  const ms86400 = 86400000;
  for(let j=1; j<=days; j++) {
    const wert = Math.max(minValue, Math.round((startVal + cappedSlope * j) * 10) / 10);
    points.push({ d: lastDay + j*ms86400, l: wert, istPrognose: true });
  }

  return {
    points,
    rawSlope,
    cappedSlope,
    baseline: Math.round(baseline*10)/10,
    val14: points[13] ? points[13].l : 0,
    val30: points[29] ? points[29].l : 0,
    wasCapped: Math.abs(rawSlope - cappedSlope) > 0.01
  };
};

// Initial: aus localStorage laden falls vorhanden (das sind die letzten Firebase-Daten)
kuehe = _hpLoadCache('kuehe') || {};
behandlungen = _hpLoadCache('behandlungen') || {};
besamungen = _hpLoadCache('besamungen') || {};
milchEintraege = _hpLoadCache('milchEintraege') || {};
weideTage = _hpLoadCache('weideTage') || {};
weiden = _hpLoadCache('weiden') || {};
bauern = _hpLoadCache('bauern') || {};
saisonInfo = _hpLoadCache('saisonInfo'); window.saisonInfo = saisonInfo;
gruppen = _hpLoadCache('gruppen') || {};
kraftfutter = _hpLoadCache('kraftfutter') || {};
milchSperren = _hpLoadCache('milchSperren') || {}; window.milchSperren = milchSperren;
sennereiProduktion = _hpLoadCache('sennereiProduktion') || {}; window.sennereiProduktion = sennereiProduktion;
sennereiPreisliste = _hpLoadCache('sennereiPreisliste') || {}; window.sennereiPreisliste = sennereiPreisliste;
sennereiVerkaeufe = _hpLoadCache('sennereiVerkaeufe') || {}; window.sennereiVerkaeufe = sennereiVerkaeufe;
schalmtest = _hpLoadCache('schalmtest') || {};
zellzahl = _hpLoadCache('zellzahl') || {};

// Auf window spiegeln — damit IIFE-Module (app-milch-v2.js) darauf zugreifen können
window.kuehe = kuehe; window.behandlungen = behandlungen; window.besamungen = besamungen;
window.milchEintraege = milchEintraege; window.bauern = bauern; window.gruppen = gruppen;
window.schalmtest = schalmtest; window.zellzahl = zellzahl;
let kalenderTermine={};   // manuelle Kalendertermine
let traenkeLog={};         // Tränke/Wasser-Protokoll
let saisonArchiv={};       // Saisonvergleich-Archivdaten
let stallplan={};          // Stallplan: {stallId: {name, reihen, spalten, boxen: {boxId: kuhId}}}
let klauenpflege={};       // Klauenpflege-Protokoll pro Kuh
let _editStore = {};
let _chatName=localStorage.getItem('chatName')||'';
let currentView='dashboard', editId=null;
window.currentView = currentView;  // Initial auch auf window damit IIFE-Module Zugriff haben
let _kalbungIds={};

// ══════════════════════════════════════════════════════════════════════════════
//  INIT
// ══════════════════════════════════════════════════════════════════════════════
function initApp() {
  // Apply role permissions to visible modules
  applyRoleToModules();
  // Sofort rendern ohne Firebase
  render();
  
  // Firebase muss initialisiert sein
  if(!db && typeof firebase !== 'undefined' && firebase.apps.length) {
    try { db = firebase.database(); db_instance = db; } catch(e) {}
  }
  if(!db) {
    console.warn('initApp: db not ready, retrying in 500ms');
    setTimeout(initApp, 500);
    return;
  }

  onValue(ref(db,'kuehe'),        s=>{ kuehe=s.val()||{};          window.kuehe=kuehe; _hpSaveCache('kuehe',kuehe); render(); checkWartezeiten(); });
  onValue(ref(db,'behandlungen'), s=>{ behandlungen=s.val()||{};   window.behandlungen=behandlungen; _hpSaveCache('behandlungen',behandlungen); render(); checkWartezeiten(); });
  onValue(ref(db,'besamungen'),   s=>{ besamungen=s.val()||{};     window.besamungen=besamungen; _hpSaveCache('besamungen',besamungen); render(); });
  onValue(ref(db,'zaehlung'),     s=>{ zaehlSession=s.val();       render(); });
  onValue(ref(db,'milch'),        s=>{ milchEintraege=s.val()||{}; window.milchEintraege=milchEintraege; _hpSaveCache('milchEintraege',milchEintraege); render(); });
  onValue(ref(db,'schalmtest'),   s=>{ schalmtest=s.val()||{}; window.schalmtest=schalmtest; _hpSaveCache('schalmtest',schalmtest); render(); });
  onValue(ref(db,'zellzahl'),     s=>{ zellzahl=s.val()||{}; window.zellzahl=zellzahl; _hpSaveCache('zellzahl',zellzahl); render(); });
  onValue(ref(db,'weideTage'),    s=>{ weideTage=s.val()||{};      _hpSaveCache('weideTage',weideTage); render(); });
  onValue(ref(db,'weiden'),       s=>{ weiden=s.val()||{};         _hpSaveCache('weiden',weiden); render(); });
  onValue(ref(db,'bauern'),       s=>{ bauern=s.val()||{}; window.bauern=bauern; _hpSaveCache('bauern',bauern); render(); });
  onValue(ref(db,'saison'),       s=>{ saisonInfo=s.val(); window.saisonInfo=saisonInfo; _hpSaveCache('saisonInfo',saisonInfo); render(); });
  onValue(ref(db,'journal'),      s=>{ journal=s.val()||{};        render(); });
  onValue(ref(db,'kontakte'),     s=>{ kontakte=s.val()||{};       render(); });
  onValue(ref(db,'gruppen'),       s=>{ gruppen=s.val()||{}; window.gruppen=gruppen; _hpSaveCache('gruppen',gruppen); render(); });
  onValue(ref(db,'fotos'),         s=>{ fotos=s.val()||{};          render(); });
  onValue(ref(db,'chat'),           s=>{ chatNachrichten=s.val()||{}; renderChat(); });
  onValue(ref(db,'kraftfutter'),    s=>{ kraftfutter=s.val()||{}; _hpSaveCache('kraftfutter',kraftfutter); render(); });
  onValue(ref(db,'milchSperren'),   s=>{ milchSperren=s.val()||{}; window.milchSperren=milchSperren; _hpSaveCache('milchSperren',milchSperren); render(); });
  onValue(ref(db,'sennerei/produktion'), s=>{ sennereiProduktion=s.val()||{}; window.sennereiProduktion=sennereiProduktion; _hpSaveCache('sennereiProduktion',sennereiProduktion); render(); });
  onValue(ref(db,'sennerei/preisliste'), s=>{ sennereiPreisliste=s.val()||{}; window.sennereiPreisliste=sennereiPreisliste; _hpSaveCache('sennereiPreisliste',sennereiPreisliste); render(); });
  onValue(ref(db,'sennerei/verkaeufe'),  s=>{ sennereiVerkaeufe=s.val()||{}; window.sennereiVerkaeufe=sennereiVerkaeufe; _hpSaveCache('sennereiVerkaeufe',sennereiVerkaeufe); render(); });
  onValue(ref(db,'zaehlVerlauf'),   s=>{ zaehlVerlauf=s.val()||{};   render(); });
  onValue(ref(db,'kalenderTermine'),s=>{ kalenderTermine=s.val()||{}; render(); });
  onValue(ref(db,'traenkeLog'),     s=>{ traenkeLog=s.val()||{};      render(); });
  onValue(ref(db,'saisonArchiv'),   s=>{ saisonArchiv=s.val()||{};    render(); });
  onValue(ref(db,'stallplan'),      s=>{ stallplan=s.val()||{};        render(); });
  onValue(ref(db,'kfLieferungen'), s=>{ window._kfLieferungen=s.val()||{}; render(); });
  onValue(ref(db,'wartung'),       s=>{ window._wartungData=s.val()||{};   render(); });
  onValue(ref(db,'lager'),         s=>{ window._lagerData=s.val()||{};     render(); });
  onValue(ref(db,'aufgaben'),      s=>{ window._aufgabenData=s.val()||{};  render(); });
  onValue(ref(db,'klauenpflege'), s=>{ klauenpflege=s.val()||{};           render(); });

  // Stallplan-Listener (war früher Top-Level → crashte das Skript)
  if(typeof window._spRegisterStallplanListener === 'function') {
    window._spRegisterStallplanListener();
  }

  registerSW();
  requestNotificationPermission();
  setInterval(checkWartezeiten, 3600000);
  renderNav();
}

// ══════════════════════════════════════════════════════════════════════════════
//  FORCE-REFRESH aller Firebase-Daten bei App-Öffnen / Vordergrund-Wechsel
//  Nutzt goOffline()/goOnline() → alle onValue-Listener bekommen frische Server-Daten
// ══════════════════════════════════════════════════════════════════════════════
window._lastForceRefresh = 0;
window.forceRefreshAllData = function(reason) {
  const now = Date.now();
  // Rate-Limit: max alle 10s (verhindert Ratter bei Tab-Wechsel-Bursts)
  if(now - window._lastForceRefresh < 10000) return;
  window._lastForceRefresh = now;

  if(typeof firebase === 'undefined' || !firebase.database) return;
  console.log('[App] Force-Refresh alle Daten (' + (reason||'?') + ')');
  try {
    // Firebase Socket-Reconnect → alle onValue-Listener re-fetchen vom Server
    firebase.database().goOffline();
    setTimeout(() => {
      try { firebase.database().goOnline(); } catch(e) {}
      // Extra: Milch-Poll (REST-basiert, bypasst SDK-Cache) für 100% Aktualität
      setTimeout(() => {
        try { if(window.milchPollNow) window.milchPollNow(); } catch(e) {}
        try { if(window.sennereiInvalidateCache) window.sennereiInvalidateCache(); } catch(e) {}
        try { if(typeof render === 'function') render(); } catch(e) {}
      }, 1200);
    }, 200);
  } catch(e) { console.warn('[App] Force-Refresh:', e); }
};

// Trigger 1: App-Load (nach kurzer Wartezeit damit Auth ready)
window.addEventListener('load', () => {
  setTimeout(() => window.forceRefreshAllData('load'), 2500);
});

// Trigger 2: Vordergrund-Wechsel (aus Hintergrund zurück)
document.addEventListener('visibilitychange', () => {
  if(document.visibilityState === 'visible') {
    window.forceRefreshAllData('foreground');
  }
});

// Trigger 3: window focus (Tab-Wechsel im Browser)
window.addEventListener('focus', () => {
  window.forceRefreshAllData('focus');
});

// Trigger 4: Online-werden nach offline
window.addEventListener('online', () => {
  setTimeout(() => window.forceRefreshAllData('online'), 800);
});

// ══════════════════════════════════════════════════════════════════════════════
//  NAVIGATION
// ══════════════════════════════════════════════════════════════════════════════
window.navigate = function(view) {
  if(view==='chat') markChatRead();
  currentView=view; editId=null; _kalbungIds={};
  window.currentView = view;  // Auch auf window setzen — IIFE-Module (app-milch-v2.js) brauchen das
  document.getElementById('mehr-menu').style.display='none';
  render();
  try{renderNav();}catch(e){}
  // Sync-Banner nur auf Milch-Views zeigen — bei Wechsel neu evaluieren
  try{ if(typeof updateSyncBanner === 'function') updateSyncBanner(); }catch(e){}
};

// ══════════════════════════════════════════════════════════════════════════════
//  RENDER ROUTER
// ══════════════════════════════════════════════════════════════════════════════
// Navigation-Richtung tracken (Phase B2)
window._lastView = null;
window._navStack = window._navStack || [];

function render() {
  const main=document.getElementById('main-content');
  if(!main) return;

  // ── KRITISCH: Wenn das Milch-Formular gerade offen ist, NIEMALS re-rendern!
  // Sonst wird das Formular zerstört, User landet auf der Startseite, und neue
  // Eingaben erzeugen Duplikate die in der Gruppen-Ansicht aufsummiert werden.
  // Stattdessen die Liste im Hintergrund einfach unverändert lassen – Auto-Save
  // schreibt eh in Firebase. ──
  // ── Re-Render blockieren solange IRGENDEIN Formular-Overlay offen ist ──
  // Sonst wird das Formular vom Live-Update zerstört und der User verliert seine Eingaben.
  // Milch-Formular: dabei zusätzlich live die Kollisions-Hinweise aktualisieren.
  const milchFormOpen = document.getElementById('milch-form-overlay');
  if(milchFormOpen && milchFormOpen.style.display === 'flex') {
    if(typeof window.updateAndereMelkerHinweise === 'function') {
      try { window.updateAndereMelkerHinweise(); } catch(e) { console.warn('updateAndereMelkerHinweise:', e); }
    }
    return;
  }
  // Milch-Erfassen-Seite: NIE RE-rendern nachdem sie einmal gerendert wurde.
  // Aber: erste Render (Wechsel von einer anderen View DORT hin) MUSS durchgehen.
  if(currentView === 'milch_erfassen' && window._lastView === 'milch_erfassen') {
    // Wir waren schon auf dieser Seite → das ist ein Re-Render von Firebase-Listener
    if(typeof window.updateAndereMelkerHinweise === 'function') {
      try { window.updateAndereMelkerHinweise(); } catch(e) {}
    }
    return;
  }
  // Alle anderen: schon eines offen → re-render blockieren.
  const anyOpenOverlay = document.querySelector('.form-overlay');
  if(anyOpenOverlay) {
    const _overlays = document.querySelectorAll('.form-overlay');
    for(const ov of _overlays) {
      if(ov.style.display === 'flex') return;
    }
  }

  // Richtung der Animation bestimmen
  // Forward = neue View auf Stack legen → slide-up + fade-in
  // Backward = wenn neue currentView eine Stufe vorher im Stack war → slide-down + fade-in
  var prev = window._lastView;
  var cur = currentView;
  var isBack = false;
  if(prev) {
    var idx = window._navStack.indexOf(cur);
    if(idx >= 0 && idx < window._navStack.length - 1) {
      // currentView ist im Stack vor der prev → wir gehen zurück
      isBack = true;
      window._navStack = window._navStack.slice(0, idx + 1);
    } else if(prev !== cur) {
      window._navStack.push(cur);
      // Stack-Begrenzung
      if(window._navStack.length > 20) window._navStack.shift();
    }
  } else {
    window._navStack = [cur];
  }
  window._lastView = cur;

  // body[data-view] setzen (Phase B3: FAB sichtbar nur auf dashboard via CSS)
  if(document.body) document.body.setAttribute('data-view', cur);

  // Out-Animation (kurz)
  main.style.transition='opacity .12s ease-out,transform .12s ease-out';
  main.style.opacity='0';
  main.style.transform = isBack ? 'translateY(-6px)' : 'translateY(10px)';

  const map = {
    dashboard:    function(){return renderDashboard();},
    herde:        function(){return renderHerde();},
    'kuh-detail': function(){return renderKuhDetail();},
    zaehlung:     function(){return renderZaehlung();},
    behandlung:   function(){return renderBehandlung();},
    reproduktion: function(){return renderBesamungModule();},
    besamung:     function(){return renderBesamungModule();},
    milch:        function(){return renderMilch();},
    milch_erfassen: function(){return renderMilchErfassen();},
    weide:        function(){return renderWeide();},
    weide_milch:  function(){return (window.renderWeideMilch||renderWeide)();},
    saison:       function(){return renderSaison();},
    bestandsbuch: function(){return renderBestandsbuch();},
    einstellungen:function(){return renderEinstellungen();},
    benutzer:     function(){return (window.renderBenutzer||renderDashboard)();},
    journal:      function(){return renderJournal();},
    alpung:       function(){return renderAlpung();},
    kontakte:     function(){return renderKontakte();},
    gruppen:      function(){return renderGruppen();},
    kontrolle:    function(){return renderKontrolle();},
    kalender:     function(){return renderKalender();},
    statistik:    function(){return renderStatistik();},
    backup:       function(){return renderBackup();},
    suche:        function(){return renderSuche();},
    chat:         function(){return renderChatPage();},
    kraftfutter:  function(){return renderKraftfutter();},
    wetter:       function(){return renderWetter();},
    kaese:        function(){return (window.renderKaese||function(){return '<div class="empty-state">Käse-Modul lädt…</div>';})();},
    sennerei:     function(){return (window.renderSennerei||function(){return '<div class="empty-state">Sennerei-Modul lädt…</div>';})();},
    sennerei_woche: function(){return (window.renderSennereiWoche||function(){return '<div class="empty-state">Sennerei-Woche lädt…</div>';})();},
    sennerei_bauer: function(){return (window.renderSennereiBauer||function(){return '<div class="empty-state">Sennerei-Bauer lädt…</div>';})();},
    sennerei_produktion: function(){return (window.renderSennereiProduktion||function(){return '<div class="empty-state">Sennerei-Produktion lädt…</div>';})();},
    sennerei_verkauf: function(){return (window.renderSennereiVerkauf||function(){return '<div class="empty-state">Sennerei-Verkauf lädt…</div>';})();},
    bauer_detail: function(){return renderBauerDetail();},
    bauern_menu:  function(){return renderBauernMenu();},
    bauern:       function(){return renderBauernMenu();},
    saisonvergleich: function(){return renderSaisonvergleich();},
    traenke:      function(){return renderTraenke();},
    stallplan:    function(){return renderStallplan();},
    qrscanner:    function(){return renderQRScanner();},
    wartung:      function(){return renderWartung();},
    lager:        function(){return renderLager();},
    aufgaben:     function(){return renderAufgaben();},
    milchqualitaet: function(){return renderMilchqualitaet();},
    darstellung:  function(){return renderDarstellung();},
    spiel:        function(){return renderSpiel();},
    datencheck:   function(){return (window.renderDatenCheck||renderDashboard)();},
    papierkorb:   function(){return (window.renderPapierkorb||renderDashboard)();},
    wiederherstellung: function(){return (window.renderWiederherstellung||renderDashboard)();},
  };
  main.innerHTML = (map[currentView]||renderDashboard)();
  attachListeners();

  // Bottom-Sheets nach jedem Render markieren (Phase B4)
  if(typeof window.applyBottomSheets === 'function') window.applyBottomSheets();

  // After-render hooks
  requestAnimationFrame(function(){
    // Scroll-Position der Herde wiederherstellen wenn von Kuh-Detail zurück
    if(currentView==='herde' && typeof window._herdeScroll === 'number') {
      var mainEl = document.getElementById('main-content');
      if(mainEl) mainEl.scrollTop = window._herdeScroll;
      window._herdeScroll = null;
    }
    // Swipe-Handler für Kuh-Detail einrichten (zwischen Kühen blättern)
    if(currentView==='kuh-detail' && typeof window.attachKuhDetailSwipe === 'function') {
      window.attachKuhDetailSwipe();
    }
    // Milch Saison Charts (Tagesmilch + Morgens + Abends)
    if(currentView==='milch') {
      var mcT=document.getElementById('milch-saison-canvas-tag');
      if(mcT && typeof drawMilchSaisonChart === 'function') drawMilchSaisonChart(mcT, 'tag');
      var mcM=document.getElementById('milch-saison-canvas-morgens');
      if(mcM && typeof drawMilchSaisonChart === 'function') drawMilchSaisonChart(mcM, 'morgen');
      var mcA=document.getElementById('milch-saison-canvas-abends');
      if(mcA && typeof drawMilchSaisonChart === 'function') drawMilchSaisonChart(mcA, 'abend');
    }
    // Kuh Detail Chart
    if(currentView==='kuh-detail' && window._kdChartData) {
      setTimeout(window.drawKdChart, 120);
    }
    // Fieberkurve zeichnen wenn Canvas vorhanden
    if(typeof window.drawFieberChart === 'function') {
      setTimeout(window.drawFieberChart, 80);
    }
    // Stallplan Kuh-Animation
    if(currentView==='stallplan' && typeof window.spStartAnimation === 'function') {
      var aktivStall = window._aktivStall || Object.keys(stallplan)[0] || null;
      if(aktivStall) setTimeout(function(){ window.spStartAnimation(aktivStall); }, 200);
    }
  });
  
  // In-Animation: doppelter rAF damit der Browser den Initial-State garantiert anwendet (Phase B2)
  requestAnimationFrame(function(){
    requestAnimationFrame(function(){
      main.style.transition='opacity .22s cubic-bezier(.2,.8,.2,1),transform .22s cubic-bezier(.2,.8,.2,1)';
      main.style.opacity='1';
      main.style.transform='translateY(0)';
      setTimeout(function(){ main.style.transition=''; }, 250);
    });
  });
}

// ══════════════════════════════════════════════════════════════
//  MILCH SAISON CHART (Canvas)
// ══════════════════════════════════════════════════════════════
// Helper: gesamt für einen Eintrag berechnen (v2-Einträge haben kein gesamt-Feld, nur prokuh)
window.milchEintragGesamt = function(e) {
  if(!e) return 0;
  if(typeof e.gesamt === 'number' && e.gesamt > 0) return e.gesamt;
  if(!e.prokuh) return e.gesamt || 0;
  var mW = window.milchWert || function(v){ return typeof v === 'number' ? v : (v && v.wert != null ? parseFloat(v.wert) || 0 : parseFloat(v) || 0); };
  var sum = 0;
  Object.values(e.prokuh).forEach(function(v){ sum += mW(v); });
  return sum;
};

// ── Tagesmilch-Pairing: Abend + nächst folgender Morgen ──
// optKuhId: wenn gesetzt, nur Werte dieser einen Kuh berücksichtigen
// Helfer: Aggregiere alle Milch-Einträge pro (Tag+Zeit) mit Deduplizierung per Kuh (letzter ts gewinnt)
// Damit werden Doppelzählungen vermieden wenn Legacy random-key + v2 deterministic key für denselben Termin existieren.
window._milchAggPerTagZeit = function(optKuhId) {
  var mW = window.milchWert || function(v){ return typeof v === 'number' ? v : (v && v.wert != null ? parseFloat(v.wert) || 0 : parseFloat(v) || 0); };
  var map = {};  // key: iso_zeit → { tag, zeit, datum, prokuh: {kuhId: {wert, ts}} }
  Object.values(milchEintraege || {}).forEach(function(e) {
    if(!e || !e.datum) return;
    var iso = new Date(e.datum).toISOString().slice(0,10);
    var zeit = e.zeit || 'morgen';
    var key = iso + '_' + zeit;
    if(!map[key]) map[key] = { tag: iso, zeit: zeit, datum: e.datum, prokuh: {} };
    var meta = e.meta || {};
    if(e.prokuh) {
      Object.entries(e.prokuh).forEach(function(kv) {
        var kuhId = kv[0], val = kv[1];
        if(optKuhId && kuhId !== optKuhId) return;
        var w = mW(val);
        if(w <= 0) return;
        var ts = 0;
        if(meta[kuhId] && meta[kuhId].ts) ts = meta[kuhId].ts;
        else if(typeof val === 'object' && val && val.ts) ts = val.ts;
        else ts = e.lastUpdate || e.createdAt || e.datum || 0;
        var existing = map[key].prokuh[kuhId];
        // Letzter ts gewinnt (dedup zwischen Legacy und v2 Einträgen desselben Termins)
        if(!existing || ts > existing.ts) {
          map[key].prokuh[kuhId] = { wert: w, ts: ts };
        }
      });
    }
  });
  // Gesamt pro Termin aus deduped prokuh berechnen
  Object.keys(map).forEach(function(key){
    var sum = 0;
    Object.values(map[key].prokuh).forEach(function(v){ sum += v.wert; });
    map[key].gesamt = Math.round(sum * 10) / 10;
  });
  return map;
};

window.computeMilchTagesPairs = function(optKuhId) {
  var perTagZeit = window._milchAggPerTagZeit(optKuhId);
  // Chronologisch sortieren (bei gleichem Datum: Morgen VOR Abend)
  var entries = Object.values(perTagZeit)
    .filter(function(x){ return x.gesamt > 0; })
    .sort(function(a,b){
      if(a.datum !== b.datum) return a.datum - b.datum;
      return a.zeit === 'morgen' ? -1 : 1;
    });
  // ── Pass 1: Chronologisch — paare jeden Morgen mit dem VORIGEN unpaired Abend
  var pairs = [];
  var pendingAbend = null;
  var used = {};  // Set von entry-keys die schon gepaart sind
  entries.forEach(function(e) {
    var key = e.tag + '_' + e.zeit;
    if(e.zeit === 'abend') {
      pendingAbend = e;
    } else if(e.zeit === 'morgen' && pendingAbend) {
      var diffTage = Math.round((e.datum - pendingAbend.datum) / 86400000);
      pairs.push({
        abendTag: pendingAbend.tag,
        morgenTag: e.tag,
        abendDatum: pendingAbend.datum,
        morgenDatum: e.datum,
        abendL: Math.round(pendingAbend.gesamt * 10) / 10,
        morgenL: Math.round(e.gesamt * 10) / 10,
        gesamt: Math.round((pendingAbend.gesamt + e.gesamt) * 10) / 10,
        datum: pendingAbend.datum + (e.datum - pendingAbend.datum) / 2,
        diffTage: diffTage
      });
      used[pendingAbend.tag + '_abend'] = true;
      used[key] = true;
      pendingAbend = null;
    }
  });
  // ── Pass 2: Für unpaired Termine — wenn Morgen UND Abend am gleichen Tag beide unpaired,
  // paare sie als „gleicher Tag" (nützlich für den letzten Tag der Saison bevor der nächste Morgen kommt)
  var byTag = {};
  entries.forEach(function(e){ if(!byTag[e.tag]) byTag[e.tag] = {}; byTag[e.tag][e.zeit] = e; });
  Object.keys(byTag).forEach(function(tag){
    var t = byTag[tag];
    var mKey = tag + '_morgen', aKey = tag + '_abend';
    if(t.morgen && t.abend && !used[mKey] && !used[aKey]) {
      pairs.push({
        abendTag: tag,
        morgenTag: tag,
        abendDatum: t.abend.datum,
        morgenDatum: t.morgen.datum,
        abendL: Math.round(t.abend.gesamt * 10) / 10,
        morgenL: Math.round(t.morgen.gesamt * 10) / 10,
        gesamt: Math.round((t.abend.gesamt + t.morgen.gesamt) * 10) / 10,
        datum: t.morgen.datum,  // Kalendertag-Datum
        diffTage: 0,
        sameDay: true
      });
      used[mKey] = true;
      used[aKey] = true;
    }
  });
  // Sortiere final nach Datum
  pairs.sort(function(a,b){ return a.datum - b.datum; });
  return pairs;
};

// Letzte Tagesmilch für eine Kuh
window.getLetzteTagesmilch = function(kuhId) {
  var pairs = window.computeMilchTagesPairs(kuhId);
  if(!pairs.length) return null;
  return pairs[pairs.length - 1];
};

window.drawMilchSaisonChart = function(canvas, zeitFilter) {
  if(!canvas) return;
  var tage={};
  // zeitFilter: 'morgen' | 'abend' | 'tag' (Tagesmilch) | null
  // Nutzt deduplizierte Aggregation um Doppelzählungen zwischen Legacy und v2-Einträgen zu vermeiden
  var _milchDedupAgg = null;
  if(zeitFilter === 'morgen' || zeitFilter === 'abend' || !zeitFilter) {
    _milchDedupAgg = window._milchAggPerTagZeit();
  }
  if(zeitFilter === 'tag') {
    // Tagesmilch = jeder Abend + der nächst folgende Morgen (auch wenn mehrere Tage dazwischen)
    var pairs = window.computeMilchTagesPairs();
    pairs.forEach(function(p){
      // Key = Abend-Datum, damit Sortierung stimmt und Datum-Label sinnvoll ist
      tage[p.abendTag] = p.gesamt;
    });
  } else {
    // Deduplizierte Aggregation nutzen — verhindert Doppelzählung bei Legacy + v2-Einträgen desselben Termins
    Object.values(_milchDedupAgg || {}).forEach(function(agg){
      if(!agg) return;
      if(zeitFilter && agg.zeit !== zeitFilter) return;
      if(agg.gesamt > 0) tage[agg.tag] = agg.gesamt;
    });
  }
  var data=Object.entries(tage).sort(function(a,b){return a[0].localeCompare(b[0]);})
    .map(function(d){return {d:new Date(d[0]+'T12:00').getTime(), l:Math.round(d[1]*10)/10};});
  if(data.length<2){canvas.style.display='none';return;}

  // Schicht-spezifische Farben (Morgens = blau, Abends = orange, Tagesmilch = gold)
  var farbeHaupt, farbeAreaHi, farbeAreaLo, farbeMarker;
  if(zeitFilter === 'abend') {
    farbeHaupt   = '#e67e22';
    farbeAreaHi  = 'rgba(230,126,34,.30)';
    farbeAreaLo  = 'rgba(230,126,34,.02)';
    farbeMarker  = 'rgba(230,126,34,.25)';
  } else if(zeitFilter === 'tag') {
    farbeHaupt   = '#d4a84b';
    farbeAreaHi  = 'rgba(212,168,75,.30)';
    farbeAreaLo  = 'rgba(212,168,75,.02)';
    farbeMarker  = 'rgba(212,168,75,.25)';
  } else {
    farbeHaupt   = '#7acbff';
    farbeAreaHi  = 'rgba(122,203,255,.30)';
    farbeAreaLo  = 'rgba(122,203,255,.02)';
    farbeMarker  = 'rgba(122,203,255,.25)';
  }

  // ── REALISTISCHE Prognose (Laktationskurve-basiert, nicht reine lineare Regression) ──
  var zeigPrognose = window._milchPrognoseSaison;
  var prognosePunkte = [];
  var proVal14 = 0, proVal30 = 0;
  if(zeigPrognose && data.length >= 3) {
    var progResult = window.calcRealisticPrognose(data, 30);
    prognosePunkte = progResult.points;
    proVal14 = progResult.val14;
    proVal30 = progResult.val30;
    var trend = progResult.cappedSlope > 0.1 ? '📈 Steigend' : progResult.cappedSlope < -0.1 ? '📉 Sinkend' : '➡ Stabil';
    var capNote = progResult.wasCapped ? ' <span style="color:#e67e22" title="Der Roh-Trend war zu extrem — auf realistische Laktationskurve begrenzt">⚠ begrenzt</span>' : '';
    setTimeout(function(){
      var el = document.getElementById('milch-prognose-werte');
      if(el) el.innerHTML =
        'In 14 Tagen: <b style="color:var(--gold)">~'+proVal14+'L/Tag</b> · '+
        'In 30 Tagen: <b style="color:var(--gold)">~'+proVal30+'L/Tag</b> · '+
        'Trend: <b>'+trend+'</b>' + capNote + '<br>'+
        '<span style="font-size:.65rem;color:var(--text3)">Baseline: '+Math.round(progResult.baseline)+'L · max ±1%/Tag (Laktationskurve) · Floor: '+Math.round(progResult.baseline*0.4)+'L</span>';
    }, 50);
  }

  var allData = zeigPrognose ? data.concat(prognosePunkte) : data;
  var ctx=canvas.getContext('2d');
  var dpr=window.devicePixelRatio||1;
  var W=canvas.offsetWidth, H=130;
  canvas.width=W*dpr; canvas.height=H*dpr;
  ctx.scale(dpr,dpr);
  var pad={t:14,r:8,b:8,l:32};
  var gW=W-pad.l-pad.r, gH=H-pad.t-pad.b;
  var maxV=Math.max.apply(null,allData.map(function(d){return d.l;}));
  var minV=0; var range=maxV-minV||1;
  var totalPts=allData.length;

  var pts=data.map(function(d,i){return {
    x:pad.l+i*(gW/(totalPts-1)),
    y:pad.t+gH-((d.l-minV)/range)*gH,
    l:d.l, d:d.d, istPrognose:false
  };});

  var progPts = prognosePunkte.map(function(d,j){return {
    x:pad.l+(data.length+j)*(gW/(totalPts-1)),
    y:pad.t+gH-((d.l-minV)/range)*gH,
    l:d.l, d:d.d, istPrognose:true
  };});

  // Grid
  [0.33,0.66,1].forEach(function(f){
    var y=pad.t+gH*(1-f);
    ctx.strokeStyle='rgba(255,255,255,.05)'; ctx.lineWidth=1;
    ctx.beginPath(); ctx.moveTo(pad.l,y); ctx.lineTo(pad.l+gW,y); ctx.stroke();
    ctx.fillStyle='rgba(255,255,255,.25)'; ctx.font='9px sans-serif'; ctx.textAlign='right';
    ctx.fillText(Math.round(minV+range*f)+'L', pad.l-3, y+3);
  });

  // Area (nur Ist-Daten) – Farbe je nach Schicht
  var g=ctx.createLinearGradient(0,pad.t,0,pad.t+gH);
  g.addColorStop(0, farbeAreaHi); g.addColorStop(1, farbeAreaLo);
  ctx.beginPath(); ctx.moveTo(pts[0].x,pad.t+gH);
  pts.forEach(function(p){ctx.lineTo(p.x,p.y);}); ctx.lineTo(pts[pts.length-1].x,pad.t+gH);
  ctx.closePath(); ctx.fillStyle=g; ctx.fill();

  // Ist-Linie
  ctx.beginPath();
  pts.forEach(function(p,i){if(i===0)ctx.moveTo(p.x,p.y);else ctx.lineTo(p.x,p.y);});
  ctx.strokeStyle=farbeHaupt; ctx.lineWidth=2; ctx.lineJoin='round'; ctx.lineCap='round'; ctx.stroke();

  // Prognose-Linie (gestrichelt, gold)
  if(zeigPrognose && progPts.length) {
    var lastIst=pts[pts.length-1];
    ctx.beginPath();
    ctx.moveTo(lastIst.x,lastIst.y);
    progPts.forEach(function(p){ctx.lineTo(p.x,p.y);});
    ctx.strokeStyle='rgba(212,168,75,.8)'; ctx.lineWidth=2;
    ctx.setLineDash([5,4]); ctx.stroke(); ctx.setLineDash([]);

    // Prognose-Endpunkt
    var ep=progPts[progPts.length-1];
    ctx.beginPath(); ctx.arc(ep.x,ep.y,4,0,Math.PI*2);
    ctx.fillStyle='rgba(212,168,75,.4)'; ctx.fill();
    ctx.beginPath(); ctx.arc(ep.x,ep.y,2.5,0,Math.PI*2);
    ctx.fillStyle='#d4a84b'; ctx.fill();

    // Trennlinie Ist/Prognose
    ctx.strokeStyle='rgba(212,168,75,.3)'; ctx.lineWidth=1;
    ctx.setLineDash([2,3]);
    ctx.beginPath(); ctx.moveTo(lastIst.x,pad.t); ctx.lineTo(lastIst.x,pad.t+gH); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle='rgba(212,168,75,.7)'; ctx.font='bold 8px sans-serif'; ctx.textAlign='center';
    ctx.fillText('Prognose →', lastIst.x+gW*0.15, pad.t+8);
  }

  // Alle Datenpunkte als sichtbare Dots
  pts.forEach(function(p, i){
    var istLetzter = i === pts.length-1;
    ctx.beginPath(); ctx.arc(p.x, p.y, istLetzter ? 6 : 4, 0, Math.PI*2);
    ctx.fillStyle = farbeMarker; ctx.fill();
    ctx.beginPath(); ctx.arc(p.x, p.y, istLetzter ? 4 : 2.5, 0, Math.PI*2);
    ctx.fillStyle = farbeHaupt; ctx.fill();
    ctx.beginPath(); ctx.arc(p.x-.7, p.y-.7, istLetzter ? 1.2 : .9, 0, Math.PI*2);
    ctx.fillStyle = 'rgba(255,255,255,.6)'; ctx.fill();
  });

  // Touch-Tooltip
  var allPts = pts.concat(progPts);
  if(!canvas._milchTouch) {
    canvas._milchTouch=true;
    var showSaisonTooltip = function(clientX) {
      var rect=canvas.getBoundingClientRect();
      var tx=(clientX-rect.left)*(W/rect.width);
      var closest=allPts[0],minD=Infinity;
      allPts.forEach(function(p){var d=Math.abs(p.x-tx);if(d<minD){minD=d;closest=p;}});
      // Chart neu zeichnen (clear via re-call)
      window.drawMilchSaisonChart(canvas, zeitFilter);
      var label=(closest.istPrognose?'~':'')+closest.l+'L · '+new Date(closest.d).toLocaleDateString('de-AT',{day:'numeric',month:'short'});
      var tw=Math.max(100,label.length*8),th=30;
      var tx2=Math.min(W-tw-4,Math.max(4,closest.x-tw/2));
      var ty=closest.y-th-10;
      if(ty<4) ty=closest.y+12;
      var tipFarbe = zeitFilter === 'abend' ? 'rgba(230,126,34,.95)' : 'rgba(122,203,255,.95)';
      ctx.fillStyle=closest.istPrognose?'rgba(212,168,75,.95)':tipFarbe;
      ctx.beginPath();
      if(ctx.roundRect)ctx.roundRect(tx2,ty,tw,th,6);else ctx.rect(tx2,ty,tw,th);
      ctx.fill();
      ctx.fillStyle=closest.istPrognose?'#0a0800':'#fff'; ctx.font='bold 14px sans-serif'; ctx.textAlign='center';
      ctx.fillText(label, tx2+tw/2, ty+th/2+5);
      // Marker am Punkt
      ctx.beginPath(); ctx.arc(closest.x, closest.y, 9, 0, Math.PI*2);
      ctx.strokeStyle = closest.istPrognose ? 'rgba(212,168,75,.8)' : farbeHaupt;
      ctx.lineWidth = 2; ctx.stroke();
    };
    canvas.addEventListener('touchstart',function(e){e.preventDefault();showSaisonTooltip(e.touches[0].clientX);},{passive:false});
    canvas.addEventListener('touchmove', function(e){e.preventDefault();showSaisonTooltip(e.touches[0].clientX);},{passive:false});
    canvas.addEventListener('mousemove', function(e){showSaisonTooltip(e.clientX);});
    canvas.addEventListener('mouseleave',function(){window.drawMilchSaisonChart(canvas, zeitFilter);});
  }
};

// ══════════════════════════════════════════════════════════════════════════════
