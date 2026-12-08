// ══════════════════════════════════════════════════════════════════════════════
//  MILCH PRO WEIDE  (v54.70 · Engineering by LNMachinery)
//  Milch des Tages X = Kesselmilch Käse + Kesselmilch Spezialitäten (Sennerei-Produktion X)
//                    + Molkerei-Milch (Melkungen „an Molkerei“: Abend X−1 + Morgen X)
//  Weide = Weidegang vom Vortag (X−1); mehrere Weiden → gleich aufteilen.
//  Sondertage zählen nicht im Ø: Molkerei ohne Liter, oder verworfene Milch ≥ 5 % des Tages
//  (geschätzt aus der letzten Messung der Kuh; kleinere Mengen nur als Hinweis).
//  Wetter (Open-Meteo, Standort der Alm) vom Weidetag; „wetterbereinigt“ = Vergleich
//  mit der erwarteten Milch aus Saisonverlauf + Temperatur + Regen.
// ══════════════════════════════════════════════════════════════════════════════
(function() {
  'use strict';
  const D = 86400000;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const iso = d => { d = new Date(d); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const isoPlus = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return iso(d); };
  const tsAm = (s, h) => { const d = new Date(s + 'T00:00:00'); d.setHours(h, 0, 0, 0); return d.getTime(); };
  const zahl = (v, n) => (Math.round((+v || 0) * Math.pow(10, n || 0)) / Math.pow(10, n || 0)).toLocaleString('de-AT');
  const mW = v => (window.milchWert ? window.milchWert(v) : (typeof v === 'number' ? v : parseFloat(v && v.wert != null ? v.wert : v) || 0));
  const OHNE = '__ohne__';

  // ── Standort der Alm ──
  let _karte = null;   // almKarteWeiden (einmal geladen)
  function standort() {
    const si = window.saisonInfo || (typeof saisonInfo !== 'undefined' ? saisonInfo : null) || {};
    if(si.almStandort && si.almStandort.lat && si.almStandort.lon) return { lat: +si.almStandort.lat, lon: +si.almStandort.lon, quelle: 'Einstellung' };
    if(_karte) {
      const pts = [];
      Object.values(_karte).forEach(w => (w && w.coords || []).forEach(p => { if(Array.isArray(p)) pts.push(p); else if(p && p.lat != null) pts.push([p.lat, p.lng]); }));
      if(pts.length) return { lat: pts.reduce((a, p) => a + +p[0], 0) / pts.length, lon: pts.reduce((a, p) => a + +p[1], 0) / pts.length, quelle: 'Mitte der Weidekarte' };
    }
    const la = parseFloat(localStorage.getItem('almLat')), lo = parseFloat(localStorage.getItem('almLon'));
    if(la && lo) return { lat: la, lon: lo, quelle: 'Alm-Karte (dieses Gerät)' };
    return null;
  }
  window.wmStandortSetzen = async function(art) {
    let lat, lon;
    if(art === 'gps') {
      if(!navigator.geolocation) { alert('GPS nicht verfügbar'); return; }
      try {
        const pos = await new Promise((ok, err) => navigator.geolocation.getCurrentPosition(ok, err, { enableHighAccuracy: true, timeout: 15000 }));
        lat = pos.coords.latitude; lon = pos.coords.longitude;
      } catch(e) { alert('GPS-Fehler: ' + e.message); return; }
    } else {
      const s = standort();
      const t = prompt('Standort der Alm (Breite, Länge) – z. B. 47.0123, 10.6789\n(Google Maps: lange auf die Alm tippen → Zahlen kopieren)', s ? s.lat.toFixed(5) + ', ' + s.lon.toFixed(5) : '');
      if(t == null) return;
      const m = t.replace(/;/g, ',').split(',').map(x => parseFloat(x.trim()));
      lat = m[0]; lon = m[1];
    }
    if(!(lat > 40 && lat < 52 && lon > 5 && lon < 20)) { alert('Ungültige Koordinaten.'); return; }
    try {
      await firebase.database().ref('saison/almStandort').set({ lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5, gesetzt: Date.now() });
      window._wmWetter = null;
      window.showSaveToast && showSaveToast('📍 Standort gespeichert');
      if(window.currentView === 'weide_milch') render();
    } catch(e) { alert('Speichern fehlgeschlagen: ' + e.message); }
  };

  // ── Wetter (Open-Meteo, kostenlos, ohne Schlüssel) ──
  const WMO = c => c == null ? '' : c === 0 ? '☀️' : c <= 2 ? '🌤️' : c === 3 ? '☁️' : c <= 48 ? '🌫️' : c <= 67 || (c >= 80 && c <= 82) ? '🌧️' : c <= 77 || c >= 85 && c <= 86 ? '🌨️' : '⛈️';
  async function wetterLaden(st, von, bis) {
    const key = 'hpWetter_' + st.lat.toFixed(3) + '_' + st.lon.toFixed(3);
    let cache = {};
    try { cache = JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch(e) {}
    const heute = iso(Date.now()), grenze = isoPlus(heute, -7);
    const fehlt = []; for(let d = von; d <= bis && d <= heute; d = isoPlus(d, 1)) if(!cache[d]) fehlt.push(d);
    if(fehlt.length) {
      const holen = async (host, a, b) => {
        if(a > b) return;
        const url = 'https://' + host + '/v1/' + (host.startsWith('archive') ? 'archive' : 'forecast') + '?latitude=' + st.lat + '&longitude=' + st.lon +
          '&start_date=' + a + '&end_date=' + b + '&daily=temperature_2m_mean,temperature_2m_max,precipitation_sum,weather_code&timezone=Europe%2FVienna';
        const r = await fetch(url); if(!r.ok) throw new Error('Wetter ' + r.status);
        const j = await r.json(), dd = j.daily || {};
        (dd.time || []).forEach((t, i) => {
          if(dd.temperature_2m_mean[i] == null) return;
          cache[t] = { t: dd.temperature_2m_mean[i], tx: dd.temperature_2m_max[i], p: dd.precipitation_sum[i] || 0, c: dd.weather_code[i], neu: t > grenze ? 1 : 0 };
        });
      };
      const a = fehlt[0], b = fehlt[fehlt.length - 1];
      await holen('archive-api.open-meteo.com', a, b < grenze ? b : grenze);
      if(b > grenze) await holen('api.open-meteo.com', a > grenze ? a : isoPlus(grenze, 1), b);
      try {   // nur gesicherte Tage dauerhaft merken
        const fest = {}; Object.keys(cache).forEach(k => { if(!cache[k].neu) fest[k] = cache[k]; });
        localStorage.setItem(key, JSON.stringify(fest));
      } catch(e) {}
    }
    return cache;
  }

  // ── Daten zusammenstellen ──
  function berechnen(wetter) {
    const vonTs = window.hpSaisonVonTs ? window.hpSaisonVonTs() : -Infinity;
    const si = window.saisonInfo || {};
    const endeTs = si.saisonEndeDatum || si.abtriebtDatum || null;
    const imZeitraum = s => tsAm(s, 12) >= vonTs && (!endeTs || tsAm(s, 0) <= endeTs);
    const weidenObj = (typeof weiden !== 'undefined' ? weiden : null) || window.weiden || {};
    const wName = w => (w.weideId && weidenObj[w.weideId] && weidenObj[w.weideId].name) || w.weideText || 'Weide ohne Namen';
    // Weiden je Tag
    const weideAm = {};
    Object.values((typeof weideTage !== 'undefined' ? weideTage : null) || window.weideTage || {}).forEach(w => {
      if(!w || !w.datum) return;
      const k = w.weideId || ('txt:' + (w.weideText || '').trim().toLowerCase());
      const l = weideAm[w.datum] = weideAm[w.datum] || [];
      if(!l.find(x => x.k === k)) l.push({ k, name: wName(w) });
    });
    // Kesselmilch je Tag
    const kessel = {};
    Object.values(window.sennereiProduktion || (typeof sennereiProduktion !== 'undefined' ? sennereiProduktion : null) || {}).forEach(e => {
      if(!e || !e.datum) return;
      let l = parseFloat(e.kesselmilchL) || 0;
      (e.spezialitaeten || []).forEach(s => { l += parseFloat(s && s.kesselmilchL) || 0; });
      kessel[e.datum] = (kessel[e.datum] || 0) + l;
    });
    // Molkerei-Melkungen
    const molk = {};   // 'YYYY-MM-DD_zeit' → {l}
    const alleMilch = window.milchEintraege || (typeof milchEintraege !== 'undefined' ? milchEintraege : null) || {};
    // letzte gemessene Liter je Kuh und Melkzeit (für die Schätzung der verworfenen Milch)
    const mess = {};
    Object.values(alleMilch).forEach(e => {
      if(!e || !e.datum || !e.prokuh) return;
      const z = e.zeit || 'morgen';
      Object.entries(e.prokuh).forEach(([k, v]) => { const l = mW(v); if(l > 0) { const o = mess[k] = mess[k] || {}; (o[z] = o[z] || []).push([e.datum, l]); } });
    });
    Object.values(mess).forEach(o => Object.values(o).forEach(a => a.sort((x, y) => x[0] - y[0])));
    const literBis = (k, z, ts) => { const a = mess[k] && mess[k][z]; let l = 0; if(a) for(const [t, v] of a) { if(t <= ts + 12 * 3600000) l = v; else break; } return l; };
    Object.values(alleMilch).forEach(e => {
      if(!e || !e.datum || !e.molkerei) return;
      const k = iso(e.datum) + '_' + (e.zeit || 'morgen');
      let l = 0;
      if(e.prokuh) Object.values(e.prokuh).forEach(v => { l += mW(v); });
      else l = parseFloat(e.gesamt || e.liter) || 0;
      molk[k] = { l: (molk[k] ? molk[k].l : 0) + l };
    });
    const wz = window.hpMilchWzPerioden ? window.hpMilchWzPerioden() : {};
    const verworfenL = (ts, z) => Object.entries(wz).reduce((sum, [k, list]) => sum + (list.some(p => ts >= p.von && ts <= p.bis) ? literBis(k, z, ts) : 0), 0);

    const tage = Object.keys(kessel).filter(imZeitraum).sort();
    const rows = tage.map(d => {
      const vt = isoPlus(d, -1);
      const mA = molk[vt + '_abend'], mM = molk[d + '_morgen'];
      const molkL = (mA ? mA.l : 0) + (mM ? mM.l : 0);
      const gruende = [];
      if((mA && !(mA.l > 0)) || (mM && !(mM.l > 0))) gruende.push('Molkerei ohne Liter');
      const verw = verworfenL(tsAm(vt, 18), 'abend') + verworfenL(tsAm(d, 6), 'morgen');
      const milch = kessel[d] + molkL;
      let hinweis = '';
      if(verw > 0) {
        const txt = 'ca. ' + zahl(verw) + ' L verworfen';
        if(verw >= 0.05 * (milch + verw)) gruende.push('verworfene Milch (' + txt + ')'); else hinweis = txt;
      }
      const w = wetter && wetter[vt];
      return { d, vt, kessel: kessel[d], molk: molkL, milch, weiden: weideAm[vt] || [], sonder: gruende, hinweis, w };
    }).filter(r => r.milch > 0);

    // Wetterbereinigung: Milch ≈ a + b·Woche + c·Temperatur + d·Regen (nur normale Tage)
    const normal = rows.filter(r => !r.sonder.length);
    const t0 = rows.length ? tsAm(rows[0].d, 12) : 0;
    let modell = null;
    const mitWetter = normal.filter(r => r.w);
    const fit = (data, feat) => {
      const k = feat(data[0]).length, A = Array.from({ length: k }, () => new Array(k + 1).fill(0));
      data.forEach(r => { const x = feat(r); for(let i = 0; i < k; i++) { for(let j = 0; j < k; j++) A[i][j] += x[i] * x[j]; A[i][k] += x[i] * r.milch; } });
      for(let i = 0; i < k; i++) A[i][i] += 1e-6;
      for(let c = 0; c < k; c++) {   // Gauß
        let p = c; for(let r = c + 1; r < k; r++) if(Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
        [A[c], A[p]] = [A[p], A[c]];
        if(Math.abs(A[c][c]) < 1e-9) return null;
        for(let r = 0; r < k; r++) if(r !== c) { const f = A[r][c] / A[c][c]; for(let j = c; j <= k; j++) A[r][j] -= f * A[c][j]; }
      }
      return A.map((row, i) => row[k] / row[i]);
    };
    const woche = r => (tsAm(r.d, 12) - t0) / (7 * D);
    if(mitWetter.length >= 10) {
      const f = r => [1, woche(r), r.w.t, Math.min(r.w.p, 30)];
      const b = fit(mitWetter, f);
      if(b) modell = { art: 'wetter', b, erw: r => r.w ? b[0] + b[1] * woche(r) + b[2] * r.w.t + b[3] * Math.min(r.w.p, 30) : null };
    }
    if(!modell && normal.length >= 4) {
      const b = fit(normal, r => [1, woche(r)]);
      if(b) modell = { art: 'trend', b, erw: r => b[0] + b[1] * woche(r) };
    }

    // je Weide
    const pro = {};
    const add = (k, name, r, anteil) => {
      const p = pro[k] = pro[k] || { name, liter: 0, tage: 0, nLiter: 0, nTage: 0, temp: 0, tempN: 0, regen: 0, ist: 0, erw: 0, erwTage: 0 };
      p.liter += r.milch * anteil; p.tage += anteil;
      if(!r.sonder.length) {
        p.nLiter += r.milch * anteil; p.nTage += anteil;
        const e = modell ? modell.erw(r) : null;
        if(e > 0) { p.ist += r.milch * anteil; p.erw += e * anteil; p.erwTage += anteil; }
      }
      if(r.w) { p.temp += r.w.t * anteil; p.tempN += anteil; if(r.w.p >= 1) p.regen += anteil; }
    };
    rows.forEach(r => {
      if(!r.weiden.length) add(OHNE, 'ohne Weide-Eintrag', r, 1);
      else r.weiden.forEach(w => add(w.k, w.name, r, 1 / r.weiden.length));
    });
    const liste = Object.entries(pro).map(([k, p]) => ({ k, ...p })).sort((a, b) => (a.k === OHNE) - (b.k === OHNE) || b.liter - a.liter);
    return { rows, liste, modell, sonderN: rows.length - normal.length };
  }

  // ── Ansicht ──
  window._wmWetter = null;
  let _laedt = false, _fehler = '';
  async function vorbereiten() {
    if(_laedt) return; _laedt = true;
    try {
      if(!_karte) { try { _karte = (await firebase.database().ref('almKarteWeiden').get()).val() || {}; } catch(e) { _karte = {}; } }
      const st = standort();
      if(st) {
        const rows = berechnen(null).rows;
        if(rows.length) window._wmWetter = { st, daten: await wetterLaden(st, rows[0].vt, rows[rows.length - 1].vt) };
        else window._wmWetter = { st, daten: {} };
      } else window._wmWetter = { st: null, daten: null };
      _fehler = '';
    } catch(e) { _fehler = String(e && e.message || e); window._wmWetter = window._wmWetter || { st: standort(), daten: null }; }
    finally { _laedt = false; if(window.currentView === 'weide_milch') render(); }
  }
  window.wmVerlaufMehr = function() { window._wmVerlaufAlle = true; render(); };

  window.renderWeideMilch = function() {
    if(!window._wmWetter && !_laedt) setTimeout(vorbereiten, 0);
    const ww = window._wmWetter || {};
    const { rows, liste, modell, sonderN } = berechnen(ww.daten);
    const st = ww.st || standort();
    const maxL = Math.max(1, ...liste.map(p => p.liter));
    const pct = p => {
      if(!modell || !(p.erw > 0)) return '<span style="color:var(--text3)">–</span>';
      const v = Math.round((p.ist / p.erw - 1) * 100);
      const farbe = v > 2 ? 'var(--green)' : v < -2 ? '#ff9632' : 'var(--text2)';
      return '<b style="color:' + farbe + '">' + (v > 0 ? '+' : '') + v + ' %</b>' + (p.erwTage < 3 ? ' <span style="font-size:.68rem;color:var(--text3)">(wenig Daten)</span>' : '');
    };
    const karten = liste.map(p => `
      <div class="card-section" style="padding:.6rem .75rem;margin-bottom:.5rem${p.k === OHNE ? ';opacity:.75' : ''}">
        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:.5rem">
          <b style="color:${p.k === OHNE ? 'var(--text2)' : 'var(--gold)'}">${p.k === OHNE ? '❔ ' : '🌿 '}${esc(p.name)}</b>
          <b>${zahl(p.liter)} L</b>
        </div>
        <div style="height:6px;background:var(--bg3);border-radius:3px;margin:.35rem 0 .45rem"><div style="height:6px;width:${Math.round(p.liter / maxL * 100)}%;background:${p.k === OHNE ? 'var(--text3)' : 'var(--green)'};border-radius:3px"></div></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:.15rem .6rem;font-size:.8rem;color:var(--text3)">
          <span>Tage: <b style="color:var(--text)">${zahl(p.tage, 1)}</b></span>
          <span>Ø pro Tag: <b style="color:var(--text)">${p.nTage > 0 ? zahl(p.nLiter / p.nTage) + ' L' : '–'}</b></span>
          <span>Ø Temperatur: <b style="color:var(--text)">${p.tempN > 0 ? zahl(p.temp / p.tempN, 1) + ' °C' : '–'}</b></span>
          <span>Regentage: <b style="color:var(--text)">${p.tempN > 0 ? zahl(p.regen, 1) : '–'}</b></span>
          <span style="grid-column:1/-1">Wetterbereinigt: ${pct(p)}</span>
        </div>
      </div>`).join('');
    const alle = window._wmVerlaufAlle, zeig = rows.slice().reverse().slice(0, alle ? 9999 : 21);
    const verlauf = zeig.map(r => `
      <div style="display:grid;grid-template-columns:4.2rem 1fr auto;gap:.4rem;padding:.4rem 0;border-bottom:1px solid var(--border);font-size:.8rem;align-items:center">
        <div><b>${new Date(r.d + 'T12:00').toLocaleDateString('de-AT', { day: '2-digit', month: '2-digit' })}</b><div style="font-size:.68rem;color:var(--text3)">${new Date(r.d + 'T12:00').toLocaleDateString('de-AT', { weekday: 'short' })}</div></div>
        <div>${r.weiden.length ? r.weiden.map(w => esc(w.name)).join(' + ') : '<span style="color:var(--text3)">ohne Weide-Eintrag</span>'}
          <div style="font-size:.7rem;color:var(--text3)">${r.w ? WMO(r.w.c) + ' ' + zahl(r.w.t, 1) + ' °C · ' + zahl(r.w.p, 1) + ' mm' : ''}${r.sonder.length ? ' <span style="color:#ff9632">⚠ ' + r.sonder.join(', ') + ' – nicht im Ø</span>' : r.hinweis ? ' · ' + r.hinweis : ''}</div></div>
        <div style="text-align:right"><b>${zahl(r.milch)} L</b>${r.molk > 0 ? '<div style="font-size:.68rem;color:var(--text3)">davon Molkerei ' + zahl(r.molk) + '</div>' : ''}</div>
      </div>`).join('');
    const mInfo = modell ? (modell.art === 'wetter'
      ? 'Erwartung aus Saisonverlauf und Wetter: je +1 °C ' + (modell.b[2] >= 0 ? '+' : '') + zahl(modell.b[2], 1) + ' L/Tag, je 1 mm Regen ' + (modell.b[3] >= 0 ? '+' : '') + zahl(modell.b[3], 1) + ' L/Tag, je Woche ' + (modell.b[1] >= 0 ? '+' : '') + zahl(modell.b[1], 0) + ' L/Tag.'
      : 'Noch zu wenig Tage mit Wetter – Erwartung nur aus dem Saisonverlauf.') : 'Für „wetterbereinigt“ braucht es mindestens 4 normale Tage.';
    return `
      <div class="page-header"><h2>📊 Milch pro Weide</h2><button class="btn-secondary" onclick="navigate('weide')">← Weide</button></div>
      <div style="font-size:.75rem;color:var(--text3);margin-bottom:.6rem;line-height:1.4">
        Milch = Kesselmilch Käse + Spezialitäten + Molkerei · gezählt für die Weide vom <b>Vortag</b>.
        Tage mit viel verworfener Milch (ab 5 %) oder Molkerei ohne Liter zählen nicht im Ø.
      </div>
      <div class="card-section" style="padding:.5rem .75rem;margin-bottom:.7rem;font-size:.78rem">
        ${st ? '📍 Wetter für ' + st.lat.toFixed(4) + ', ' + st.lon.toFixed(4) + ' <span style="color:var(--text3)">(' + esc(st.quelle) + ')</span>' : '<span style="color:#ff9632">📍 Kein Standort der Alm – ohne Standort gibt es kein Wetter.</span>'}
        ${_laedt ? ' · <span style="color:var(--text3)">⏳ Wetter wird geladen…</span>' : ''}
        ${_fehler ? '<div style="color:#ff9632">Wetter konnte nicht geladen werden (' + esc(_fehler) + ') <button class="btn-xs" onclick="window._wmWetter=null;render()">↻</button></div>' : ''}
        <div style="margin-top:.35rem;display:flex;gap:.4rem;flex-wrap:wrap"><button class="btn-xs" onclick="wmStandortSetzen('gps')">📡 Standort per GPS</button><button class="btn-xs" onclick="wmStandortSetzen('hand')">✏️ Koordinaten eingeben</button></div>
      </div>
      ${rows.length ? `
        <div class="section-title">Pro Weide</div>
        ${karten}
        <div style="font-size:.72rem;color:var(--text3);margin:-.1rem 0 .8rem">${mInfo}${sonderN ? ' ' + sonderN + ' Sondertag(e) nicht im Ø.' : ''} „Wetterbereinigt“ zeigt, wie viel mehr oder weniger Milch es auf der Weide gab als bei diesem Wetter und Saisonzeitpunkt zu erwarten war.</div>
        <div class="section-title">Verlauf je Tag</div>
        <div class="card-section" style="padding:.2rem .75rem;margin-bottom:.6rem">${verlauf}</div>
        ${!alle && rows.length > 21 ? '<button class="btn-secondary" style="width:100%;margin-bottom:.8rem" onclick="wmVerlaufMehr()">Alle ' + rows.length + ' Tage zeigen</button>' : ''}
      ` : '<div class="empty-state">Noch keine Tage mit Kesselmilch in dieser Saison.<br><span style="font-size:.8rem">Kesselmilch wird in der Sennerei-Produktion eingetragen.</span></div>'}
    `;
  };
})();
