// ══════════════════════════════════════════════════════════════════════════════
//  SENNEREI-MODUL — Wochen-Abholungsverwaltung
//  Datenmodell: sennerei/wochen/{yyyy-Www}/bauern/{normalisierterName}/
//  Rolle "sennerei" (oder admin) hat Zugriff.
//  Phase A: Import via PDF-Upload + Wochen-Liste
//  Phase B (später): Abholung + Touch-Signatur + PDF-Export
// ══════════════════════════════════════════════════════════════════════════════
(function() {
  const VERSION = '4.4';
  window.SENNEREI_VERSION = VERSION;

  // ── Utilities ──
  // ── v54.59: Unterschriften liegen NICHT mehr in den Wochen-Daten ──────────
  // Vorher steckte jede Unterschrift als großes PNG (bis 100+ KB) zweimal in
  // sennerei/wochen/... → die Wochenliste wurde viele MB groß, lud am Handy
  // nicht mehr (Zeitüberschreitung) und blockierte das Speichern.
  // Jetzt: kleines JPEG unter sennerei/unterschriften/<woche>/<bauer>/<ts>,
  // in der Abholung steht nur noch  signiert: '<ts>'.
  const SIG_ROOT = 'sennerei/unterschriften';
  const _sigCache = {};          // { wid: { bid: { key: dataUrl } } }
  const _sigLaedt = {};
  function sigVerkleinern(canvas) {
    const maxW = 600, maxH = 600;
    const f = Math.min(1, maxW / (canvas.width || 1), maxH / (canvas.height || 1));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(canvas.width * f));
    c.height = Math.max(1, Math.round(canvas.height * f));
    const x = c.getContext('2d');
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, c.width, c.height);
    x.drawImage(canvas, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  }
  async function ladeUnterschriften(wid) {
    if(_sigCache[wid]) return _sigCache[wid];
    if(_sigLaedt[wid]) return _sigLaedt[wid];
    _sigLaedt[wid] = firebase.database().ref(SIG_ROOT + '/' + wid).once('value')
      .then(s => { _sigCache[wid] = s.val() || {}; return _sigCache[wid]; })
      .catch(e => { console.warn('[Sennerei] Unterschriften laden:', e && e.message); return {}; })
      .finally(() => { delete _sigLaedt[wid]; });
    return _sigLaedt[wid];
  }
  // Bild einer Abholung (neu: aus SIG_ROOT, alt: direkt im Eintrag)
  function sigSrc(wid, bid, a) {
    if(!a) return null;
    if(a.signaturPng) return a.signaturPng;
    if(!a.signiert) return null;
    const m = (_sigCache[wid] || {})[bid] || {};
    return m[a.signiert] || null;
  }
  function sigLetzte(wid, bid, b) {
    if(!b) return null;
    if(b.unterschriftPng) return b.unterschriftPng;
    if(b.unterschriftAusgelagert === 'letzte') return ((_sigCache[wid] || {})[bid] || {}).letzte || null;
    return null;
  }
  // Bestehende Wochen einmalig umbauen (Unterschriften auslagern) – atomar pro Woche
  let _auslagernLaeuft = null;
  async function wochenSchluessel() {
    const u = firebase.auth && firebase.auth().currentUser;
    const tok = u ? await u.getIdToken() : null;
    const base = String((firebase.app().options || {}).databaseURL || '').replace(/\/$/, '');
    const r = await fetch(base + '/sennerei/wochen.json?shallow=true' + (tok ? '&auth=' + encodeURIComponent(tok) : ''), { cache: 'no-store' });
    if(!r.ok) throw new Error('HTTP ' + r.status);
    return Object.keys((await r.json()) || {}).sort();
  }
  function auslagernUpdates(wid, w) {
    const upd = {};
    Object.entries((w && w.bauern) || {}).forEach(([bid, b]) => {
      if(!b) return;
      const base = 'sennerei/wochen/' + wid + '/bauern/' + bid;
      const abh = Object.entries(b.abholungen || {});
      abh.forEach(([idx, a]) => {
        if(!a || !a.signaturPng) return;
        const key = String(a.ts || ('i' + idx));
        upd[SIG_ROOT + '/' + wid + '/' + bid + '/' + key] = a.signaturPng;
        upd[base + '/abholungen/' + idx + '/signaturPng'] = null;
        upd[base + '/abholungen/' + idx + '/signiert'] = key;
      });
      if(b.unterschriftPng) {
        const doppelt = abh.some(([, a]) => a && a.signaturPng === b.unterschriftPng);
        if(!doppelt) upd[SIG_ROOT + '/' + wid + '/' + bid + '/letzte'] = b.unterschriftPng;
        upd[base + '/unterschriftPng'] = null;
        upd[base + '/unterschriftAusgelagert'] = doppelt ? 'abholung' : 'letzte';
      }
    });
    return upd;
  }
  function unterschriftenAuslagern() {
    if(_auslagernLaeuft) return _auslagernLaeuft;
    _auslagernLaeuft = (async () => {
      const db = firebase.database();
      const fertig = (await db.ref('sennerei/meta/unterschriftenAusgelagert').once('value')).val();
      if(fertig) return;
      const keys = await wochenSchluessel();
      for(let i = 0; i < keys.length; i++) {
        window._sennereiOptimierung = { i: i + 1, n: keys.length };
        if(window.currentView === 'sennerei' && typeof render === 'function') render();
        const w = (await Promise.race([
          db.ref('sennerei/wochen/' + keys[i]).once('value'),
          new Promise((_, rej) => setTimeout(() => rej(new Error('Zeitüberschreitung beim Optimieren')), 120000))
        ])).val();
        const upd = auslagernUpdates(keys[i], w);
        if(Object.keys(upd).length) await db.ref().update(upd);
      }
      await db.ref('sennerei/meta/unterschriftenAusgelagert').set(Date.now());
    })().finally(() => { window._sennereiOptimierung = null; _auslagernLaeuft = null; });
    return _auslagernLaeuft;
  }
  window._hpSennereiAuslagern = unterschriftenAuslagern;
  // kg-Werte: Komma erlaubt, max. 2 Nachkommastellen (z.B. 10,52)
  function kgTxt(n) {
    const x = Math.round((parseFloat(n) || 0) * 100) / 100;
    return String(x).replace('.', ',');
  }
  function kgFeld(id, wert, placeholder) {
    const v = (wert === '' || wert == null || +wert === 0) ? '' : kgTxt(wert);
    return `<input id="${id}" class="inp" type="text" inputmode="none" data-np="kg" enterkeyhint="next" autocomplete="off" value="${v}" placeholder="${placeholder == null ? '' : String(placeholder).replace('.', ',')}" oninput="hpKgEingabe(this)" style="margin-bottom:.5rem" />`;
  }
  // Nur Ziffern + EIN Komma, höchstens 2 Nachkommastellen
  window.hpKgEingabe = function(el) {
    let v = String(el.value || '').replace(/\./g, ',').replace(/[^0-9,]/g, '');
    const i = v.indexOf(',');
    if(i >= 0) v = v.slice(0, i + 1) + v.slice(i + 1).replace(/,/g, '').slice(0, 2);
    if(v !== el.value) el.value = v;
  };
  function normalisierName(s) {
    return String(s || '').toLowerCase()
      .replace(/ä/g,'ae').replace(/ö/g,'oe').replace(/ü/g,'ue').replace(/ß/g,'ss')
      .replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  }

  function isoWochenId(datum) {
    // v54.25: Woche läuft SONNTAG–SAMSTAG (wie Sennerei-Abholungsliste:
    // "Woche 38 (13.09.–19.09.)" = So–Sa). Nummer = ISO-Woche des Montags danach.
    // Format YYYY-Www (gleich wie bisher → bestehende Einträge bleiben gültig)
    const d = new Date(datum || Date.now());
    d.setHours(0,0,0,0);
    d.setDate(d.getDate() - d.getDay() + 1);   // Sonntag der Woche + 1 Tag = Montag
    // Donnerstag der aktuellen Woche (ISO 8601 Wochendef.)
    d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
    const yearStart = new Date(d.getFullYear(), 0, 4);
    const week = Math.ceil((((d - yearStart) / 86400000) + yearStart.getDay() + 1) / 7);
    return d.getFullYear() + '-W' + String(week).padStart(2, '0');
  }

  // ── PDF-Parser (via PDF.js) ──
  // Erwartet die Struktur der Sennerei-Abholungsliste.
  // Extrahiert Text mit Positionen, gruppiert nach Y-Zeilen, teilt in Spalten auf.
  async function parseSennereiPdf(file) {
    if(typeof pdfjsLib === 'undefined') {
      throw new Error('PDF.js nicht geladen. Bitte App neu laden.');
    }
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;

    // Alle Text-Items aus allen Seiten sammeln (mit y-offset pro Seite)
    const allItems = [];
    let yOffset = 0;
    for(let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent();
      textContent.items.forEach(item => {
        if(!item.str || !item.str.trim()) return;
        // transform = [scaleX, skewY, skewX, scaleY, x, y]
        const x = item.transform[4];
        const y = viewport.height - item.transform[5] + yOffset; // Y invertieren, PDF-Koord
        allItems.push({ str: item.str.trim(), x, y, w: item.width || 0 });
      });
      yOffset += viewport.height + 20; // Puffer zwischen Seiten
    }

    // Meta aus komplettem Text extrahieren (bevor wir in Zeilen aufteilen)
    const gesamtText = allItems.map(i => i.str).join(' ');
    let wocheNr = null, jahr = new Date().getFullYear(), startDatum = null, endeDatum = null;
    const wocheMatch = gesamtText.match(/Woche\s+(\d+)\s*\((\d{2}\.\d{2}\.)-\s*(\d{2}\.\d{2}\.\d{4})\)/);
    if(wocheMatch) {
      wocheNr = parseInt(wocheMatch[1]);
      jahr = parseInt(wocheMatch[3].slice(-4));
      startDatum = wocheMatch[2] + jahr;
      endeDatum = wocheMatch[3];
    }
    let maxKaese = 0, maxButter = 0;
    const maxMatch = gesamtText.match(/Neu\s+K:\s*([\d,.-]+)\s*\/\s*B:\s*([\d,.-]+)/i);
    if(maxMatch) {
      maxKaese = parseFloat(maxMatch[1].replace(',', '.')) || 0;
      maxButter = parseFloat(maxMatch[2].replace(',', '.')) || 0;
    }

    // ══════════════════════════════════════════════════════════════════════════
    // NEUER Parser-Ansatz: nutze x/y-Position von "Käse"/"Butter"-Wörtern als Anker
    // Bauer-Name = alle Text-Items links vom Produkt-Wort im y-Bereich zwischen
    // Ende des vorherigen Bauers und Ende dieses Bauers (Butter-Zeile).
    // ══════════════════════════════════════════════════════════════════════════

    // 1) Alle Käse/Butter-Anker finden
    const produktAnker = allItems
      .filter(i => /^(Käse|Butter)$/i.test(i.str))
      .sort((a,b) => a.y - b.y);

    // 2) Zu Paaren gruppieren (jeder Käse gehört mit dem folgenden Butter zusammen)
    const paare = [];
    for(let i = 0; i < produktAnker.length; i++) {
      const p = produktAnker[i];
      if(!/^Käse$/i.test(p.str)) continue;
      // Nächsten Butter finden (y-Abstand < 30 pt = gleiche Bauer-Zeile)
      const next = produktAnker.slice(i + 1).find(x => /^Butter$/i.test(x.str) && x.y - p.y > 0 && x.y - p.y < 30);
      if(next) { paare.push({ kaese: p, butter: next }); i++; }
    }
    if(paare.length === 0) throw new Error('Keine Käse/Butter-Paare gefunden — ist das die richtige PDF?');

    // 3) Produkt-Spalten-X ermitteln (durchschnittliche x-Position von Käse/Butter)
    const produktX = produktAnker.reduce((s,p) => s + p.x, 0) / produktAnker.length;

    // 3b) Spalten aus der Kopfzeile bestimmen (Mitte jeder Überschrift).
    //     Leere Zellen werden so NICHT mehr übersprungen – jeder Wert landet
    //     in der Spalte, unter deren Überschrift er steht.
    const spalten = _sennereiSpaltenAusKopf(allItems);

    // 4) Für jedes Paar: Name + Werte extrahieren
    const bauern = [];
    // Noise-Words (Header/Footer die niemals als Bauer-Name gelten dürfen)
    const NOISE_WORDS = /^(Bauer|Produkt|Verk%|Soll|Guthaben|Vorwoche|Zum|Abholen|Klötze|Abgeholt|Naturalr\.?|Anspruch|abgeholt|Chargen|Abholung|Gesamt|Unterschrift|Neu|Max\.?|verkaufbar|Wochenabholung|Woche|Abholungsliste|Sennerei|Nasserein|Nassereinalm|Sommer|Engineering|by|LN|Machinery|LNMachinery|Almabrechnung|Erstellt:?|K:|B:|kg|\|)$/i;

    paare.forEach((paar, idx) => {
      // ENGES Y-Fenster für Namen: max 22pt ÜBER Käse-Zeile (für 2-zeilige Namen wie "Achenrainer\nSimon")
      // Nicht ins vorige Bauer-Fenster hineingreifen
      const yLower = Math.max(
        paar.kaese.y - 22,
        idx > 0 ? paare[idx-1].butter.y + 1 : 0
      );
      const yUpper = paar.butter.y + 5;

      const nameItems = allItems.filter(item => {
        if(item.x >= produktX - 3) return false;
        if(item.y < yLower) return false;
        if(item.y > yUpper) return false;
        if(/^(Käse|Butter)$/i.test(item.str)) return false;
        const t = item.str.trim();
        if(NOISE_WORDS.test(t)) return false;
        // Reine Zahlen / Prozente / Datums-Bestandteile
        if(/^\d+([,.]\d+)?%?$/.test(t)) return false;
        if(/^\(?\d{2}\.\d{2}\.?\d{0,4}[\)]?$/.test(t)) return false;
        if(/^[\(\)\-–]+$/.test(t)) return false;
        return true;
      });
      nameItems.sort((a,b) => a.y - b.y || a.x - b.x);
      const name = nameItems.map(i => i.str).join(' ').replace(/\s+/g, ' ').trim() || 'UNBEKANNT';

      // Käse-Werte: y ≈ paar.kaese.y (±3), x > paar.kaese.x
      const kaeseVals = allItems
        .filter(i => Math.abs(i.y - paar.kaese.y) < 4 && i.x > paar.kaese.x + 5)
        .sort((a,b) => a.x - b.x);
      const butterVals = allItems
        .filter(i => Math.abs(i.y - paar.butter.y) < 4 && i.x > paar.butter.x + 5)
        .sort((a,b) => a.x - b.x);

      bauern.push({
        name: name,
        nameNorm: normalisierName(name),
        kaese: spalten ? extractNachSpalten(kaeseVals, spalten) : extractProduktZeile(kaeseVals),
        butter: spalten ? extractNachSpalten(butterVals, spalten) : extractProduktZeile(butterVals)
      });
    });

    return {
      wocheId: wocheNr ? (jahr + '-W' + String(wocheNr).padStart(2, '0')) : isoWochenId(),
      wocheNr,
      jahr,
      startDatum,
      endeDatum,
      maxVerkaufbar: { kaese: maxKaese, butter: maxButter },
      bauern
    };
  }

  // ── Spalten der Abholungsliste anhand der Überschriften ──
  // Liefert {name: xMitte} oder null, wenn die Kopfzeile nicht erkannt wird.
  function _sennereiSpaltenAusKopf(items) {
    const soll = items.find(i => i.str === 'Soll');
    if(!soll) return null;
    const kopf = items.filter(i => Math.abs(i.y - soll.y) < 16);
    const mitte = i => i.x + (i.w || 0) / 2;
    const finde = (test) => { const t = kopf.find(i => test(i.str)); return t ? mitte(t) : null; };
    const sp = {
      verk:        finde(s => /^Verk/i.test(s)),
      soll:        mitte(soll),
      guthaben:    finde(s => /^Guthaben/i.test(s) || /^Vorwoche$/i.test(s)),
      zum:         finde(s => /^Zum\b/i.test(s) || /^Abholen$/.test(s)),
      klotze:      finde(s => /^Kl(ö|oe)tze$/i.test(s)),
      abgeholt:    finde(s => s === 'Abgeholt'),
      natAnspruch: finde(s => /Anspruch/i.test(s)),
      natAbgeholt: finde(s => s === 'abgeholt' || /^Naturalr\.?\s+abgeholt$/i.test(s)),
      chargen:     finde(s => /^Chargen$/i.test(s)),
      gesamt:      finde(s => /Gesamt/i.test(s))
    };
    // Mindestens die wichtigen Spalten müssen gefunden sein
    if(sp.zum == null || sp.natAnspruch == null || sp.klotze == null) return null;
    return Object.fromEntries(Object.entries(sp).filter(([, v]) => v != null));
  }

  // Ordnet jede Zahl der nächstgelegenen Spalte zu (leere Zellen bleiben 0)
  function extractNachSpalten(items, spalten) {
    const zahl = s => { const n = parseFloat(String(s).replace('%', '').replace(',', '.')); return isNaN(n) ? 0 : n; };
    const werte = {};
    const namen = Object.keys(spalten);
    items.forEach(i => {
      if(!/^-?\d+([.,]\d+)?%?$/.test(i.str)) return;   // nur Zahlen (Chargen-Text u. ä. ignorieren)
      const m = i.x + (i.w || 0) / 2;
      let best = null, bestD = Infinity;
      namen.forEach(n => { const d = Math.abs(spalten[n] - m); if(d < bestD) { bestD = d; best = n; } });
      if(best && werte[best] == null) werte[best] = zahl(i.str);
    });
    return {
      verkProzent: Math.round(werte.verk || 0),
      soll: werte.soll || 0,
      guthabenVorwoche: werte.guthaben || 0,
      zumAbholen: werte.zum || 0,
      klotze: werte.klotze || 0,
      abgeholt: 0,
      naturalrAnspruch: werte.natAnspruch || 0,
      naturalrAbgeholt: 0,
      chargen: [],
      _rawItems: items.map(i => i.str)
    };
  }

  // Extrahiert Zahlen aus einer Produkt-Zeile (alte Methode, nur noch Rückfall)
  // Reihenfolge in PDF: Verk%, Soll, GuthabenVorwoche, ZumAbholen, Klötze, Abgeholt, NaturalrAnspruch, NaturalrAbgeholt, Chargen, AbholungGesamt
  function extractProduktZeile(items) {
    const nums = items.map(i => i.str);
    // Verk% = erster mit "%" oder erste Zahl
    let verkProz = 0;
    let numStartIdx = 0;
    const procIdx = nums.findIndex(s => /^\d+%$/.test(s));
    if(procIdx >= 0) {
      verkProz = parseInt(nums[procIdx]) || 0;
      numStartIdx = procIdx + 1;
    }
    const parseZahl = (s) => {
      if(!s) return 0;
      const n = parseFloat(String(s).replace(',', '.'));
      return isNaN(n) ? 0 : n;
    };
    return {
      verkProzent: verkProz,
      soll: parseZahl(nums[numStartIdx]),
      guthabenVorwoche: parseZahl(nums[numStartIdx + 1]),
      zumAbholen: parseZahl(nums[numStartIdx + 2]),
      klotze: parseZahl(nums[numStartIdx + 3]) || 0,   // ← NEU: aus PDF (Anzahl Klötze/Laibe)
      abgeholt: 0,         // Wird bei Abholung eingetragen
      naturalrAnspruch: parseZahl(nums[numStartIdx + 5]) || parseZahl(nums[numStartIdx + 4]),
      naturalrAbgeholt: 0, // Wird bei Abholung eingetragen
      chargen: [],         // Wird bei Abholung eingetragen
      _rawItems: nums      // Debug: alle Zahlen für Nachbearbeitung
    };
  }

  window.parseSennereiPdf = parseSennereiPdf;
  window.sennereiIsoWochenId = isoWochenId;
  window.sennereiNormalisierName = normalisierName;

  // ── Wochen laden/speichern ──
  window.sennereiLadeWochen = function(callback) {
    if(!firebase || !firebase.database) return callback && callback([]);
    // v54.59: zuerst (einmalig) Unterschriften auslagern, dann sind die Wochen klein
    unterschriftenAuslagern().catch(e => console.warn('[Sennerei] Auslagern:', e && e.message))
    // v54.43: nicht ewig „Lade Wochen…“ – nach 30 s mit Fehlermeldung abbrechen
    .then(() => Promise.race([
      firebase.database().ref('sennerei/wochen').orderByKey().limitToLast(20).once('value'),
      new Promise((_, rej) => setTimeout(() => rej(new Error('Zeitüberschreitung')), 30000))
    ]))
      .then(snap => {
        const val = snap.val() || {};
        const wochen = Object.entries(val).map(([id, w]) => ({ id, ...w })).sort((a,b) => b.id.localeCompare(a.id));
        callback && callback(wochen);
      })
      .catch(e => { console.warn('[Sennerei] Wochen laden:', e); window._sennereiLadeFehler = (e && e.message) || 'Fehler'; callback && callback([]); });
  };

  window.sennereiSpeichereWoche = async function(wocheData) {
    if(!wocheData || !wocheData.wocheId) throw new Error('Keine wocheId');
    const _retry = window.withAuthRetry || (async fn => await fn());
    // Bauern-Struktur für Firebase (nur was gebraucht wird, kein _rawItems)
    const bauern = {};
    (wocheData.bauern || []).forEach(b => {
      const id = b.nameNorm;
      if(!id) return;
      const strip = (p) => p ? {
        verkProzent: p.verkProzent, soll: p.soll,
        guthabenVorwoche: p.guthabenVorwoche, zumAbholen: p.zumAbholen,
        klotze: p.klotze, abgeholt: p.abgeholt,
        naturalrAnspruch: p.naturalrAnspruch, naturalrAbgeholt: p.naturalrAbgeholt,
        chargen: p.chargen || []
      } : null;
      bauern[id] = {
        name: b.name,
        kaese: strip(b.kaese),
        butter: strip(b.butter)
      };
    });
    const payload = {
      wocheNr: wocheData.wocheNr || null,
      jahr: wocheData.jahr || new Date().getFullYear(),
      startDatum: wocheData.startDatum || null,
      endeDatum: wocheData.endeDatum || null,
      importiertAm: Date.now(),
      importiertVon: (firebase.auth && firebase.auth().currentUser && firebase.auth().currentUser.uid) || null,
      maxVerkaufbar: wocheData.maxVerkaufbar || { kaese: 0, butter: 0 },
      bauern: bauern
    };
    // Erneuter Import derselben Woche: bereits erfasste Abholungen NICHT überschreiben
    try {
      const alt = (await firebase.database().ref('sennerei/wochen/' + wocheData.wocheId + '/bauern').once('value')).val() || {};
      Object.entries(alt).forEach(([id, a]) => {
        if(!a || !a.abgeholtAm) return;
        const n = bauern[id] || (bauern[id] = { name: a.name, kaese: a.kaese || null, butter: a.butter || null });
        ['unterschriftPng', 'unterschriftAusgelagert', 'abholungen', 'abgeholtAm', 'abgeholtVon'].forEach(f => { if(a[f] != null) n[f] = a[f]; });
        [['kaese', ['abgeholt', 'naturalrAbgeholt', 'chargen', 'klotze']], ['butter', ['abgeholt', 'naturalrAbgeholt', 'chargen']]].forEach(([art, felder]) => {
          if(!a[art]) return;
          n[art] = n[art] || {};
          felder.forEach(f => { if(a[art][f] != null) n[art][f] = a[art][f]; });
        });
      });
    } catch(e) { throw new Error('Bisherige Abholungen dieser Woche konnten nicht gelesen werden – nichts gespeichert. Bitte nochmal versuchen. (' + (e && e.message) + ')'); }
    await _retry(() => firebase.database().ref('sennerei/wochen/' + wocheData.wocheId).set(payload));
    return wocheData.wocheId;
  };

  // ── Bauer-Matching mit App-Bauern (window.bauern) ──
  window.sennereiMatchBauer = function(nameNorm) {
    const bauern = window.bauern || {};
    for(const [id, b] of Object.entries(bauern)) {
      const matchName = normalisierName(b.name || '');
      if(matchName === nameNorm) return { id, ...b };
      // Fuzzy: "Auer Günther" vs "Günther Auer"
      const parts1 = nameNorm.split('-').filter(Boolean).sort().join('-');
      const parts2 = matchName.split('-').filter(Boolean).sort().join('-');
      if(parts1 === parts2 && parts1.length > 3) return { id, ...b };
    }
    return null;
  };

  // ══════════════════════════════════════════════════════════════════════════════
  // VIEWS
  // ══════════════════════════════════════════════════════════════════════════════
  let _wochenCache = null;   // null = noch nie geladen, [] = geladen aber leer
  let _wochenLoading = false;

  let _wochenAlt = null;      // v54.59: letzter Stand bleibt sichtbar, während neu geladen wird
  window.sennereiInvalidateCache = function() {
    if(_wochenCache) _wochenAlt = _wochenCache;
    _wochenCache = null;
    _wochenLoading = false;
  };
  function _wochenNeuLaden() {
    if(_wochenCache !== null || _wochenLoading) return;
    _wochenLoading = true;
    window._sennereiLadeFehler = null;
    window.sennereiLadeWochen(w => {
      _wochenLoading = false;
      if(window._sennereiLadeFehler && _wochenAlt) return;   // Fehler: alten Stand behalten
      _wochenCache = w || [];
      _wochenAlt = null;
      if(/^sennerei/.test(window.currentView || '') && typeof render === 'function') render();
    });
  }
  // Woche suchen – auch während eines Neu-Ladens (z.B. nach App-Wechsel) nicht „nicht gefunden“
  function findeWoche(id) {
    if(_wochenCache === null) _wochenNeuLaden();
    return (_wochenCache || _wochenAlt || []).find(w => w.id === id);
  }

  window.renderSennerei = function() {
    // Nur EINMAL laden (nicht nach jedem render neu triggern → verhindert Flackern)
    if(_wochenCache === null && !_wochenLoading) {
      _wochenLoading = true;
      window._sennereiLadeFehler = null;
      window.sennereiLadeWochen(w => {
        _wochenCache = w || [];
        _wochenAlt = null;
        _wochenLoading = false;
        if(window.currentView === 'sennerei' && typeof render === 'function') render();
      });
    }
    const wochen = _wochenCache || _wochenAlt || [];
    return `
      <div class="page-header">
        <h2>📦 Sennerei-Abholung</h2>
        <div style="display:flex;gap:.4rem;flex-wrap:wrap">
          <button class="btn-primary" onclick="almabrechnungEinlesen('abholung')" title="Almabrechnung (.xlsm): Abholliste der gewählten Woche (Kühe bleiben unverändert)">📥 Almabrechnung einlesen</button>
          <button class="btn-secondary" onclick="allesFuerExcel()" title="Eine Datei mit allen Daten für die Almabrechnung (Excel)">📤 Alles für Excel</button>
          <button class="btn-secondary" onclick="sennereiUploadPdf()" title="Notlösung: Abholliste als Datei oder PDF">Abholliste (Datei/PDF)</button>
        </div>
      </div>
      ${typeof window._renderSennereiTabs === 'function' ? window._renderSennereiTabs('abholung') : ''}

      <div style="background:var(--bg3);border:1px solid var(--border);border-radius:12px;padding:.8rem;margin-bottom:.8rem">
        <div style="font-size:.85rem;color:var(--text2);line-height:1.5">
          Lade jede Woche die Abholliste aus der Almabrechnung hoch – am besten die Datei
          <b>Abholliste_W…json</b> (Excel: „Abholliste für App“), alternativ das PDF.
          Die App liest die Werte aus, matcht die Bauern und speichert die Woche.
          Danach kannst du für jeden Bauer die Abholung digital erfassen.
        </div>
      </div>

      <div class="section-title">Aktuelle & vergangene Wochen</div>
      ${(_wochenCache === null && !_wochenAlt) ? '<div class="empty-state">' + (window._sennereiOptimierung ? '⏳ Abholungen werden einmalig optimiert (Woche ' + window._sennereiOptimierung.i + ' von ' + window._sennereiOptimierung.n + ')…<br><span style="font-size:.8rem">Bitte App offen lassen.</span>' : '⏳ Lade Wochen…') + '</div>' :
        window._sennereiLadeFehler
          ? '<div class="empty-state">⚠ Wochen konnten nicht geladen werden (keine Verbindung?).<br><button class="btn-secondary" style="margin-top:.6rem" onclick="sennereiInvalidateCache();render()">↻ Nochmal versuchen</button></div>'
          : wochen.length === 0
          ? '<div class="empty-state">Noch keine Wochen importiert.<br>Tippe oben auf „📥 Abholliste einlesen" um zu starten.</div>'
          : ''}
      <div class="card-list">
        ${wochen.map(w => {
          const bauernAnz = w.bauern ? Object.keys(w.bauern).length : 0;
          const startEnde = (w.startDatum || '') + (w.endeDatum ? ' – ' + w.endeDatum : '');
          return `
            <div class="list-card">
              <div class="list-card-left" onclick="sennereiOeffneWoche('${w.id}')" style="cursor:pointer;flex:1"><div>
                <div class="list-card-title">Woche ${w.wocheNr || w.id}</div>
                <div class="list-card-sub">${startEnde} · ${bauernAnz} Bauern</div>
              </div></div>
              <div class="list-card-right">
                <button class="btn-xs-danger" onclick="sennereiLoescheWoche('${w.id}','${w.wocheNr||w.id}')">✕ Löschen</button>
              </div>
            </div>`;
        }).join('')}
      </div>
    `;
  };

  window.sennereiLoescheWoche = async function(id, wocheNr) {
    if(!confirm('Woche ' + wocheNr + ' wirklich löschen?\n\nAlle Abholungs-Daten dieser Woche gehen verloren.')) return;
    try {
      const _retry = window.withAuthRetry || (async fn => await fn());
      await _retry(() => firebase.database().ref('sennerei/wochen/' + id).remove());
      window.sennereiInvalidateCache();
      if(window.showSaveToast) window.showSaveToast('✓ Woche ' + wocheNr + ' gelöscht');
      if(typeof render === 'function') render();
    } catch(e) {
      alert('Fehler beim Löschen: ' + (e.message||e));
    }
  };

  window.renderSennereiWoche = function() {
    const wid = window._sennereiAktiveWoche;
    const woche = findeWoche(wid);
    if(!woche) {
      return `
        <div class="page-header"><h2>🥛 Sennerei-Woche</h2><button class="btn-secondary" onclick="navigate('sennerei')">← Zurück</button></div>
        <div class="empty-state">Woche nicht gefunden. <a onclick="navigate('sennerei')" style="color:var(--gold);cursor:pointer">Zurück zur Übersicht</a></div>
      `;
    }
    const bauern = Object.entries(woche.bauern || {}).sort((a,b) => (a[1].name||'').localeCompare(b[1].name||''));
    const abgeholtCount = bauern.filter(([,b]) => b.abgeholtAm).length;
    // Auswertung: Summen aus tatsächlich abgeholten Werten
    let sumKaese = 0, sumButter = 0, sumKaeseNatur = 0, sumButterNatur = 0;
    let sumKaeseKlotze = 0, sumButterKlotze = 0;
    bauern.forEach(([,b]) => {
      sumKaese += (b.kaese?.abgeholt || 0);
      sumButter += (b.butter?.abgeholt || 0);
      sumKaeseNatur += (b.kaese?.naturalrAbgeholt || 0);
      sumButterNatur += (b.butter?.naturalrAbgeholt || 0);
      sumKaeseKlotze += (b.kaese?.klotze || 0);
      sumButterKlotze += (b.butter?.klotze || 0);
    });
    const fmt = (n) => kgTxt(n);
    return `
      <div class="page-header">
        <h2>🥛 Woche ${woche.wocheNr}</h2>
        <button class="btn-secondary" onclick="navigate('sennerei')">← Zurück</button>
      </div>
      <div style="background:var(--bg3);border:1px solid var(--border);border-radius:10px;padding:.6rem .8rem;margin-bottom:.8rem;font-size:.82rem;color:var(--text2)">
        ${woche.startDatum || ''} – ${woche.endeDatum || ''}<br>
        Max. verkaufbar: <b>Käse ${woche.maxVerkaufbar?.kaese||0} kg</b> · <b>Butter ${woche.maxVerkaufbar?.butter||0} kg</b><br>
        <span style="color:var(--gold);font-weight:600">${abgeholtCount} / ${bauern.length} abgeholt</span>
      </div>

      <div class="section-title" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.4rem">
        <span>📊 Wochenauswertung</span>
        <div style="display:flex;flex-wrap:wrap;gap:.35rem">
          <button class="btn-xs" onclick="sennereiDruckeWoche('${wid}')" title="Wochen-Übersicht als PDF drucken">📄 PDF drucken</button>
          <button class="btn-xs" onclick="sennereiExportFuerExcel('${wid}')" title="Abholungen dieser Woche als Datei für die Almabrechnung (Excel) herunterladen">📤 Für Excel exportieren</button>
        </div>
      </div>
      <div class="card-section" style="padding:.7rem .8rem;margin-bottom:.8rem;font-size:.85rem">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:.4rem">
          <div>🧀 <b>Käse abgeholt:</b> ${fmt(sumKaese)} kg</div>
          <div>🧈 <b>Butter abgeholt:</b> ${fmt(sumButter)} kg</div>
          <div style="color:var(--text3)">Laibe Käse: ${sumKaeseKlotze}</div>
          <div style="color:var(--text3)">Klötze Butter: ${sumButterKlotze}</div>
          ${sumKaeseNatur > 0 || sumButterNatur > 0 ? `
            <div style="color:#ff9632">Naturalr. Käse: ${fmt(sumKaeseNatur)} kg</div>
            <div style="color:#ff9632">Naturalr. Butter: ${fmt(sumButterNatur)} kg</div>
          ` : ''}
        </div>
      </div>

      <div class="section-title">Bauern (${bauern.length})</div>
      <div class="card-list">
        ${bauern.map(([bid, b]) => {
          const matched = window.sennereiMatchBauer(bid);
          const matchIcon = matched ? '' : '<span style="color:#ff9632" title="Bauer nicht in App-Liste gefunden">⚠</span>';
          const kaeseZ = b.kaese?.zumAbholen || 0;
          const butterZ = b.butter?.zumAbholen || 0;
          const isAbgeholt = !!b.abgeholtAm;
          const abholZahl = (b.abholungen || []).length;
          const statusHtml = isAbgeholt
            ? '<span style="color:var(--green);font-weight:600">✓ abgeholt' + (abholZahl > 1 ? ' (' + abholZahl + '×)' : '') + ' ' + new Date(b.abgeholtAm).toLocaleTimeString('de-AT',{hour:'2-digit',minute:'2-digit'}) + '</span>'
            : '<span style="color:var(--gold);font-weight:600">⏳ offen</span>';
          return `
            <div class="list-card" onclick="sennereiOeffneBauer('${bid}')" style="cursor:pointer;border-left:3px solid ${isAbgeholt?'var(--green)':'var(--gold)'}">
              <div class="list-card-left"><div>
                <div class="list-card-title">${b.name} ${matchIcon}</div>
                <div class="list-card-sub">Käse: ${kaeseZ} kg · Butter: ${butterZ} kg</div>
                <div style="font-size:.7rem;margin-top:.2rem">${statusHtml}</div>
              </div></div>
              <div class="list-card-right">
                <span style="font-size:1.1rem;color:var(--text3)">▸</span>
              </div>
            </div>`;
        }).join('')}
      </div>
    `;
  };

  window.sennereiOeffneWoche = function(id) {
    window._sennereiAktiveWoche = id;
    if(typeof navigate === 'function') navigate('sennerei_woche');
  };

  window.sennereiOeffneBauer = function(bid) {
    window._sennereiAktiverBauer = bid;
    window._sennereiWizardStep = 1;
    // Wizard-Daten vorbelegen.
    // Bei ERSTER Abholung: mit bestehenden Werten (falls Import), sonst 0.
    // Bei NACHFOLGE-Abholung (bereits abgeholt): mit 0 starten — wir geben nur
    // die ZUSÄTZLICHE Menge ein, die dann zur Summe addiert wird.
    const woche = findeWoche(window._sennereiAktiveWoche);
    const b = woche && woche.bauern && woche.bauern[bid];
    const istNachfolge = !!(b && b.abgeholtAm);
    window._sennereiWizardData = {
      istNachfolge,   // Merker für Save-Logik
      kaese: {
        klotze: 0,   // Laib immer leer – wird bei der Abholung gezählt
        abgeholt: istNachfolge ? 0 : (b?.kaese?.abgeholt || 0),
        naturalrAbgeholt: istNachfolge ? 0 : (b?.kaese?.naturalrAbgeholt || 0),
        chargen: istNachfolge ? '' : (b?.kaese?.chargen || []).join(', ')
      },
      butter: {
        klotze: 0,   // v54.63: tatsächlich abgeholte Klötze (Eingabe); Vorschlag kommt aus dem PDF
        abgeholt: istNachfolge ? 0 : (b?.butter?.abgeholt || 0),
        naturalrAbgeholt: istNachfolge ? 0 : (b?.butter?.naturalrAbgeholt || 0),
        chargen: istNachfolge ? '' : (b?.butter?.chargen || []).join(', ')
      },
      signaturPng: null   // immer NEUE Signatur bei jeder Abholung
    };
    if(typeof navigate === 'function') navigate('sennerei_bauer');
  };

  // Speichert aktuelle Formular-Eingaben im Wizard-State (bevor Step-Wechsel)
  function _sennereiSaveCurrentStepData() {
    const step = window._sennereiWizardStep;
    const data = window._sennereiWizardData || {};
    const parseNum = (id) => {
      const v = document.getElementById(id)?.value;
      const n = parseFloat(String(v||'').replace(',','.'));
      return isNaN(n) ? 0 : Math.max(0, Math.round(n * 100) / 100);   // v54.70: nie negativ
    };
    const parseI = (id) => parseInt(document.getElementById(id)?.value) || 0;
    if(step === 2) {
      // Butter-Seite
      data.butter.klotze = parseI('sb-b-klotze');
      data.butter.abgeholt = parseNum('sb-b-abgeholt');
      data.butter.naturalrAbgeholt = parseNum('sb-b-natabg');
      data.butter.chargen = document.getElementById('sb-b-chargen')?.value || '';
    } else if(step === 3) {
      // Käse-Seite
      data.kaese.klotze = parseI('sb-k-klotze');
      data.kaese.abgeholt = parseNum('sb-k-abgeholt');
      data.kaese.naturalrAbgeholt = parseNum('sb-k-natabg');
      data.kaese.chargen = document.getElementById('sb-k-chargen')?.value || '';
    } else if(step === 5) {
      // Signatur-Seite
      const canvas = document.getElementById('sb-signatur-canvas');
      if(canvas && window._sennereiSignaturDirty) {
        const ctx = canvas.getContext('2d');
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        let hasContent = false;
        for(let i = 3; i < imgData.data.length; i += 4) {
          if(imgData.data[i] > 0) { hasContent = true; break; }
        }
        if(hasContent) data.signaturPng = sigVerkleinern(canvas);
      }
    }
    window._sennereiWizardData = data;
  }


  // ══════════════════════════════════════════════════════════════════════════════
  // v54.63 (LNMachinery): EIGENER ZIFFERNBLOCK bei der Abholung (Schritt Butter/Käse)
  //  - Handy-Tastatur bleibt zu → nichts wird verdeckt
  //  - „Weiter" springt ins nächste Feld, nach dem letzten Feld zum nächsten Schritt
  //  - Leiste mit ◂ Zurück / Weiter ▸ immer direkt über dem Block
  //  - Kopfzeile wird kompakt, Feld rutscht automatisch in den sichtbaren Bereich
  //  - ⌨ schaltet für ein Feld auf die Handy-Tastatur (z. B. Buchstaben in Chargen)
  // ══════════════════════════════════════════════════════════════════════════════
  let _npId = null;
  const _npSysTastatur = new Set();   // Felder, für die der Nutzer die Handy-Tastatur gewählt hat

  function _npStil() {
    if(document.getElementById('hp-np-style')) return;
    const st = document.createElement('style');
    st.id = 'hp-np-style';
    st.textContent = `
      #hp-np{position:fixed;left:0;right:0;bottom:0;z-index:9000;background:var(--bg2,#132311);border-top:2px solid var(--gold2,#b88a28);
        box-shadow:0 -6px 24px rgba(0,0,0,.5);padding:.35rem .4rem calc(.4rem + env(safe-area-inset-bottom,0px));user-select:none;-webkit-user-select:none}
      #hp-np .np-leiste{display:flex;gap:.35rem;align-items:center;margin-bottom:.35rem}
      #hp-np .np-leiste button{background:var(--bg3,#1c2f19);color:var(--text2,#ccc);border:1px solid var(--border2,#3a4a36);border-radius:9px;
        padding:.5rem .5rem;font-size:.8rem;font-weight:700;font-family:inherit;cursor:pointer;white-space:nowrap}
      #hp-np .np-leiste .np-titel{flex:1;min-width:0;text-align:center;font-size:.78rem;color:var(--gold,#d4a84b);font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #hp-np .np-leiste .np-vor{background:var(--gold,#d4a84b);color:#000;border-color:var(--gold,#d4a84b)}
      #hp-np .np-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:.35rem}
      #hp-np .np-grid button{height:3rem;border-radius:10px;border:1px solid var(--border2,#3a4a36);background:var(--bg,#0c1a09);color:var(--text,#eee);
        font-size:1.5rem;font-weight:700;font-family:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
      #hp-np .np-grid button:active{background:rgba(212,168,75,.35)}
      #hp-np .np-grid .np-k{font-size:1rem;color:var(--text2,#ccc)}
      #hp-np .np-grid .np-next{grid-column:span 2;background:var(--gold,#d4a84b);color:#000;font-size:1.15rem;border-color:var(--gold,#d4a84b)}
      #hp-np .np-grid button[disabled]{opacity:.3}
      [data-np].np-aktiv{border-color:var(--gold,#d4a84b)!important;box-shadow:0 0 0 3px rgba(212,168,75,.35)}
      body.hp-np-offen #main-content{padding-bottom:calc(var(--hp-np-h,300px) + 1rem)!important}
      body.hp-np-offen .sb-wiz-foot{display:none!important}
      body.hp-np-offen .sb-wiz-steps, body.hp-kb-offen .sb-wiz-steps{display:none!important}
      body.hp-np-offen .sb-wiz-schritt, body.hp-kb-offen .sb-wiz-schritt{padding:.2rem .5rem!important;margin-bottom:.35rem!important}
      body.hp-np-offen .sb-wiz-head, body.hp-kb-offen .sb-wiz-head{margin-bottom:.35rem!important}
      body.hp-np-offen .sb-wiz-head h2, body.hp-kb-offen .sb-wiz-head h2{font-size:1.05rem!important}
      body.hp-np-offen .sb-wiz-head button, body.hp-kb-offen .sb-wiz-head button{padding:.35rem .6rem!important;font-size:.8rem!important}
      #hp-kb-leiste{position:fixed;left:0;right:0;z-index:9000;display:none;gap:.35rem;padding:.3rem .4rem;background:var(--bg2,#132311);border-top:1px solid var(--gold2,#b88a28)}
      #hp-kb-leiste button{flex:1;background:var(--bg3,#1c2f19);color:var(--text2,#ccc);border:1px solid var(--border2,#3a4a36);border-radius:9px;padding:.5rem;font-size:.85rem;font-weight:700;font-family:inherit}
      #hp-kb-leiste .np-vor{background:var(--gold,#d4a84b);color:#000}
    `;
    document.head.appendChild(st);
  }

  function _npFelder() {
    return [...document.querySelectorAll('#main-content [data-np]')].filter(el => el.type !== 'hidden' && el.offsetParent !== null);
  }
  function _npFeldName(el) {
    const lbl = el && el.previousElementSibling;
    const t = lbl && lbl.classList && lbl.classList.contains('inp-label') ? lbl.textContent : '';
    const name = String(t || '').replace(/\s*—.*$/, '').trim();
    if(/^Tatsächlich abgeholt/i.test(name)) return 'Abgeholt (kg)';
    if(/^Chargen/i.test(name)) return 'Chargen';
    if(/^Naturalr/i.test(name)) return 'Naturalrückgabe (kg)';
    return name || 'Eingabe';
  }
  // Feld zwischen Kopf und Ziffernblock sichtbar machen
  function grenzeVorab(unten) { return (unten != null ? unten : window.innerHeight) - Math.max(document.getElementById('main-content').getBoundingClientRect().top, 0); }
  function _npSichtbar(el, unten) {
    const sc = document.getElementById('main-content');
    if(!el || !sc) return;
    let r = el.getBoundingClientRect();
    // Chargen: auch die Chargen-Knöpfe darunter zeigen
    if(el.dataset && el.dataset.np === 'charge') {
      let n = el.nextElementSibling, unt = r.bottom;
      for(let i = 0; i < 2 && n; i++, n = n.nextElementSibling) unt = Math.max(unt, n.getBoundingClientRect().bottom);
      r = { top: r.top, bottom: Math.min(unt, r.top + (grenzeVorab(unten) - 60)) };
    }
    // v54.70: Warn-Hinweis unter dem Feld mit anzeigen
    const hw = el.nextElementSibling;
    if(hw && /diff$/.test(hw.id || '') && hw.textContent.trim()) r = { top: r.top, bottom: Math.max(r.bottom, hw.getBoundingClientRect().bottom) };
    const oben = Math.max(sc.getBoundingClientRect().top, 0) + 8;
    const grenze = (unten != null ? unten : window.innerHeight) - 12;
    // Feld mit seiner Beschriftung zeigen
    const lbl = el.previousElementSibling;
    const top = lbl && lbl.classList && lbl.classList.contains('inp-label') ? Math.min(lbl.getBoundingClientRect().top, r.top) : r.top;
    if(r.bottom > grenze) sc.scrollBy({ top: r.bottom - grenze + 40, behavior: 'smooth' });
    else if(top < oben) sc.scrollBy({ top: top - oben - 10, behavior: 'smooth' });
  }

  function _npZeichnen() {
    _npStil();
    let np = document.getElementById('hp-np');
    if(!np) {
      np = document.createElement('div');
      np.id = 'hp-np';
      // Fokus nie aus dem Feld nehmen (sonst springt der Cursor / Tastatur)
      np.addEventListener('mousedown', e => e.preventDefault());
      np.addEventListener('touchstart', e => { if(e.target.closest('button')) { e.preventDefault(); e.target.closest('button').click(); } }, { passive: false });
      document.body.appendChild(np);
    }
    const el = document.getElementById(_npId);
    const art = el ? el.dataset.np : 'kg';
    const felder = _npFelder();
    const letztes = el && felder.indexOf(el) === felder.length - 1;
    const step = window._sennereiWizardStep || 1;
    np.innerHTML =
      '<div class="np-leiste">' +
        '<button onclick="sennereiWizardZurueck()">◂ Zurück</button>' +
        '<div class="np-titel">' + String(_npFeldName(el)).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]) + '</div>' +
        '<button onclick="_npZuKnopf()" title="Ziffernblock schließen">▾</button>' +
        '<button class="np-vor" onclick="sennereiWizardWeiter()">' + (step < 6 ? 'Weiter ▸' : '✓') + '</button>' +
      '</div>' +
      '<div class="np-grid">' +
        ['7','8','9','⌫','4','5','6','C','1','2','3',','].map(k => {
          const kl = (k === '⌫' || k === 'C') ? ' class="np-k"' : '';
          const dis = (k === ',' && art === 'int') ? ' disabled' : '';
          return '<button' + kl + dis + ' onclick="_npTaste(\'' + k + '\')">' + (k === 'C' ? 'Leeren' : k) + '</button>';
        }).join('') +
        '<button class="np-k" onclick="_npSysTast()" title="Handy-Tastatur für dieses Feld">⌨ ABC</button>' +
        '<button onclick="_npTaste(\'0\')">0</button>' +
        '<button class="np-next" onclick="_npNaechstes()">' + (letztes ? 'Fertig ▸' : 'Nächstes ▸') + '</button>' +
      '</div>';
    document.body.classList.add('hp-np-offen');
    const h = np.getBoundingClientRect().height;
    document.documentElement.style.setProperty('--hp-np-h', Math.round(h) + 'px');
    document.querySelectorAll('[data-np].np-aktiv').forEach(x => { if(x !== el) x.classList.remove('np-aktiv'); });
    if(el) {
      el.classList.add('np-aktiv');
      setTimeout(() => _npSichtbar(el, window.innerHeight - h), 30);
    }
  }

  function _npAuf(el) {
    if(!el || !el.dataset.np || _npSysTastatur.has(el.id)) return;
    _npId = el.id;
    _npZeichnen();
  }
  function _npZu() {
    _npId = null;
    const np = document.getElementById('hp-np');
    if(np) np.remove();
    document.body.classList.remove('hp-np-offen');
    document.querySelectorAll('[data-np].np-aktiv').forEach(x => x.classList.remove('np-aktiv'));
  }
  window._npZuKnopf = function() {
    const el = document.getElementById(_npId);
    _npZu();
    if(el) el.blur();
  };

  window._npTaste = function(k) {
    const el = document.getElementById(_npId);
    if(!el) { _npZu(); return; }
    const art = el.dataset.np;
    let v = String(el.value || '');
    if(k === '⌫') v = v.replace(/,\s*$/, '').slice(0, -1);
    else if(k === 'C') v = '';
    else if(k === ',') {
      if(art === 'int') return;
      if(art === 'charge') { if(v.trim() && !/,\s*$/.test(v)) v = v.trim() + ', '; }
      else if(!v.includes(',')) v = (v || '0') + ',';
    } else {
      if(art === 'kg') { const i = v.indexOf(','); if(i >= 0 && v.length - i > 2) return; if(v === '0') v = ''; }
      if(art === 'int' && v.length >= 4) return;
      v += k;
    }
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    if(navigator.vibrate) navigator.vibrate(8);
  };

  window._npNaechstes = function() {
    const el = document.getElementById(_npId);
    const felder = _npFelder();
    const i = el ? felder.indexOf(el) : -1;
    const naechstes = felder[i + 1];
    if(naechstes) {
      if(_npSysTastatur.has(naechstes.id)) { _npZu(); naechstes.focus(); return; }
      _npId = naechstes.id;
      try { naechstes.focus({ preventScroll: true }); } catch(e) { naechstes.focus(); }
      _npZeichnen();
    } else {
      sennereiWizardWeiter();
    }
  };

  // Für dieses Feld die normale Handy-Tastatur verwenden (Buchstaben, Sonderzeichen)
  window._npSysTast = function() {
    const el = document.getElementById(_npId);
    if(!el) return;
    _npSysTastatur.add(el.id);
    el.setAttribute('inputmode', el.dataset.np === 'charge' ? 'text' : 'decimal');
    _npZu();
    el.blur();
    setTimeout(() => el.focus(), 60);
  };

  // Nach jedem neuen Zeichnen der Seite: Einstellungen wiederherstellen, Block wieder anhängen
  function _npNachRender() {
    if(window.currentView !== 'sennerei_bauer') { _npZu(); return; }
    _npSysTastatur.forEach(id => { const x = document.getElementById(id); if(x) x.setAttribute('inputmode', x.dataset.np === 'charge' ? 'text' : 'decimal'); });
    if(_npId) {
      const el = document.getElementById(_npId);
      if(el) { try { el.focus({ preventScroll: true }); } catch(e) {} _npZeichnen(); }
      else _npZu();
    }
  }

  // Eingaben laufend merken – ein Neu-Zeichnen (z. B. Live-Daten) verliert nichts mehr
  document.addEventListener('input', e => {
    if(window.currentView !== 'sennerei_bauer' || !e.target.closest || !e.target.closest('#main-content')) return;
    const st = window._sennereiWizardStep;
    if(st === 2 || st === 3) { try { _sennereiSaveCurrentStepData(); } catch(err) {} }
  });

  document.addEventListener('focusin', e => {
    const el = e.target;
    if(window.currentView !== 'sennerei_bauer' || !el || !el.dataset) return;
    if(el.dataset.np && !_npSysTastatur.has(el.id)) { _npAuf(el); return; }
    if(document.getElementById('hp-np') && el.closest && el.closest('#main-content') && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) _npZu();
    // Handy-Tastatur: Feld nach dem Aufgehen der Tastatur sichtbar machen
    setTimeout(() => _kbPruefen(), 350);
  });
  // Antippen eines Feldes öffnet den Block auch dann, wenn es schon den Fokus hatte
  document.addEventListener('click', e => {
    const el = e.target;
    if(window.currentView !== 'sennerei_bauer' || !el || !el.dataset || !el.dataset.np) return;
    if(!document.getElementById('hp-np') || _npId !== el.id) _npAuf(el);
  });
  // Weiter-/Enter-Taste der Handy-Tastatur → nächstes Feld bzw. nächster Schritt
  document.addEventListener('keydown', e => {
    if(e.key !== 'Enter' || window.currentView !== 'sennerei_bauer') return;
    const el = e.target;
    if(!el || !el.dataset || !el.dataset.np) return;
    e.preventDefault();
    const felder = _npFelder();
    const n = felder[felder.indexOf(el) + 1];
    if(n) { if(_npSysTastatur.has(n.id)) n.focus(); else { el.blur(); n.focus(); } }
    else { el.blur(); sennereiWizardWeiter(); }
  });

  // ── Handy-Tastatur offen? → kompakte Kopfzeile + Leiste direkt über der Tastatur ──
  function _kbPruefen() {
    const vv = window.visualViewport;
    const offen = !!(vv && window.currentView === 'sennerei_bauer' && !document.getElementById('hp-np') &&
      (window.innerHeight - vv.height) > 150 && document.activeElement && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName));
    document.body.classList.toggle('hp-kb-offen', offen);
    let bar = document.getElementById('hp-kb-leiste');
    if(!offen) { if(bar) bar.style.display = 'none'; return; }
    _npStil();
    if(!bar) {
      bar = document.createElement('div');
      bar.id = 'hp-kb-leiste';
      bar.addEventListener('mousedown', e => e.preventDefault());
      bar.innerHTML = '<button onclick="sennereiWizardZurueck()">◂ Zurück</button>' +
        '<button onclick="_kbNaechstes()">Nächstes Feld</button>' +
        '<button class="np-vor" onclick="sennereiWizardWeiter()">Weiter ▸</button>';
      document.body.appendChild(bar);
    }
    bar.style.display = 'flex';
    const bh = bar.getBoundingClientRect().height || 44;
    bar.style.top = Math.round(vv.offsetTop + vv.height - bh) + 'px';
    bar.style.bottom = 'auto';
    _npSichtbar(document.activeElement, vv.offsetTop + vv.height - bh);
  }
  window._kbNaechstes = function() {
    const el = document.activeElement;
    const felder = _npFelder();
    const n = felder[felder.indexOf(el) + 1];
    if(n) n.focus(); else { if(el) el.blur(); sennereiWizardWeiter(); }
  };
  if(window.visualViewport) {
    window.visualViewport.addEventListener('resize', () => _kbPruefen());
    window.visualViewport.addEventListener('scroll', () => _kbPruefen());
  }
  document.addEventListener('focusout', () => setTimeout(_kbPruefen, 200));

  // ── Butter: Klötze → kg (Klotzgewicht aus den Etiketten-Einstellungen, Vorgabe 0,5 kg) ──
  function _butterKlotzKg() {
    const g = window.hpButterKlotzKg ? parseFloat(window.hpButterKlotzKg()) : NaN;
    return g > 0 ? g : 0.5;
  }
  function _butterDiffText(kg, ziel, natur) {
    kg = parseFloat(String(kg == null ? '' : kg).replace(',', '.'));
    if(!(kg > 0)) return '';
    ziel = ziel > 0 ? ziel : 0;
    // v54.69: kleine Warnung, wenn mehr genommen wird als zusteht (Speichern bleibt erlaubt)
    if(natur) return kg > ziel + 0.001
      ? '<span style="color:#ff9632">⚠ ' + kgTxt(Math.round((kg - ziel) * 100) / 100) + ' kg mehr als der Anspruch (' + kgTxt(ziel) + ' kg)</span>' : '';
    if(ziel === 0) return '<span style="color:#ff9632">⚠ Nichts zum Abholen – ' + kgTxt(kg) + ' kg zu viel</span>';
    const diff = Math.round((kg - ziel) * 100) / 100;
    if(diff === 0) return '<span style="color:var(--green)">✓ genau die Menge zum Abholen</span>';
    return diff > 0
      ? '<span style="color:#ff9632">⚠ ' + kgTxt(diff) + ' kg mehr als zum Abholen (' + kgTxt(ziel) + ' kg)</span>'
      : '<span style="color:#6abfdb">▼ ' + kgTxt(-diff) + ' kg weniger als zum Abholen (' + kgTxt(ziel) + ' kg)</span>';
  }
  // Hinweis-Felder: Eingabe-ID → Hinweis-ID (Butter + Käse, Abgeholt + Naturalrückgabe)
  const _DIFF_FELDER = { 'sb-b-abgeholt': 'sb-b-diff', 'sb-k-abgeholt': 'sb-k-diff', 'sb-b-natabg': 'sb-b-natdiff', 'sb-k-natabg': 'sb-k-natdiff' };
  function _diffZeigen(feldId) {
    const el = document.getElementById(_DIFF_FELDER[feldId]), f = document.getElementById(feldId);
    if(el && f) el.innerHTML = _butterDiffText(f.value, parseFloat(el.dataset.ziel) || 0, el.dataset.natur === '1');
    // Ziffernblock offen → Feld samt neuer Warnung sichtbar halten
    const np = document.getElementById('hp-np');
    if(el && f && document.activeElement === f && np && np.offsetParent) _npSichtbar(f, np.getBoundingClientRect().top);
  }
  function _butterDiffZeigen() { _diffZeigen('sb-b-abgeholt'); }
  // Was dem Bauern noch zusteht (bei 2. Abholung schon Abgeholtes abziehen)
  function _restAbholen(b, art) {
    const p = b[art] || {};
    return Math.max(0, Math.round(((p.zumAbholen || 0) - (b.abgeholtAm ? (p.abgeholt || 0) : 0)) * 100) / 100);
  }
  function _restNatur(b, art) {
    const p = b[art] || {};
    return Math.max(0, Math.round(((p.naturalrAnspruch || 0) - (b.abgeholtAm ? (p.naturalrAbgeholt || 0) : 0)) * 100) / 100);
  }
  function _diffDiv(id, ziel, wert, natur) {
    return '<div id="' + id + '" data-ziel="' + ziel + '"' + (natur ? ' data-natur="1"' : '') + ' style="font-size:.78rem;margin:-.25rem 0 .6rem;min-height:1em">' + _butterDiffText(wert, ziel, natur) + '</div>';
  }
  // Klötze geändert → kg neu rechnen (kg bleibt danach von Hand änderbar)
  window.sennereiButterKlotzeEingabe = function() {
    const k = document.getElementById('sb-b-klotze'), f = document.getElementById('sb-b-abgeholt');
    if(!k || !f) return;
    const n = parseInt(k.value) || 0;
    f.value = n > 0 ? kgTxt(Math.round(n * _butterKlotzKg() * 100) / 100) : '';
    _butterDiffZeigen();
  };
  document.addEventListener('input', e => { if(e.target && _DIFF_FELDER[e.target.id]) _diffZeigen(e.target.id); });
  // Abholvorschlag mit einem Tipp übernehmen
  window.sennereiButterVorschlag = function(klotze) {
    const k = document.getElementById('sb-b-klotze');
    if(k) k.value = klotze;
    sennereiButterKlotzeEingabe();
    try { _sennereiSaveCurrentStepData(); } catch(e) {}
    if(navigator.vibrate) navigator.vibrate(15);
    const f = document.getElementById('sb-b-abgeholt');
    if(window.showSaveToast) window.showSaveToast('✓ ' + klotze + ' Klötze = ' + (f ? f.value : '') + ' kg Butter übernommen');
    const c = document.getElementById('sb-b-chargen');
    if(c) { c.focus(); _npAuf(c); }
  };

  window.sennereiWizardWeiter = function() {
    _npZu();
    _sennereiSaveCurrentStepData();
    const step = window._sennereiWizardStep || 1;
    if(step < 6) {
      window._sennereiWizardStep = step + 1;
      window._sennereiSignaturDirty = false;
      if(typeof render === 'function') render();
    }
  };
  window.sennereiWizardZurueck = function() {
    _npZu();
    _sennereiSaveCurrentStepData();
    const step = window._sennereiWizardStep || 1;
    if(step > 1) {
      window._sennereiWizardStep = step - 1;
      window._sennereiSignaturDirty = false;
      if(typeof render === 'function') render();
    }
  };

  // Letzte Tagesmilch aller Kühe eines Bauern berechnen (aus window.milchEintraege + window.kuehe)
  function _sennereiTagesmilchFuerBauer(bauerName) {
    const kuehe = window.kuehe || {};
    const eintraege = window.milchEintraege || {};
    const bauerNameNorm = normalisierName(bauerName);
    // Kühe dieses Bauern finden — NUR exakter Namens-Match (nach Normalisierung).
    // KEIN Substring-Fallback mehr — sonst würde z.B. „Haslwanter Thomas" auch
    // die Kühe von „Haslwanter Robert" mitziehen (Datenschutz!).
    const meineKuehe = Object.entries(kuehe).filter(([, k]) => {
      return normalisierName(k.bauer || '') === bauerNameNorm;
    });
    if(!meineKuehe.length) return null;
    const _mW = window.milchWert || function(v){ return typeof v === 'number' ? v : (v && v.wert != null ? parseFloat(v.wert)||0 : parseFloat(v)||0); };
    // Für jede Kuh: letzte morgens + letzte abends Werte finden
    let sumTagesmilch = 0;
    let kuhCount = 0;
    let kuehePergreifTag = [];
    meineKuehe.forEach(([kid, k]) => {
      let letzterM = 0, letzterA = 0, tsM = 0, tsA = 0;
      Object.values(eintraege).forEach(e => {
        if(!e || !e.prokuh || !e.datum) return;
        const val = _mW(e.prokuh[kid]);
        if(val <= 0) return;
        if((e.zeit || 'morgen') === 'abend') {
          if(e.datum > tsA) { letzterA = val; tsA = e.datum; }
        } else {
          if(e.datum > tsM) { letzterM = val; tsM = e.datum; }
        }
      });
      const tages = letzterM + letzterA;
      // v54.58: Wird die Kuh noch gemolken? Trocken / trockengestellt / Trockenstell-Behandlung
      // nach der letzten Messung / vorzeitig abgetrieben → KEINE (alte) Milch mehr anzeigen.
      const letzteMessung = Math.max(tsM, tsA);
      const trockenBeh = Object.values(window.behandlungen || {}).some(bh => bh && bh.kuhId === kid && bh.datum &&
        window.hpIstTrockenstellBehandlung && window.hpIstTrockenstellBehandlung(bh) &&
        new Date(bh.datum).setHours(0,0,0,0) >= new Date(letzteMessung || 0).setHours(0,0,0,0));
      let status = '';
      if(k.vorzeitigAbtrieb && k.vorzeitigAbtrieb.datum) status = 'abgetrieben';
      else if(k.laktation === 'trocken' || k.laktation === 'trockengestellt' || trockenBeh) status = 'trocken';
      if(status) {
        kuehePergreifTag.push({ nr: k.nr, name: k.name, status });
      } else if(tages > 0) {
        sumTagesmilch += tages;
        kuhCount++;
        kuehePergreifTag.push({ nr: k.nr, name: k.name, m: letzterM, a: letzterA, tages });
      }
    });
    // gemolkene Kühe zuerst, dann trocken/abgetrieben – jeweils nach Nummer
    kuehePergreifTag.sort((x, y) => (!!x.status - !!y.status) || (parseInt(x.nr) || 0) - (parseInt(y.nr) || 0));
    return { sum: sumTagesmilch, count: kuhCount, kuehe: kuehePergreifTag, gesamtKuehe: meineKuehe.length };
  }

  // ══════════════════════════════════════════════════════════════════════════════
  // BAUER-DETAIL / ABHOLUNGS-FORMULAR
  // ══════════════════════════════════════════════════════════════════════════════
  window.renderSennereiBauer = function() {
    const wid = window._sennereiAktiveWoche;
    const bid = window._sennereiAktiverBauer;
    const woche = findeWoche(wid);
    if(!woche || !woche.bauern || !woche.bauern[bid]) {
      return `
        <div class="page-header"><h2>🥛 Bauer</h2><button class="btn-secondary" onclick="navigate('sennerei_woche')">← Zurück</button></div>
        <div class="empty-state">Bauer nicht gefunden. <a onclick="navigate('sennerei_woche')" style="color:var(--gold);cursor:pointer">Zurück zur Woche</a></div>
      `;
    }
    const b = woche.bauern[bid];
    const step = window._sennereiWizardStep || 1;
    const data = window._sennereiWizardData || {};
    setTimeout(_npNachRender, 0);   // v54.63: Ziffernblock nach neuem Zeichnen wieder an das Feld hängen

    const stepNames = ['Übersicht', 'Butter', 'Käse', 'Zwischenbilanz', 'Unterschrift', 'Bestätigung'];
    const stepIndicator = '<div class="sb-wiz-steps" style="display:flex;justify-content:center;gap:.3rem;margin-bottom:.8rem">' +
      stepNames.map((n, i) => {
        const active = (i + 1) === step;
        const done = (i + 1) < step;
        return '<div style="flex:1;max-width:60px;text-align:center;padding:.3rem;border-radius:8px;background:' +
          (active ? 'var(--gold)' : done ? 'rgba(77,184,78,.2)' : 'var(--bg3)') +
          ';border:1px solid ' + (active ? 'var(--gold)' : 'var(--border)') +
          ';font-size:.65rem;color:' + (active ? '#0a0800' : done ? 'var(--green)' : 'var(--text3)') +
          ';font-weight:' + (active ? '700' : '400') + '">' + (i+1) + '</div>';
      }).join('') +
    '</div>';

    let body = '';
    let footerButtons = '';
    switch(step) {
      case 1: body = _wizardStep1(b, woche); break;
      case 2: body = _wizardStep2Butter(b, data); break;
      case 3: body = _wizardStep3Kaese(b, data); break;
      case 4: body = _wizardStep4Zwischen(b, data); break;
      case 5: body = _wizardStep5Signatur(b, data); break;
      case 6: body = _wizardStep6Final(b, data); break;
    }
    if(step === 1) {
      footerButtons = `<button class="btn-secondary" style="flex:1" onclick="navigate('sennerei_woche')">Abbrechen</button>
                      <button class="btn-primary" style="flex:1" onclick="sennereiWizardWeiter()">Weiter ▸</button>`;
    } else if(step < 6) {
      footerButtons = `<button class="btn-secondary" style="flex:1" onclick="sennereiWizardZurueck()">◂ Zurück</button>
                      <button class="btn-primary" style="flex:1" onclick="sennereiWizardWeiter()">Weiter ▸</button>`;
    } else {
      const istNachfolge = !!(b && b.abgeholtAm);
      const saveLabel = istNachfolge ? '✓ Zusätzliche Abholung speichern' : '✓ Abholung speichern';
      footerButtons = `<button class="btn-secondary" style="flex:1" onclick="sennereiWizardZurueck()">◂ Zurück</button>
                      <button class="btn-primary" style="flex:1;background:var(--green)" onclick="sennereiWizardFinalSpeichern()">${saveLabel}</button>`;
    }

    // Header-Save-/Weiter-Button (immer sichtbar, auch bei offener Tastatur)
    let headerAction = '';
    if(step === 1) {
      headerAction = '<button onclick="sennereiWizardWeiter()" style="background:var(--gold);color:#000;border:none;padding:.55rem 1rem;border-radius:10px;font-size:.9rem;font-weight:800;cursor:pointer;font-family:inherit;white-space:nowrap;box-shadow:0 2px 8px rgba(212,168,75,.35)">Weiter ▸</button>';
    } else if(step < 6) {
      headerAction = '<button onclick="sennereiWizardWeiter()" style="background:var(--gold);color:#000;border:none;padding:.55rem 1rem;border-radius:10px;font-size:.9rem;font-weight:800;cursor:pointer;font-family:inherit;white-space:nowrap;box-shadow:0 2px 8px rgba(212,168,75,.35)">Weiter ▸</button>';
    } else {
      const istN = !!(b && b.abgeholtAm);
      headerAction = '<button onclick="sennereiWizardFinalSpeichern()" style="background:var(--green);color:#000;border:none;padding:.55rem 1rem;border-radius:10px;font-size:.9rem;font-weight:800;cursor:pointer;font-family:inherit;white-space:nowrap;box-shadow:0 2px 8px rgba(77,184,78,.35)">' + (istN ? '✓ Speichern (+)' : '✓ Speichern') + '</button>';
    }
    return `
      <div class="page-header sb-wiz-head" style="display:flex;align-items:center;justify-content:space-between;gap:.4rem;flex-wrap:nowrap">
        <h2 style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin:0;font-size:1.35rem">🥛 ${b.name}</h2>
        ${headerAction}
        <button class="btn-secondary" onclick="navigate('sennerei_woche')" style="padding:.55rem .9rem">✕</button>
      </div>
      ${stepIndicator}
      <div class="sb-wiz-schritt" style="background:var(--bg3);border:1px solid var(--border);border-radius:10px;padding:.4rem .7rem;margin-bottom:.6rem;font-size:.75rem;color:var(--text3);text-align:center">
        Schritt ${step} / 6 · <b style="color:var(--gold)">${stepNames[step-1]}</b>
      </div>
      ${body}
      <div class="form-actions sb-wiz-foot" style="position:sticky;bottom:0;background:linear-gradient(180deg,transparent,var(--bg) 30%);padding-top:1rem">
        ${footerButtons}
      </div>
    `;
  };

  // ─── Step 1: Übersicht ─────────────────────────────────────────────────────
  function _wizardStep1(b, woche) {
    const k = b.kaese || {};
    const bt = b.butter || {};
    const isAbgeholt = !!b.abgeholtAm;
    const tm = _sennereiTagesmilchFuerBauer(b.name);
    let tagesmilchHtml = '';
    if(tm && tm.kuehe.length > 0) {
      const kuhZeilen = tm.kuehe.map(k => `<div style="display:flex;justify-content:space-between;gap:.4rem;flex-wrap:wrap;padding:.2rem .3rem;font-size:.8rem;border-bottom:1px solid var(--border)${k.status ? ';opacity:.6' : ''}">
        <span>#${k.nr} ${k.name||''}</span>
        ${k.status
          ? `<span style="color:#6abfdb;font-weight:700">${k.status === 'trocken' ? '💧 trocken' : '↓ abgetrieben'}</span>`
          : `<span style="color:var(--text3)">M ${k.m||'–'}L · A ${k.a||'–'}L · <b style="color:var(--gold)">T ${Math.round(k.tages*10)/10}L</b></span>`}
      </div>`).join('');
      tagesmilchHtml = `
        <div class="section-title">🥛 Letzte Tagesmilch (${tm.count} von ${tm.gesamtKuehe} Kühen gemolken)</div>
        <div class="card-section" style="padding:.3rem;margin-bottom:.8rem">
          ${kuhZeilen}
          <div style="padding:.4rem .3rem;font-weight:700;color:var(--gold);border-top:2px solid var(--gold);margin-top:.2rem">
            SUMME: ${Math.round(tm.sum*10)/10} L
          </div>
        </div>`;
    } else {
      tagesmilchHtml = '<div class="card-section" style="padding:.6rem;margin-bottom:.8rem;color:var(--text3);font-size:.85rem;text-align:center">Keine Kuh-Zuordnung für „' + b.name + '" gefunden</div>';
    }
    // Reste (Anspruch - Abgeholt) — wichtig bei mehrfach-Abholung
    const restK = Math.max(0, Math.round(((k.zumAbholen||0) - (k.abgeholt||0)) * 100) / 100);
    const restB = Math.max(0, Math.round(((bt.zumAbholen||0) - (bt.abgeholt||0)) * 100) / 100);
    // Historie einzelner Abholungen (falls mehrfach)
    const abholungen = Object.values(b.abholungen || {}).filter(Boolean);
    const _wid = woche && woche.id, _bid = window._sennereiAktiverBauer;
    if(abholungen.some(a => a.signiert) && _wid && !_sigCache[_wid]) {
      ladeUnterschriften(_wid).then(() => { if(window.currentView === 'sennerei_bauer' && typeof render === 'function') render(); });
    }
    const historieHtml = abholungen.length > 0 ? `
      <div class="section-title">📋 Bisherige Abholungen (${abholungen.length})</div>
      <div class="card-section" style="padding:.4rem;margin-bottom:.8rem">
        ${abholungen.map((a, idx) => `
          <div style="padding:.4rem .5rem;border-bottom:${idx < abholungen.length-1 ? '1px solid var(--border)' : 'none'};font-size:.83rem">
            <div style="display:flex;justify-content:space-between;color:var(--text3);font-size:.72rem;margin-bottom:.2rem">
              <span>${new Date(a.ts).toLocaleString('de-AT',{weekday:'short',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}</span>
              <span>${(a.signaturPng || a.signiert) ? '✍ signiert' : '<span style="color:var(--orange)">ohne Unterschrift</span>'}</span>
            </div>
            ${(a.kaese && a.kaese.abgeholt) ? `<div>🧀 ${kgTxt(a.kaese.abgeholt)} kg${a.kaese.naturalrAbgeholt?' (+ '+kgTxt(a.kaese.naturalrAbgeholt)+' Natur)':''}${(a.kaese.chargen||[]).length?' · '+a.kaese.chargen.join(', '):''}</div>` : ''}
            ${(a.butter && a.butter.abgeholt) ? `<div>🧈 ${kgTxt(a.butter.abgeholt)} kg${a.butter.naturalrAbgeholt?' (+ '+kgTxt(a.butter.naturalrAbgeholt)+' Natur)':''}${(a.butter.chargen||[]).length?' · '+a.butter.chargen.join(', '):''}</div>` : ''}
            ${sigSrc(_wid, _bid, a) ? `<img src="${sigSrc(_wid, _bid, a)}" alt="Unterschrift" style="display:block;max-height:44px;max-width:180px;margin-top:.3rem;background:#fff;border-radius:4px;padding:2px">` : ''}
          </div>`).join('')}
      </div>` : '';

    return `
      ${isAbgeholt ? `
        <div style="background:rgba(77,184,78,.15);border:1px solid var(--green);padding:.5rem .7rem;border-radius:8px;margin-bottom:.7rem;color:var(--green);font-size:.85rem;font-weight:600">
          ✓ Bereits ${abholungen.length}× abgeholt · letzte: ${new Date(b.abgeholtAm).toLocaleString('de-AT')}
        </div>` : ''}
      <div class="section-title">📦 ${isAbgeholt ? 'Rest offen' : 'Zum Abholen'}</div>
      <div class="card-section" style="padding:.7rem;margin-bottom:.8rem">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:.6rem;font-size:.9rem">
          <div>🧀 <b>Käse:</b> ${kgTxt(isAbgeholt ? restK : (k.zumAbholen||0))} kg${isAbgeholt ? ' <span style="color:var(--text3);font-size:.75rem">von ' + kgTxt(k.zumAbholen) + ' kg</span>' : ''}</div>
          <div>🧈 <b>Butter:</b> ${kgTxt(isAbgeholt ? restB : (bt.zumAbholen||0))} kg${isAbgeholt ? ' <span style="color:var(--text3);font-size:.75rem">von ' + kgTxt(bt.zumAbholen) + ' kg</span>' : ''}</div>
          ${k.naturalrAnspruch ? '<div style="color:#ff9632;font-size:.8rem">Naturalr. Käse: ' + k.naturalrAnspruch + ' kg</div>' : '<div></div>'}
          ${bt.naturalrAnspruch ? '<div style="color:#ff9632;font-size:.8rem">Naturalr. Butter: ' + bt.naturalrAnspruch + ' kg</div>' : '<div></div>'}
        </div>
      </div>
      ${historieHtml}
      ${tagesmilchHtml}
    `;
  }

  // ─── Step 2: Butter ────────────────────────────────────────────────────────
  function _wizardStep2Butter(b, data) {
    const bt = b.butter || {};
    const d = data.butter || {};
    const klotzeVorschlag = bt.klotze || 0;   // aus PDF
    const chargenChips = _sennereiChargenChips('butter', 'sb-b-chargen');
    // v54.63: Klötze erfassen, kg = Klötze × Klotzgewicht (Einstellung bei den Butter-Etiketten)
    const gewicht = _butterKlotzKg();
    const ziel = _restAbholen(b, 'butter');
    const vorschlagKl = (!b.abgeholtAm && parseInt(klotzeVorschlag) > 0) ? parseInt(klotzeVorschlag) : (ziel > 0 ? Math.ceil(ziel / gewicht - 0.001) : 0);
    const vorschlagKg = Math.round(vorschlagKl * gewicht * 100) / 100;
    return `
      <div class="section-title">🧈 Butter</div>
      <div class="card-section" style="padding:.7rem .8rem;margin-bottom:.8rem">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:.4rem;font-size:.85rem;margin-bottom:.7rem">
          <div style="color:var(--text3)">Verkauf%: <b style="color:var(--text)">${bt.verkProzent||0}%</b></div>
          <div style="color:var(--text3)">Zum Abholen: <b style="color:var(--gold)">${bt.zumAbholen||0} kg</b></div>
          <div style="color:var(--text3);grid-column:1/-1">
            📌 <b style="color:#ff9632;font-size:1rem">Abholvorschlag: ${klotzeVorschlag} Klötze</b>
            <span style="font-size:.72rem;color:var(--text3);font-weight:400">(aus PDF)</span>
          </div>
        </div>
        ${vorschlagKl > 0 ? `<button type="button" class="btn-primary" onclick="sennereiButterVorschlag(${vorschlagKl})" style="width:100%;white-space:normal;margin-bottom:.7rem">✓ Vorschlag übernehmen: ${vorschlagKl} Klötze = ${kgTxt(vorschlagKg)} kg</button>` : ''}
        <label class="inp-label">Klötze (Stück) — je ${kgTxt(gewicht)} kg</label>
        <input id="sb-b-klotze" class="inp" type="text" inputmode="none" data-np="int" enterkeyhint="next" autocomplete="off" value="${d.klotze || ''}" oninput="sennereiButterKlotzeEingabe()" style="margin-bottom:.5rem" />
        <label class="inp-label">Tatsächlich abgeholt (kg)</label>
        ${kgFeld('sb-b-abgeholt', d.abgeholt, '')}
        <div id="sb-b-diff" data-ziel="${ziel}" style="font-size:.78rem;margin:-.25rem 0 .6rem;min-height:1em">${_butterDiffText(d.abgeholt, ziel)}</div>
        <label class="inp-label">Chargen (Produktionsdatum, kommagetrennt) — z.B. 1208, 1508</label>
        <input id="sb-b-chargen" class="inp" type="text" inputmode="none" data-np="charge" enterkeyhint="next" autocomplete="off" placeholder="z.B. 1208, 1508" value="${d.chargen || ''}" style="margin-bottom:.4rem" />
        ${chargenChips}
        ${bt.naturalrAnspruch ? `<label class="inp-label" style="margin-top:.6rem">Naturalrückgabe abgeholt (kg) — Anspruch: ${kgTxt(bt.naturalrAnspruch)} kg</label>
          ${kgFeld('sb-b-natabg', d.naturalrAbgeholt, '')}${_diffDiv('sb-b-natdiff', _restNatur(b, 'butter'), d.naturalrAbgeholt, true)}` : '<input type="hidden" id="sb-b-natabg" value="0" />'}
      </div>
    `;
  }

  // ─── Step 3: Käse ──────────────────────────────────────────────────────────
  function _wizardStep3Kaese(b, data) {
    const k = b.kaese || {};
    const d = data.kaese || {};
    const abholvorschlagK = k.zumAbholen || 0;   // aus PDF
    const chargenChips = _sennereiChargenChips('kaese', 'sb-k-chargen');
    return `
      <div class="section-title">🧀 Käse</div>
      <div class="card-section" style="padding:.7rem .8rem;margin-bottom:.8rem">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:.4rem;font-size:.85rem;margin-bottom:.7rem">
          <div style="color:var(--text3)">Verkauf%: <b style="color:var(--text)">${k.verkProzent||0}%</b></div>
          <div style="color:var(--text3)">Zum Abholen: <b style="color:var(--gold)">${k.zumAbholen||0} kg</b></div>
          <div style="color:var(--text3);grid-column:1/-1">
            📌 <b style="color:#ff9632;font-size:1rem">Abholvorschlag: ${abholvorschlagK} kg</b>
            <span style="font-size:.72rem;color:var(--text3);font-weight:400">(aus PDF)</span>
          </div>
        </div>
        <label class="inp-label">Laib (Stück)</label>
        <input id="sb-k-klotze" class="inp" type="text" inputmode="none" data-np="int" enterkeyhint="next" autocomplete="off" value="${d.klotze || ''}" style="margin-bottom:.5rem" />
        <label class="inp-label">Tatsächlich abgeholt (kg)</label>
        ${kgFeld('sb-k-abgeholt', d.abgeholt, abholvorschlagK)}
        ${_diffDiv('sb-k-diff', _restAbholen(b, 'kaese'), d.abgeholt, false)}
        <label class="inp-label">Chargen (Produktionsdatum, kommagetrennt) — z.B. 1208, 1508</label>
        <input id="sb-k-chargen" class="inp" type="text" inputmode="none" data-np="charge" enterkeyhint="next" autocomplete="off" placeholder="z.B. 1208, 1508" value="${d.chargen || ''}" style="margin-bottom:.4rem" />
        ${chargenChips}
        ${k.naturalrAnspruch ? `<label class="inp-label" style="margin-top:.6rem">Naturalrückgabe abgeholt (kg) — Anspruch: ${kgTxt(k.naturalrAnspruch)} kg</label>
          ${kgFeld('sb-k-natabg', d.naturalrAbgeholt, '')}${_diffDiv('sb-k-natdiff', _restNatur(b, 'kaese'), d.naturalrAbgeholt, true)}` : '<input type="hidden" id="sb-k-natabg" value="0" />'}
      </div>
    `;
  }

  // ── Helper: Chargen-Chips aus letzten Produktionen ──
  // Chargen = Produktionsdatum (z.B. „1208" = 12.08.)
  // Wird aus Sennerei-Produktion-Blatt gelesen (kaeseCharge / butterCharge)
  function _sennereiChargenChips(art, inputId) {
    const feldName = art === 'kaese' ? 'kaeseCharge' : 'butterCharge';
    const einträge = Object.values(window.sennereiProduktion || {})
      .filter(e => e && e[feldName])
      .sort((a,b) => (b.datumTs || 0) - (a.datumTs || 0))
      .slice(0, 20);
    const gesehen = new Set();
    const chips = [];
    einträge.forEach(e => {
      const raw = String(e[feldName]).trim();
      if(!raw || gesehen.has(raw)) return;
      gesehen.add(raw);
      chips.push({ label: raw, datum: e.datum });
    });
    if(chips.length === 0) return '<div style="font-size:.72rem;color:var(--text3);padding:.3rem 0">Keine Chargen aus der Produktion vorhanden. Trage Chargen manuell ein.</div>';
    return '<div style="font-size:.68rem;color:var(--text3);letter-spacing:.05em;text-transform:uppercase;margin:.3rem 0 .3rem">Chargen aus Produktion · Tap = hinzufügen</div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:.35rem">' +
        chips.map(c => `<button type="button" onclick="_sennereiChargeAdd('${inputId}','${c.label.replace(/'/g,"\\'")}')" style="background:rgba(212,168,75,.1);color:var(--gold);border:1.5px solid rgba(212,168,75,.35);border-radius:8px;padding:.5rem .75rem;font-size:.9rem;font-weight:700;cursor:pointer;font-family:inherit;-webkit-tap-highlight-color:transparent" onmousedown="event.preventDefault()">${c.label}</button>`).join('') +
      '</div>';
  }
  window._sennereiChargenChips = _sennereiChargenChips;

  window._sennereiChargeAdd = function(inputId, charge) {
    const inp = document.getElementById(inputId);
    if(!inp) return;
    const cur = (inp.value || '').trim();
    const list = cur ? cur.split(/[,;]/).map(s => s.trim()).filter(Boolean) : [];
    if(list.includes(charge)) return;   // schon drin
    list.push(charge);
    inp.value = list.join(', ');
    if(navigator.vibrate) navigator.vibrate(12);
  };

  // ─── Step 4: Zwischen-Übersicht ────────────────────────────────────────────
  function _wizardStep4Zwischen(b, data) {
    const k = data.kaese || {};
    const bt = data.butter || {};
    const chargenB = String(bt.chargen||'').trim();
    const chargenK = String(k.chargen||'').trim();
    return `
      <div class="section-title">📋 Zwischenbilanz</div>
      <div class="card-section" style="padding:.7rem .8rem;margin-bottom:.8rem">
        <div style="font-weight:700;color:var(--gold);margin-bottom:.3rem">🧈 Butter</div>
        <div style="font-size:.9rem;padding-left:.5rem">
          ${bt.klotze ? 'Klötze: <b>' + bt.klotze + '</b><br>' : ''}Abgeholt: <b>${kgTxt(bt.abgeholt)} kg</b><br>
          ${bt.naturalrAbgeholt ? 'Naturalrückgabe: <b>' + kgTxt(bt.naturalrAbgeholt) + ' kg</b><br>' : ''}
          ${chargenB ? 'Chargen: ' + chargenB + '<br>' : ''}
        </div>
        <div style="font-weight:700;color:var(--gold);margin:.7rem 0 .3rem">🧀 Käse</div>
        <div style="font-size:.9rem;padding-left:.5rem">
          Laib: <b>${k.klotze||0}</b><br>
          Abgeholt: <b>${kgTxt(k.abgeholt)} kg</b><br>
          ${k.naturalrAbgeholt ? 'Naturalrückgabe: <b>' + kgTxt(k.naturalrAbgeholt) + ' kg</b><br>' : ''}
          ${chargenK ? 'Chargen: ' + chargenK + '<br>' : ''}
        </div>
      </div>
      <div style="font-size:.8rem;color:var(--text3);text-align:center;padding:.5rem">
        Sind die Werte korrekt? Falls nein → mit „◂ Zurück" korrigieren.<br>
        Sonst → „Weiter ▸" zur Unterschrift.
      </div>
    `;
  }

  // ─── Step 5: Unterschrift ──────────────────────────────────────────────────
  function _wizardStep5Signatur(b, data) {
    const existing = data.signaturPng;
    return `
      <div class="section-title">✍ Unterschrift ${b.name}</div>
      <div class="card-section" style="padding:.5rem;margin-bottom:.8rem">
        <div style="background:#ffffff;border:2px dashed #d4a84b;border-radius:10px;position:relative;height:min(60vh,500px);touch-action:none;overflow:hidden">
          <canvas id="sb-signatur-canvas" style="display:block;width:100%;height:100%;cursor:crosshair;touch-action:none"></canvas>
          ${existing ? '<img id="sb-signatur-existing" src="' + existing + '" style="position:absolute;top:0;left:0;width:100%;height:100%;object-fit:contain;pointer-events:none;opacity:.6" />' : ''}
        </div>
        <div style="display:flex;gap:.4rem;margin-top:.5rem">
          <button class="btn-secondary" style="flex:1;padding:.6rem" onclick="sennereiSignaturLoeschen()">🗑 Löschen</button>
          <span style="flex:2;text-align:center;color:var(--text3);font-size:.8rem;align-self:center">Mit Finger unterschreiben</span>
        </div>
      </div>
    `;
  }

  // ─── Step 6: Final-Übersicht ──────────────────────────────────────────────
  function _wizardStep6Final(b, data) {
    const k = data.kaese || {};
    const bt = data.butter || {};
    const sig = data.signaturPng;
    const warn = [];
    const zuViel = (wert, ziel, txt) => { const w = Math.round(((+wert || 0) - ziel) * 100) / 100; if(w > 0.001) warn.push(txt + ': ' + kgTxt(w) + ' kg mehr als zusteht'); };
    zuViel(bt.abgeholt, _restAbholen(b, 'butter'), 'Butter');
    zuViel(bt.naturalrAbgeholt, _restNatur(b, 'butter'), 'Butter Naturalrückgabe');
    zuViel(k.abgeholt, _restAbholen(b, 'kaese'), 'Käse');
    zuViel(k.naturalrAbgeholt, _restNatur(b, 'kaese'), 'Käse Naturalrückgabe');
    return `
      ${warn.length ? '<div style="background:rgba(255,150,50,.12);border:1px solid #ff9632;color:#ff9632;border-radius:8px;padding:.5rem .7rem;margin-bottom:.7rem;font-size:.85rem">⚠ ' + warn.join('<br>⚠ ') + '<div style="color:var(--text3);font-size:.75rem;margin-top:.2rem">Speichern ist trotzdem möglich.</div></div>' : ''}
      <div class="section-title">✓ Alle Werte auf einen Blick</div>
      <div class="card-section" style="padding:.7rem .8rem;margin-bottom:.7rem">
        <div style="font-size:1rem;font-weight:700;color:var(--gold);margin-bottom:.4rem">${b.name}</div>
        <div style="font-weight:700;margin-bottom:.2rem">🧈 Butter</div>
        <div style="font-size:.9rem;padding-left:.5rem;margin-bottom:.5rem">
          ${bt.klotze ? 'Klötze: <b>' + bt.klotze + '</b> · ' : ''}Abgeholt: <b>${kgTxt(bt.abgeholt)} kg</b>${bt.naturalrAbgeholt ? ' · Naturalr.: <b>' + kgTxt(bt.naturalrAbgeholt) + ' kg</b>' : ''}${bt.chargen ? '<br>Chargen: ' + bt.chargen : ''}
        </div>
        <div style="font-weight:700;margin-bottom:.2rem">🧀 Käse</div>
        <div style="font-size:.9rem;padding-left:.5rem;margin-bottom:.5rem">
          Laib: <b>${k.klotze||0}</b> · Abgeholt: <b>${kgTxt(k.abgeholt)} kg</b>${k.naturalrAbgeholt ? ' · Naturalr.: <b>' + kgTxt(k.naturalrAbgeholt) + ' kg</b>' : ''}${k.chargen ? '<br>Chargen: ' + k.chargen : ''}
        </div>
      </div>
      <div class="section-title">✍ Unterschrift</div>
      <div class="card-section" style="padding:.5rem;margin-bottom:.8rem">
        ${sig ? '<img src="' + sig + '" style="width:100%;max-height:120px;object-fit:contain;background:white;border-radius:6px" />' : '<div style="color:#ff9632;padding:.5rem;text-align:center;font-size:.85rem">⚠ Keine Unterschrift vorhanden</div>'}
      </div>
      <div style="font-size:.85rem;color:var(--gold);text-align:center;padding:.5rem;font-weight:600">
        Jetzt „✓ Abholung speichern" drücken um fertigzustellen.
      </div>
    `;
  }

  // Final speichern (nur Step 6)
  window.sennereiWizardFinalSpeichern = async function() {
    _sennereiSaveCurrentStepData();
    const wid = window._sennereiAktiveWoche;
    const bid = window._sennereiAktiverBauer;
    const data = window._sennereiWizardData || {};
    if(!wid || !bid) return;
    const woche = findeWoche(wid);
    if(!woche || !woche.bauern[bid]) { alert('Bauer nicht gefunden'); return; }
    if(!data.signaturPng) {
      if(!confirm('Keine Unterschrift vorhanden. Trotzdem speichern?')) return;
    }
    const btn = document.querySelector('button.btn-primary[onclick*="sennereiWizardFinalSpeichern"]');
    if(btn) { btn.disabled = true; btn.textContent = '⏳ Speichere…'; }
    try {
      const chargenB = String(data.butter.chargen || '').split(/[,;]/).map(s => s.trim()).filter(Boolean);
      const chargenK = String(data.kaese.chargen || '').split(/[,;]/).map(s => s.trim()).filter(Boolean);

      // ZUSATZ-Mengen dieser Abholung
      const _pos = v => Math.max(0, parseFloat(v) || 0);   // v54.70: keine negativen Abholungen
      const zusatzK = {
        klotze: Math.max(0, parseInt(data.kaese.klotze) || 0),
        abgeholt: _pos(data.kaese.abgeholt),
        naturalrAbgeholt: _pos(data.kaese.naturalrAbgeholt),
        chargen: chargenK
      };
      const zusatzB = {
        klotze: Math.max(0, parseInt(data.butter.klotze) || 0),
        abgeholt: _pos(data.butter.abgeholt),
        naturalrAbgeholt: _pos(data.butter.naturalrAbgeholt),
        chargen: chargenB
      };

      // KUMULIEREN mit bestehenden Werten (bei Nachfolge-Abholung)
      const bAlt = woche.bauern[bid];
      const kAlt = bAlt.kaese || {};
      const bkAlt = bAlt.butter || {};
      const _uniq = (arr) => [...new Set(arr.filter(Boolean))];

      const kaeseUpdate = {
        // Erste Abholung: Laib-Zahl aus PDF ist nur Vorschlag → nicht dazuzählen
        klotze: (bAlt.abgeholtAm ? (parseInt(kAlt.klotze) || 0) : 0) + zusatzK.klotze,
        abgeholt: Math.round(((parseFloat(kAlt.abgeholt) || 0) + zusatzK.abgeholt) * 100) / 100,
        naturalrAbgeholt: Math.round(((parseFloat(kAlt.naturalrAbgeholt) || 0) + zusatzK.naturalrAbgeholt) * 100) / 100,
        chargen: _uniq([...(kAlt.chargen || []), ...zusatzK.chargen]),
        zumAbholen: kAlt.zumAbholen || 0,
        naturalrAnspruch: kAlt.naturalrAnspruch || 0,
        verkProzent: kAlt.verkProzent || 0
      };
      const butterUpdate = {
        klotze: parseInt(bkAlt.klotze) || 0,   // = Klötze-Vorschlag aus PDF (bleibt unverändert)
        klotzeAbgeholt: (bAlt.abgeholtAm ? (parseInt(bkAlt.klotzeAbgeholt) || 0) : 0) + zusatzB.klotze,   // v54.63: tatsächlich abgeholte Klötze
        abgeholt: Math.round(((parseFloat(bkAlt.abgeholt) || 0) + zusatzB.abgeholt) * 100) / 100,
        naturalrAbgeholt: Math.round(((parseFloat(bkAlt.naturalrAbgeholt) || 0) + zusatzB.naturalrAbgeholt) * 100) / 100,
        chargen: _uniq([...(bkAlt.chargen || []), ...zusatzB.chargen]),
        zumAbholen: bkAlt.zumAbholen || 0,
        naturalrAnspruch: bkAlt.naturalrAnspruch || 0,
        verkProzent: bkAlt.verkProzent || 0
      };

      const path = 'sennerei/wochen/' + wid + '/bauern/' + bid;
      const uid = firebase.auth && firebase.auth().currentUser && firebase.auth().currentUser.uid;
      const nowTs = Date.now();

      // Neuer Historien-Eintrag (Unterschrift separat unter SIG_ROOT)
      const sigKey = data.signaturPng ? String(nowTs) : null;
      const neueAbholung = {
        ts: nowTs,
        kaese: zusatzK,
        butter: zusatzB,
        signiert: sigKey,
        byUser: uid || null
      };
      const alleAbholungen = [...Object.values(bAlt.abholungen || {}).filter(Boolean), neueAbholung];

      const _retry = window.withAuthRetry || (async fn => await fn());
      await _retry(() => firebase.database().ref(path + '/kaese').update(kaeseUpdate));
      await _retry(() => firebase.database().ref(path + '/butter').update(butterUpdate));
      if(sigKey) {
        await _retry(() => firebase.database().ref(SIG_ROOT + '/' + wid + '/' + bid + '/' + sigKey).set(data.signaturPng));
        _sigCache[wid] = _sigCache[wid] || {};
        _sigCache[wid][bid] = Object.assign({}, _sigCache[wid][bid] || {}, { [sigKey]: data.signaturPng });
      }
      await _retry(() => firebase.database().ref(path).update({
        unterschriftPng: null,                          // Legacy-Feld nicht mehr befüllen
        abholungen: alleAbholungen,                    // Historie (ohne Bilder)
        abgeholtAm: nowTs,                              // Letzte Abholung
        abgeholtVon: uid || null
      }));
      // Lokal spiegeln
      Object.assign(woche.bauern[bid].kaese || {}, kaeseUpdate);
      Object.assign(woche.bauern[bid].butter || {}, butterUpdate);
      woche.bauern[bid].unterschriftPng = null;
      woche.bauern[bid].abholungen = alleAbholungen;
      woche.bauern[bid].abgeholtAm = nowTs;
      woche.bauern[bid].abgeholtVon = uid;
      window._sennereiSignaturDirty = false;
      const nachfolgeText = alleAbholungen.length > 1 ? ' (' + alleAbholungen.length + '. Mal)' : '';
      if(window.showSaveToast) window.showSaveToast('✓ Abholung ' + woche.bauern[bid].name + nachfolgeText + ' gespeichert');
      if(navigator.vibrate) navigator.vibrate([30,10,30]);
      if(typeof navigate === 'function') navigate('sennerei_woche');
    } catch(err) {
      console.error('[Sennerei] Speichern fail:', err);
      alert('Fehler beim Speichern:\n\n' + (err.message||err));
      if(btn) { btn.disabled = false; btn.textContent = '✓ Abholung speichern'; }
    }
  };

  // ══════════════════════════════════════════════════════════════════════════════
  // TOUCH-SIGNATUR (Canvas)
  // ══════════════════════════════════════════════════════════════════════════════
  function _initSignatur() {
    const canvas = document.getElementById('sb-signatur-canvas');
    if(!canvas || canvas.dataset._init === '1') return;
    canvas.dataset._init = '1';
    const ctx = canvas.getContext('2d');
    // Canvas-Auflösung an DPR anpassen
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.scale(dpr, dpr);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#0a1a04';
    let drawing = false;
    let lastX = 0, lastY = 0;

    const getPos = (e) => {
      const r = canvas.getBoundingClientRect();
      const p = (e.touches && e.touches[0]) || e;
      return { x: p.clientX - r.left, y: p.clientY - r.top };
    };
    const start = (e) => {
      e.preventDefault();
      drawing = true;
      window._sennereiSignaturDirty = true;
      // Existing signature image ausblenden sobald neu gezeichnet wird
      const img = document.getElementById('sb-signatur-existing');
      if(img) img.style.display = 'none';
      const pos = getPos(e);
      lastX = pos.x; lastY = pos.y;
      ctx.beginPath();
      ctx.moveTo(lastX, lastY);
    };
    const move = (e) => {
      if(!drawing) return;
      e.preventDefault();
      const pos = getPos(e);
      ctx.lineTo(pos.x, pos.y);
      ctx.stroke();
      lastX = pos.x; lastY = pos.y;
    };
    const end = (e) => {
      e.preventDefault();
      drawing = false;
    };
    canvas.addEventListener('mousedown', start);
    canvas.addEventListener('mousemove', move);
    canvas.addEventListener('mouseup', end);
    canvas.addEventListener('mouseleave', end);
    canvas.addEventListener('touchstart', start, { passive: false });
    canvas.addEventListener('touchmove', move, { passive: false });
    canvas.addEventListener('touchend', end, { passive: false });
  }

  window.sennereiSignaturLoeschen = function() {
    const canvas = document.getElementById('sb-signatur-canvas');
    if(!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const img = document.getElementById('sb-signatur-existing');
    if(img) { img.style.display = 'none'; img.remove(); }
    window._sennereiSignaturDirty = true;
  };

  // Auto-Init des Canvas nach Render — via MutationObserver / Timer
  setInterval(() => {
    if(window.currentView === 'sennerei_bauer' && document.getElementById('sb-signatur-canvas')) {
      _initSignatur();
    }
  }, 300);

  // ══════════════════════════════════════════════════════════════════════════════
  // SPEICHERN: Abholung + Signatur → Firebase
  // ══════════════════════════════════════════════════════════════════════════════
  /* v54.31: alte, überschriebene Fassung von window.sennereiSpeichereAbholung entfernt (toter Code) */

  // ══════════════════════════════════════════════════════════════════════════════
  // v4.4 (LNMachinery): DATEI-AUSTAUSCH MIT DER ALMABRECHNUNG (Excel)
  //   Einlesen : Abholliste_W<nn>_<Alm>.json  (Format "almabrechnung-abholliste")
  //   Export   : Abholung_<wocheId>_fuer_Excel.json (Format "herdenpro-abholung")
  // ══════════════════════════════════════════════════════════════════════════════
  window.sennereiParseJson = async function(file) {
    const text = await file.text();
    let d;
    try { d = JSON.parse(text.replace(/^\uFEFF/, '')); }
    catch(e) { throw new Error('Die Datei ist keine gültige Abholliste (JSON fehlerhaft).'); }
    if(!d || d.format !== 'almabrechnung-abholliste') throw new Error('Das ist keine Abholliste aus der Almabrechnung.');
    const num = v => { const x = parseFloat(v); return isFinite(x) ? Math.round(x * 100) / 100 : 0; };
    const prod = p => {
      p = p || {};
      return {
        verkProzent: num(p.verkProzent), soll: num(p.soll), guthabenVorwoche: num(p.guthabenVorwoche),
        zumAbholen: num(p.zumAbholen), klotze: parseInt(p.klotze) || 0, abgeholt: num(p.abgeholt),
        naturalrAnspruch: num(p.naturalrAnspruch), naturalrAbgeholt: num(p.naturalrAbgeholt),
        chargen: Array.isArray(p.chargen) ? p.chargen.filter(Boolean).map(String) : []
      };
    };
    const woche = parseInt(d.woche) || null;
    const jahr = parseInt(d.saison) || new Date().getFullYear();
    return {
      wocheId: d.wocheId || (woche ? (jahr + '-W' + String(woche).padStart(2, '0')) : isoWochenId()),
      wocheNr: woche,
      jahr: jahr,
      startDatum: d.startDatum || null,
      endeDatum: d.endeDatum || null,
      maxVerkaufbar: { kaese: num(d.maxVerkaufbar && d.maxVerkaufbar.kaese), butter: num(d.maxVerkaufbar && d.maxVerkaufbar.butter) },
      bauern: (d.bauern || []).filter(b => b && b.name).map(b => ({
        name: String(b.name), nameNorm: normalisierName(b.name), kaese: prod(b.kaese), butter: prod(b.butter)
      }))
    };
  };

  window.sennereiExportFuerExcel = async function(wid) {
    try {
      let woche = null;
      if(firebase && firebase.database) {
        const snap = await firebase.database().ref('sennerei/wochen/' + wid).once('value');
        woche = snap.val();
      }
      if(!woche) woche = findeWoche(wid);
      if(!woche) { alert('Woche nicht gefunden.'); return; }
      const r2 = v => Math.round((parseFloat(v) || 0) * 100) / 100;
      const teil = p => ({ abgeholt: r2(p && p.abgeholt), naturalrAbgeholt: r2(p && p.naturalrAbgeholt), chargen: (p && p.chargen) || [] });
      const bauern = Object.values(woche.bauern || {}).filter(b => b && b.name).map(b => ({
        name: b.name,
        kaese: teil(b.kaese),
        butter: teil(b.butter),
        abgeholtAm: b.abgeholtAm ? new Date(b.abgeholtAm).toISOString() : null,
        anzahlAbholungen: Array.isArray(b.abholungen) ? b.abholungen.length : (b.abgeholtAm ? 1 : 0)
      })).sort((a, b) => a.name.localeCompare(b.name));
      const daten = {
        format: 'herdenpro-abholung', version: 1, app: 'HerdenPro', appVersion: VERSION,
        wocheId: wid, wocheNr: woche.wocheNr || null, jahr: woche.jahr || null,
        startDatum: woche.startDatum || null, endeDatum: woche.endeDatum || null,
        exportiertAm: new Date().toISOString(), bauern: bauern
      };
      const blob = new Blob([JSON.stringify(daten, null, 1)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'Abholung_' + wid + '_fuer_Excel.json';
      document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      const offen = bauern.filter(b => !b.abgeholtAm).length;
      if(window.showSaveToast) window.showSaveToast('📤 Datei für Excel gespeichert' + (offen ? ' – ' + offen + ' Bauern noch ohne Abholung' : ''));
    } catch(err) {
      console.error('[Sennerei] Export für Excel:', err);
      alert('Export fehlgeschlagen:\n\n' + (err.message || err));
    }
  };

  // ══════════════════════════════════════════════════════════════════════════════
  // PDF-UPLOAD
  // ══════════════════════════════════════════════════════════════════════════════
  window.sennereiUploadPdf = function() {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'application/pdf,.pdf,application/json,.json';
    inp.style.display = 'none';
    inp.onchange = async (e) => {
      const file = e.target.files && e.target.files[0];
      if(!file) return;
      try {
        const istJson = /\.json$/i.test(file.name || '') || file.type === 'application/json';
        if(window.showSaveToast) window.showSaveToast(istJson ? '⏳ Abholliste wird gelesen…' : '⏳ PDF wird geparst…');
        const parsed = istJson ? await window.sennereiParseJson(file) : await window.parseSennereiPdf(file);
        // Vorschau anzeigen
        window.sennereiZeigeImportVorschau(parsed);
      } catch(err) {
        console.error('[Sennerei] PDF-Parse fail:', err);
        alert('Fehler beim Einlesen:\n\n' + (err.message || err) + '\n\nIst das die richtige Datei (Abholliste_W….json oder PDF)?');
      }
    };
    document.body.appendChild(inp);
    inp.click();
    setTimeout(() => document.body.removeChild(inp), 1000);
  };

  window.sennereiZeigeImportVorschau = function(parsed) {
    let ov = document.getElementById('sennerei-import-overlay');
    if(!ov) {
      ov = document.createElement('div');
      ov.id = 'sennerei-import-overlay';
      ov.className = 'form-overlay';
      ov.style.cssText = 'display:flex;z-index:700';
      document.body.appendChild(ov);
    }
    const bauernRows = (parsed.bauern || []).map(b => {
      const match = window.sennereiMatchBauer(b.nameNorm);
      const status = match ? '<span style="color:var(--green)">✓</span>' : '<span style="color:#ff9632">⚠</span>';
      return `<tr>
        <td style="padding:.3rem .5rem">${status}</td>
        <td style="padding:.3rem .5rem;font-weight:600">${b.name}</td>
        <td style="padding:.3rem .5rem;text-align:right;font-family:monospace">${b.kaese?.zumAbholen||0}</td>
        <td style="padding:.3rem .5rem;text-align:right;font-family:monospace">${b.butter?.zumAbholen||0}</td>
        <td style="padding:.3rem .5rem;text-align:right;font-family:monospace;color:var(--text3);font-size:.75rem">${b.kaese?.verkProzent||0}%/${b.butter?.verkProzent||0}%</td>
      </tr>`;
    }).join('');
    const nichtGematcht = (parsed.bauern||[]).filter(b => !window.sennereiMatchBauer(b.nameNorm)).length;

    ov.innerHTML =
      '<div class="form-sheet" style="max-height:90vh;overflow-y:auto">' +
        '<div class="form-header">' +
          '<h3>📥 Import-Vorschau · Woche ' + (parsed.wocheNr||'?') + '</h3>' +
          '<button class="close-btn" onclick="document.getElementById(\'sennerei-import-overlay\').remove()">✕</button>' +
        '</div>' +
        '<div class="form-body">' +
          '<div style="background:var(--bg2);padding:.6rem;border-radius:8px;margin-bottom:.8rem;font-size:.85rem">' +
            '<b>Zeitraum:</b> ' + (parsed.startDatum||'?') + ' – ' + (parsed.endeDatum||'?') + '<br>' +
            '<b>Max. verkaufbar:</b> Käse ' + parsed.maxVerkaufbar.kaese + ' kg · Butter ' + parsed.maxVerkaufbar.butter + ' kg<br>' +
            '<b>Bauern erkannt:</b> ' + parsed.bauern.length +
            (nichtGematcht > 0 ? ' · <span style="color:#ff9632">' + nichtGematcht + ' nicht in App-Bauern gefunden ⚠</span>' : '') +
          '</div>' +
          '<div style="max-height:50vh;overflow-y:auto;border:1px solid var(--border);border-radius:8px">' +
            '<table style="width:100%;border-collapse:collapse;font-size:.85rem">' +
              '<thead style="background:var(--bg3);position:sticky;top:0"><tr>' +
                '<th style="padding:.4rem;text-align:left;font-size:.7rem;color:var(--text3)"></th>' +
                '<th style="padding:.4rem;text-align:left;font-size:.7rem;color:var(--text3)">BAUER</th>' +
                '<th style="padding:.4rem;text-align:right;font-size:.7rem;color:var(--text3)">KÄSE kg</th>' +
                '<th style="padding:.4rem;text-align:right;font-size:.7rem;color:var(--text3)">BUTTER kg</th>' +
                '<th style="padding:.4rem;text-align:right;font-size:.7rem;color:var(--text3)">VERK%</th>' +
              '</tr></thead>' +
              '<tbody>' + bauernRows + '</tbody>' +
            '</table>' +
          '</div>' +
          '<div style="display:flex;flex-wrap:wrap;gap:.5rem;margin-top:1rem">' +
            '<button class="btn-secondary" style="flex:1 1 8rem;white-space:normal" onclick="document.getElementById(\'sennerei-import-overlay\').remove()">Abbrechen</button>' +
            '<button class="btn-primary" style="flex:1 1 8rem;white-space:normal" onclick="sennereiImportBestaetigen()">✓ Woche speichern</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    window._sennereiImportPending = parsed;
  };

  window.sennereiImportBestaetigen = async function() {
    const parsed = window._sennereiImportPending;
    if(!parsed) return;
    const btn = document.querySelector('#sennerei-import-overlay .btn-primary');
    if(btn) { btn.disabled = true; btn.textContent = '⏳ Speichere…'; }
    try {
      const id = await Promise.race([
        window.sennereiSpeichereWoche(parsed),
        new Promise((_, rej) => setTimeout(() => rej(new Error('Keine Antwort vom Server nach 60 Sekunden. Bitte Verbindung prüfen und danach nachsehen, ob die Woche trotzdem gespeichert wurde.')), 60000))
      ]);
      window.sennereiInvalidateCache();
      document.getElementById('sennerei-import-overlay')?.remove();
      window._sennereiImportPending = null;
      if(window.showSaveToast) window.showSaveToast('✓ Woche ' + parsed.wocheNr + ' gespeichert (' + parsed.bauern.length + ' Bauern)');
      if(typeof render === 'function') render();
    } catch(err) {
      console.error('[Sennerei] Import-Save fail:', err);
      alert('Fehler beim Speichern:\n\n' + (err.message || err));
      if(btn) { btn.disabled = false; btn.textContent = '✓ Woche speichern'; }
    }
  };

  // ══════════════════════════════════════════════════════════════════════════════
  // PDF-DRUCK: Wochen-Übersicht (mit ausgefüllten Werten + Unterschriften)
  // ══════════════════════════════════════════════════════════════════════════════
  window.sennereiDruckeWoche = async function(wid) {
    const woche = findeWoche(wid);
    if(!woche) { alert('Woche nicht gefunden'); return; }
    // Fenster sofort öffnen (sonst blockiert der Browser das Popup), dann Unterschriften laden
    const win = window.open('', '_blank');
    if(!win) { alert('Popup blockiert. Bitte im Browser Popups für diese Seite erlauben.'); return; }
    try { win.document.write('<p style="font-family:Georgia,serif;padding:24px">⏳ Unterschriften werden geladen…</p>'); } catch(e) {}
    await ladeUnterschriften(wid);
    const bauern = Object.entries(woche.bauern || {}).sort((a,b) => (a[1].name||'').localeCompare(b[1].name||''));

    const fmt = (n) => n == null || n === 0 ? '' : kgTxt(n);
    const fmtI = (n) => n == null || n === 0 ? '' : String(n);
    const escapeHtml = (s) => String(s||'').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);

    // Header + Zeilen
    let rows = '';
    bauern.forEach(([bid, b]) => {
      const k = b.kaese || {};
      const bt = b.butter || {};
      const chargen = (k.chargen || []).join(', ');
      const kaeseGesamt = (k.abgeholt||0) + (k.naturalrAbgeholt||0);
      const butterGesamt = (bt.abgeholt||0) + (bt.naturalrAbgeholt||0);
      // v54.28: ALLE Unterschriften (jede Abholung einzeln quittiert), sonst letzte (Altdaten)
      const _abh = Object.values(b.abholungen || {}).filter(a => a && sigSrc(wid, bid, a));
      const _kg = (x) => x ? kgTxt(x) : '';
      const sigImg = _abh.length
        ? _abh.map(a => {
            const d = new Date(a.ts).toLocaleString('de-AT', {weekday:'short', day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit'});
            const m = [a.kaese && a.kaese.abgeholt ? 'K ' + _kg(a.kaese.abgeholt) : '', a.butter && a.butter.abgeholt ? 'B ' + _kg(a.butter.abgeholt) : ''].filter(Boolean).join(' · ');
            return '<div class="sig-e"><img src="' + sigSrc(wid, bid, a) + '" style="max-height:30px;max-width:110px;object-fit:contain"><span>' + escapeHtml(d) + (m ? ' · ' + m + ' kg' : '') + '</span></div>';
          }).join('')
        : (sigLetzte(wid, bid, b) ? '<img src="' + sigLetzte(wid, bid, b) + '" style="max-height:35px;max-width:110px;object-fit:contain">' : '');
      rows += `
        <tr class="bauer-erste">
          <td rowspan="2" class="bauer">${escapeHtml(b.name)}</td>
          <td class="prod">Käse</td>
          <td class="num">${fmtI(k.verkProzent)}%</td>
          <td class="num">${fmt(k.soll)}</td>
          <td class="num">${fmt(k.guthabenVorwoche)}</td>
          <td class="num zumab">${fmt(k.zumAbholen)}</td>
          <td class="num klotze">${fmtI(k.klotze)}</td>
          <td class="num abgeh">${fmt(k.abgeholt)}</td>
          <td class="num natur">${fmt(k.naturalrAnspruch)}</td>
          <td class="num naturabg">${fmt(k.naturalrAbgeholt)}</td>
          <td class="chargen">${escapeHtml(chargen)}</td>
          <td class="num gesamt">${fmt(kaeseGesamt) || '0,0'}</td>
          <td rowspan="2" class="sig">${sigImg}</td>
        </tr>
        <tr class="bauer-zweite">
          <td class="prod">Butter</td>
          <td class="num">${fmtI(bt.verkProzent)}%</td>
          <td class="num">${fmt(bt.soll)}</td>
          <td class="num">${fmt(bt.guthabenVorwoche)}</td>
          <td class="num zumab">${fmt(bt.zumAbholen)}</td>
          <td class="num klotze">${fmtI(bt.klotze)}</td>
          <td class="num abgeh">${fmt(bt.abgeholt)}</td>
          <td class="num natur">${fmt(bt.naturalrAnspruch)}</td>
          <td class="num naturabg">${fmt(bt.naturalrAbgeholt)}</td>
          <td class="chargen"></td>
          <td class="num gesamt">${fmt(butterGesamt) || '0,0'}</td>
        </tr>
      `;
    });

    // Auswertung
    let sumKaese = 0, sumButter = 0, sumKaeseNatur = 0, sumButterNatur = 0;
    bauern.forEach(([,b]) => {
      sumKaese += (b.kaese?.abgeholt || 0);
      sumButter += (b.butter?.abgeholt || 0);
      sumKaeseNatur += (b.kaese?.naturalrAbgeholt || 0);
      sumButterNatur += (b.butter?.naturalrAbgeholt || 0);
    });

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Abholung Woche ${woche.wocheNr}</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: 'Segoe UI', Arial, sans-serif; margin: 15mm 8mm; color: #1a2a08; font-size: 9pt; }
  h1 { color: #1a4a6e; font-size: 14pt; margin: 0 0 4pt 0; }
  .meta { background: #fff8e0; border: 1px solid #d4a84b; padding: 4pt 8pt; margin-bottom: 6pt; font-size: 9pt; border-radius: 4pt; }
  .erstellt { color: #666; font-size: 8pt; float: right; }
  table { width: 100%; border-collapse: collapse; margin-top: 4pt; }
  th { background: #e8ebc7; color: #1a4a6e; font-weight: 700; text-align: left; padding: 3pt 4pt; border: .5pt solid #999; font-size: 7.5pt; }
  th.num { text-align: right; }
  td { padding: 2pt 4pt; border: .5pt solid #ccc; vertical-align: middle; font-size: 8pt; }
  td.bauer { font-weight: 700; background: #f7f7ee; text-align: left; }
  td.prod { font-weight: 600; background: #f7f7ee; }
  td.num { text-align: right; font-family: 'Courier New', monospace; }
  td.zumab { background: #e6f4d8; color: #2a5a15; font-weight: 700; }
  td.klotze { background: #dcf3d0; }
  td.abgeh { background: #fff2c4; }
  td.natur { background: #e8d9f3; color: #4a2a70; }
  td.naturabg { background: #f0e5f8; }
  td.gesamt { background: #e6f4d8; font-weight: 700; }
  td.sig { text-align: center; padding: 2pt; background: #fafafa; }
  td.sig img { display: block; margin: 0 auto; }
  td.sig .sig-e { border-bottom: .5pt dotted #bbb; padding: 1pt 0; }
  td.sig .sig-e:last-child { border-bottom: none; }
  td.sig .sig-e span { display: block; font-size: 6pt; color: #555; }
  .bauer-erste td { border-bottom: none; }
  .bauer-zweite td { border-top: none; padding-top: 0; }
  .footer { margin-top: 8pt; padding-top: 4pt; border-top: 1pt solid #999; display: flex; justify-content: space-between; font-size: 8pt; color: #666; }
  .auswertung { background: #f0f7e5; border: 1px solid #4b8b0d; padding: 6pt 10pt; margin-top: 8pt; border-radius: 4pt; font-size: 9pt; }
  .auswertung h3 { margin: 0 0 4pt 0; color: #2a5a15; font-size: 10pt; }
  @page { size: A4 landscape; margin: 10mm; }
  @media print {
    body { margin: 0; }
    .no-print { display: none !important; }
  }
</style>
</head><body>
<div class="no-print" style="text-align:right;margin-bottom:8pt">
  <button onclick="window.print()" style="padding:6pt 14pt;font-size:11pt;cursor:pointer;background:#d4a84b;border:none;border-radius:4pt;font-weight:700">🖨 Drucken / Als PDF speichern</button>
  <button onclick="window.close()" style="padding:6pt 14pt;font-size:11pt;cursor:pointer;margin-left:6pt">Schließen</button>
</div>
<h1>Abholungsliste Sennerei Nasserein — Woche ${woche.wocheNr} (${escapeHtml(woche.startDatum||'')} – ${escapeHtml(woche.endeDatum||'')})</h1>
<div class="erstellt">Gedruckt: ${new Date().toLocaleString('de-AT')}</div>
<div class="meta"><b>Max. verkaufbar (Woche ${woche.wocheNr}):</b> Käse ${woche.maxVerkaufbar?.kaese||0} kg &middot; Butter ${woche.maxVerkaufbar?.butter||0} kg</div>
<table>
  <thead>
    <tr>
      <th>Bauer</th>
      <th>Produkt</th>
      <th class="num">Verk%</th>
      <th class="num">Soll</th>
      <th class="num">Guthaben<br>Vorwoche</th>
      <th class="num">Zum<br>Abholen</th>
      <th class="num">Laib/<br>Klötze</th>
      <th class="num">Abgeholt</th>
      <th class="num">Naturalr.<br>Anspruch</th>
      <th class="num">Naturalr.<br>abgeholt</th>
      <th>Chargen</th>
      <th class="num">Abholung<br>Gesamt</th>
      <th>Unterschrift</th>
    </tr>
  </thead>
  <tbody>${rows}</tbody>
</table>
<div class="auswertung">
  <h3>📊 Wochenauswertung</h3>
  Käse abgeholt: <b>${fmt(sumKaese) || '0,0'} kg</b> &middot;
  Butter abgeholt: <b>${fmt(sumButter) || '0,0'} kg</b> &middot;
  Naturalr. Käse: <b>${fmt(sumKaeseNatur) || '0,0'} kg</b> &middot;
  Naturalr. Butter: <b>${fmt(sumButterNatur) || '0,0'} kg</b><br>
  <span style="color:#666">Abgeholt: ${bauern.filter(([,b])=>b.abgeholtAm).length} / ${bauern.length} Bauern</span>
</div>
<div class="footer">
  <span>Nassereinalm | Sommer ${new Date().getFullYear()}</span>
  <span>Engineering by LNMachinery</span>
</div>
</body></html>`;

    // Druck in das vorab geöffnete Fenster schreiben
    win.document.open();
    win.document.write(html);
    win.document.close();
  };

  // ══════════════════════════════════════════════════════════════════════════════
  // BAUER-HISTORIE: alle Wochen für einen bestimmten Bauer laden
  // ══════════════════════════════════════════════════════════════════════════════
  // Wird direkt in der Bauer-Detail-Ansicht angezeigt (unten anhängen)
  window.sennereiLadeBauerHistorie = async function(nameNorm) {
    if(typeof firebase === 'undefined' || !firebase.database) return [];
    try {
      const snap = await firebase.database().ref('sennerei/wochen').orderByKey().limitToLast(20).once('value');
      const wochen = snap.val() || {};
      const rows = [];
      Object.entries(wochen).forEach(([wid, w]) => {
        const b = w.bauern && w.bauern[nameNorm];
        if(b) rows.push({ wid, wocheNr: w.wocheNr, startDatum: w.startDatum, endeDatum: w.endeDatum, bauer: b });
      });
      return rows.sort((a,b) => (b.wid||'').localeCompare(a.wid||''));
    } catch(e) { console.warn('[Sennerei] Historie laden:', e); return []; }
  };

  // Erweitert die Bauer-Detail-Anzeige (im renderSennereiBauer) um vergangene Wochen
  // Wird per setInterval nachgeladen wenn User auf Bauer-Detail-View ist
  let _historieLoaded = false;
  let _historieForBauer = null;
  setInterval(async () => {
    if(window.currentView !== 'sennerei_bauer') { _historieLoaded = false; return; }
    const bid = window._sennereiAktiverBauer;
    if(!bid || _historieForBauer === bid) return;
    const el = document.getElementById('sennerei-bauer-historie');
    if(!el) return;
    _historieForBauer = bid;
    el.innerHTML = '<div style="color:var(--text3);font-size:.8rem;padding:.4rem">⏳ Lade Historie…</div>';
    const rows = await window.sennereiLadeBauerHistorie(bid);
    const currentWid = window._sennereiAktiveWoche;
    const filtered = rows.filter(r => r.wid !== currentWid);
    if(filtered.length === 0) {
      el.innerHTML = '<div style="color:var(--text3);font-size:.8rem;padding:.4rem">Keine früheren Abholungen für diesen Bauern.</div>';
      return;
    }
    el.innerHTML = filtered.map(r => {
      const b = r.bauer;
      const kAbg = b.kaese?.abgeholt || 0;
      const btAbg = b.butter?.abgeholt || 0;
      const kNat = b.kaese?.naturalrAbgeholt || 0;
      const btNat = b.butter?.naturalrAbgeholt || 0;
      const datum = b.abgeholtAm ? new Date(b.abgeholtAm).toLocaleDateString('de-AT') : '–';
      const status = b.abgeholtAm ? '<span style="color:var(--green)">✓</span>' : '<span style="color:#ff9632">⏳</span>';
      return `<div style="padding:.4rem .5rem;border-bottom:1px solid var(--border);font-size:.82rem">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <b>Woche ${r.wocheNr||r.wid}</b>
          <span style="color:var(--text3);font-size:.75rem">${status} ${datum}</span>
        </div>
        <div style="color:var(--text2);font-size:.75rem;margin-top:.15rem">
          🧀 ${kgTxt(kAbg)}kg${kNat?' (+ '+kgTxt(kNat)+' Natur)':''} · 🧈 ${kgTxt(btAbg)}kg${btNat?' (+ '+kgTxt(btNat)+' Natur)':''}
        </div>
      </div>`;
    }).join('');
  }, 400);

  console.log('[Sennerei] Modul geladen v' + VERSION);
})();
