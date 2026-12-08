// ══════════════════════════════════════════════════════════════════════════════
//  HP-EXTRAS (v1.0, v54.29) — kleine Verbesserungen
//   A4  Sync-Anzeige: wartende Milchwerte neben dem Verbindungspunkt
//   A5  Milchliste: Hinweis wenn sich die Kühe auf der Alm geändert haben
//   A11 Sonnenmodus: helles Farbschema mit hohem Kontrast (im AA-Menü)
//   A13 "Was ist neu" nach einem Update
// ══════════════════════════════════════════════════════════════════════════════
(function() {
  'use strict';
  const esc = s => (window.hpEsc ? window.hpEsc(s) : String(s == null ? '' : s));

  // ═══ A13: Was ist neu ═══════════════════════════════════════════════════
  // Neueste Version oben. Nur Punkte, die Nutzer merken.
  const CHANGELOG = [
    { v: 'v54.70', punkte: [
      'Weide → 📊 Milch pro Weide: Kesselmilch (Käse + Spezialitäten + Molkerei) je Weide vom Vortag, Ø pro Tag, Wetter auf der Alm und „wetterbereinigter“ Vergleich',
      'Benutzer-Liste lädt zuverlässiger (auch nach Rückkehr in die App)',
      'Abholung: Warnung bleibt über dem Ziffernblock sichtbar; keine Minus-Mengen mehr'
    ]},
    { v: 'v54.69', punkte: [
      'Abholung: kleine Warnung, wenn ein Bauer mehr Butter oder Käse (oder Naturalrückgabe) mitnimmt als ihm zusteht – speichern geht trotzdem'
    ]},
    { v: 'v54.67', punkte: [
      'Kühe aus Almabrechnung: Bauer mit kleinem Tippfehler wird erkannt (und gemeldet) statt doppelt angelegt; leere Felder in Excel löschen keine Werte mehr in der App; im Sommer trockengestellte Kühe bleiben trocken'
    ]},
    { v: 'v54.66', punkte: [
      'Benutzer (Admin): Liste lädt wieder sofort; bei jedem Benutzer steht „Zuletzt online“ (und welche App-Version er hat)'
    ]},
    { v: 'v54.65', punkte: [
      'Anrechenbare Milch: Zeitraum ist jetzt immer „seit der letzten Messung“ (passt auch, wenn nicht genau alle 7 Tage gemessen wird); jede Kuh mit Abzug bekommt einen fertigen Hinweistext (gemessen, verworfene Melkungen, Grund, anrechenbar)'
    ]},
    { v: 'v54.64', punkte: [
      'Milch bei Wartezeit: „Alles für Excel“ enthält jetzt pro Kuh und Messung die anrechenbare Milch (gemessen × nicht verworfene Melkungen ÷ 7) und Summen pro Bauer – Excel muss nichts mehr von Hand abziehen',
      'Milch-Export (xlsx): neue Blätter „Anrechenbar“ und „Pro Bauer“; im Kommentar der roten Zellen steht, wie viele Melkungen verworfen wurden'
    ]},
    { v: 'v54.63', punkte: [
      'Sennerei-Abholung: Eigener großer Ziffernblock bei Butter und Käse – die Handy-Tastatur verdeckt nichts mehr',
      '„Nächstes ▸“ springt ins nächste Feld, nach dem letzten Feld geht es zum nächsten Schritt; ◂ Zurück / Weiter ▸ immer direkt über dem Ziffernblock',
      'Butter: Klötze eingeben – die kg rechnet die App (Klotzgewicht aus den Etiketten-Einstellungen, Vorgabe 0,5 kg). „✓ Vorschlag übernehmen“ trägt z. B. 3 Klötze = 1,5 kg mit einem Tipp ein, darunter steht, ob es mehr oder weniger als zum Abholen ist',
      'Für Buchstaben in den Chargen: ⌨ ABC schaltet auf die normale Tastatur um'
    ]},
    { v: 'v54.62', punkte: [
      'Butter-Etiketten: Ein angebrochener Bogen wird weiterverwendet – der nächste Druck beginnt automatisch beim nächsten freien Etikett (vor dem Druck änderbar, 1 = neuer Bogen)'
    ]},
    { v: 'v54.61', punkte: [
      'Sennerei: Neuer Knopf „📤 Für Excel“ bei Produktion und Verkauf – speichert Produktion und Verkäufe der Saison als Datei für die Almabrechnung',
      'Sennerei-Abholung: „📥 Almabrechnung einlesen“ liest die Abholliste der Woche direkt aus der Excel-Datei. Saisonstart: „📥 Kühe aus Almabrechnung“. Neu überall: „📤 Alles für Excel“ (alle Daten in einer Datei)'
    ]},
    { v: 'v54.60', punkte: [
      'Saisonstart: Die Almabrechnung (Excel) kann direkt hochgeladen werden – Kühe werden über Ohrmarke bzw. Bauer + Name erkannt, „trocken“ wird übernommen, Besamungen werden korrigiert statt doppelt angelegt',
      'Neue Kuh: Nummer wird vorgeschlagen (Melkkühe fortlaufend, trockene ab 200)',
      'Sennerei → Produktion: Butter-Etiketten einstellen und drucken (🏷)'
    ]},
    { v: 'v54.59', punkte: [
      'Sennerei-Abholung: Wochen laden wieder schnell – Unterschriften werden kleiner und getrennt gespeichert (einmalige Umstellung beim ersten Öffnen)',
      'Abholung bleibt offen, wenn man kurz in eine andere App wechselt (vorher: „Bauer nicht gefunden“)'
    ]},
    { v: 'v54.58', punkte: [
      'Sennerei-Abholung: Bei „Letzte Tagesmilch“ zählen nur noch Kühe, die gemolken werden – trockene Kühe stehen als „trocken“ da'
    ]},
    { v: 'v54.57', punkte: [
      'Sennerei-Abholung: Abholliste aus der Almabrechnung (Excel) direkt als Datei einlesen – genauer als das PDF',
      'Woche → 📤 Für Excel exportieren: Abholungen zurück an die Almabrechnung'
    ]},
    { v: 'v54.55', punkte: [
      'Gelöschte Behandlungen verschwinden sofort',
      'Abgerissene Live-Verbindung (z.B. nach abgelaufener Anmeldung) baut sich selbst wieder auf – keine veralteten Daten mehr'
    ]},
    { v: 'v54.54', punkte: [
      'Lager und Kraftfutter: Mengen und Preise mit Komma eintragen (z.B. 2,5)',
      'Papierkorb zeigt bei Sennerei-Wochen und Verkäufen, worum es geht'
    ]},
    { v: 'v54.53', punkte: [
      'Kuh-Fenster: Warnung, wenn die Milch einer Kuh deutlich abfällt oder der Schalmtest schlechter wird',
      'Sennerei-Verkauf → 🧾 Abschluss: Tagessumme, Kassensturz und PDF',
      'Bauer-Fenster: 📈 Saisonen im Vergleich (Milch, Ø pro Kuh/Tag, Käse/Butter)',
      'Herdenvergleich → 📄 Rückblick: Saison-Rückblick als PDF'
    ]},
    { v: 'v54.52', punkte: [
      'Sennerei-Abholung: Käse und Butter in kg mit Komma eintragen (z.B. 10,52)',
      'Sennerei-PDF: Naturalrückgabe und Klötze landen jetzt in der richtigen Spalte; Laib-Feld startet leer',
      'Sennerei-PDF nochmal einlesen überschreibt bereits erfasste Abholungen nicht mehr',
      'Große Schrift: Seitentitel und Papierkorb besser lesbar'
    ]},
    { v: 'v54.51', punkte: [
      'Neu unter „Mehr“: 🗑 Papierkorb – gelöschte Einträge 30 Tage lang zurückholen'
    ]},
    { v: 'v54.50', punkte: [
      'Herdenzählung & Kontrolle: Bei jeder Kuh steht jetzt die Ohrmarke (Suche nach Ohrmarke möglich)',
      'Behandlung löschen: klare Meldung, falls die Anmeldung abgelaufen ist'
    ]},
    { v: 'v54.46', punkte: [
      'Milchliste: Einfach die gemessenen Liter eintragen – die App rechnet Verworfen & Co. selbst',
      'Wartezeit-Hinweis zeigt genau, wie viele Tage als verworfen zählen',
      'Neue Seitentitel: Sennerei-Abholung und Sennerei-Verkauf'
    ]},
    { v: 'v54.42', punkte: [
      'Saisonstart-Excel wird jetzt in wenigen Sekunden eingelesen (statt fast einer Minute)'
    ]},
    { v: 'v54.38', punkte: [
      'Sennerei-Produktion: Kesselmilch jetzt auch pro Spezialität',
      'Übersicht zeigt Kesselmilch Käse, Kesselmilch Spezialitäten und die produzierten Spezialitäten'
    ]},
    { v: 'v54.31', punkte: [
      'Selbsttest: AA-Menü oben rechts → 🧪 Selbsttest (Bericht kann an den Admin geschickt werden)',
      'Alle Programmteile und Symbole kommen jetzt direkt von der App – schnellerer Start, besser offline'
    ]},
    { v: 'v54.30', punkte: [
      'Papierkorb: Gelöschtes 30 Tage zurückholbar (Backup → Daten-Sicherheit)',
      'Daten-Check findet Unstimmigkeiten (fehlender Bauer, doppelte Nummer, Ohrmarke …)',
      'Behandlung: häufige Behandlungen mit einem Tipp übernehmen',
      'Saisonstart-Vorlage mit Auswahllisten, auf Wunsch mit Bauern & Kühen von heuer',
      'Admin: wöchentliche Wiederherstellungspunkte'
    ]},
    { v: 'v54.29', punkte: [
      'Sonnenmodus: helle Ansicht für draußen (AA-Menü oben rechts)',
      'Neben dem Verbindungspunkt siehst du, wie viele Milchwerte noch auf Internet warten',
      'Milchliste zeigt an, wenn eine Kuh neu auf die Alm gekommen ist',
      'Ohrmarken werden auf das österreichische Format geprüft',
      'Sennerei: Käse-Ausbeute (Liter Milch pro kg Käse)'
    ]},
    { v: 'v54.28', punkte: [
      'Eine Suche für alles: Mehr → Suche (auch Chargen, Verkäufe, Weiden, Gruppen)',
      'Abholungsliste zeigt jede Unterschrift einzeln',
      'Datenschutzerklärung'
    ]}
  ];
  window.HP_CHANGELOG = CHANGELOG;

  function zeigeWasIstNeu(force) {
    const aktuell = localStorage.getItem('hp_version');
    if(!aktuell) return;
    const gesehen = localStorage.getItem('hp_whatsnew_seen');
    if(!force && gesehen === aktuell) return;
    if(!force && !gesehen) { localStorage.setItem('hp_whatsnew_seen', aktuell); return; } // Erstinstallation: nichts zeigen
    // alle Einträge seit der zuletzt gesehenen Version (neueste zuerst)
    let neu = [];
    for(const c of CHANGELOG) { if(!force && c.v === gesehen) break; neu.push(c); if(force) break; }
    if(!neu.length) { localStorage.setItem('hp_whatsnew_seen', aktuell); return; }   // nur Fehlerbehebungen
    const eintrag = { v: neu.length > 1 ? neu[neu.length - 1].v + ' – ' + neu[0].v : neu[0].v, punkte: [].concat.apply([], neu.map(c => c.punkte)) };
    if(!eintrag.punkte.length) return;
    localStorage.setItem('hp_whatsnew_seen', aktuell);
    document.getElementById('hp-whatsnew')?.remove();
    const ov = document.createElement('div');
    ov.id = 'hp-whatsnew';
    ov.style.cssText = 'position:fixed;inset:0;z-index:99500;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:1rem';
    // v54.37: Fenster passt immer auf den Bildschirm – Liste scrollt, Knopf + ✕ bleiben sichtbar
    const MAX = 8;
    const punkte = eintrag.punkte.slice(0, MAX);
    const mehr = eintrag.punkte.length - punkte.length;
    ov.innerHTML =
      '<div style="background:var(--bg2);border:1px solid var(--gold2);border-radius:14px;max-width:420px;width:100%;max-height:calc(100vh - 2rem);max-height:calc(100dvh - 2rem);display:flex;flex-direction:column;box-shadow:var(--shadow);overflow:hidden">' +
        '<div style="display:flex;align-items:flex-start;gap:.5rem;padding:1rem 1.1rem .4rem">' +
          '<div style="flex:1"><div style="font-family:Georgia,serif;color:var(--gold);font-size:1.2rem;font-weight:700">✨ Was ist neu</div>' +
          '<div style="font-size:.75rem;color:var(--text3)">HerdenPro ' + esc(eintrag.v) + '</div></div>' +
          '<button type="button" aria-label="Schließen" onclick="document.getElementById(\'hp-whatsnew\').remove()" style="flex:0 0 auto;width:2.4rem;height:2.4rem;border-radius:50%;border:1px solid var(--border2);background:var(--bg3);color:var(--text);font-size:1.1rem;cursor:pointer">✕</button>' +
        '</div>' +
        '<div style="flex:1 1 auto;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:0 1.1rem">' +
          '<ul style="margin:0 0 .6rem 1.1rem;padding:0;color:var(--text);font-size:.9rem;line-height:1.5">' +
            punkte.map(p => '<li>' + esc(p) + '</li>').join('') +
          '</ul>' +
          (mehr > 0 ? '<div style="font-size:.78rem;color:var(--text3);margin-bottom:.6rem">… und ' + mehr + ' weitere Verbesserungen</div>' : '') +
        '</div>' +
        '<div style="padding:.6rem 1.1rem 1rem;border-top:1px solid var(--border)">' +
          '<button class="btn-primary" style="width:100%" onclick="document.getElementById(\'hp-whatsnew\').remove()">Alles klar</button>' +
        '</div>' +
      '</div>';
    ov.addEventListener('click', e => { if(e.target === ov) ov.remove(); });
    document.body.appendChild(ov);
  }
  window.hpZeigeWasIstNeu = function() { zeigeWasIstNeu(true); };

  // ═══ A11: Sonnenmodus ═══════════════════════════════════════════════════
  const HELL_CSS = `
    html.hp-hell {
      --bg:#f4f1e6; --bg2:#fbfaf5; --bg3:#ebe6d4; --bg4:#e0d9c3;
      --border:#cbc2a6; --border2:#ada282;
      --text:#17170f; --text2:#35521a; --text3:#5a624b;
      --gold:#7d5a0f; --gold2:#6e4f0c; --gold3:#94701a;
      --green:#2a7a2e; --green2:#226626; --red:#b3261e; --orange:#a8520f; --blue:#1d5d8a; --purple:#5a3789;
      --shadow:0 4px 18px rgba(0,0,0,.14); --shadow-sm:0 2px 6px rgba(0,0,0,.1);
      color-scheme: light;
    }
    html.hp-hell body { background: var(--bg) !important; color: var(--text); }
    html.hp-hell #root { background: var(--bg) !important; }
    html.hp-hell #topbar, html.hp-hell #bottom-nav, html.hp-hell .bottom-nav { background: var(--bg2) !important; border-color: var(--border) !important; }
    html.hp-hell .list-card, html.hp-hell .card-section, html.hp-hell .stat-card, html.hp-hell .form-sheet { background: var(--bg2) !important; }
    html.hp-hell input, html.hp-hell select, html.hp-hell textarea, html.hp-hell .inp { background: #fff !important; color: var(--text) !important; border-color: var(--border2) !important; }
    html.hp-hell .btn-primary { color: #fff !important; }
  `;
  function setzeHell(an) {
    document.documentElement.classList.toggle('hp-hell', !!an);
    try { localStorage.setItem('hp_hell', an ? '1' : '0'); } catch(e) {}
    const meta = document.querySelector('meta[name="theme-color"]');
    if(meta) meta.setAttribute('content', an ? '#f4f1e6' : '#0c1a09');
    const b = document.getElementById('hp-hell-btn');
    if(b) b.textContent = an ? '🌙 Dunkle Ansicht' : '☀️ Sonnenmodus (hell)';
  }
  window.hpSonnenmodus = function() { setzeHell(!document.documentElement.classList.contains('hp-hell')); };
  (function initHell() {
    const st = document.createElement('style'); st.id = 'hp-hell-css'; st.textContent = HELL_CSS; document.head.appendChild(st);
    try { if(localStorage.getItem('hp_hell') === '1') setzeHell(true); } catch(e) {}
  })();
  function hellKnopfEinbauen() {
    const pop = document.getElementById('schrift-popup');
    if(!pop) return false;
    if(document.getElementById('hp-hell-btn')) return true;
    const b = document.createElement('button');
    b.id = 'hp-hell-btn';
    b.type = 'button';
    b.style.cssText = 'display:block;width:100%;margin-top:.6rem;padding:.55rem;border-radius:8px;border:1.5px solid var(--gold2);background:var(--bg3);color:var(--text);font-weight:700;cursor:pointer';
    b.onclick = function(e) { e.stopPropagation(); window.hpSonnenmodus(); };
    pop.appendChild(b);
    setzeHell(document.documentElement.classList.contains('hp-hell'));
    return true;
  }

  // ═══ A4: Sync-Anzeige ═══════════════════════════════════════════════════
  function wartendeMilchwerte() {
    try {
      const pid = (window.FIREBASE_CONFIG && window.FIREBASE_CONFIG.projectId) || 'default';
      const p = JSON.parse(localStorage.getItem('milchPendingV2:' + pid) || '{}');
      let n = 0; for(const k in p) n += Object.keys(p[k] || {}).length;
      return n;
    } catch(e) { return 0; }
  }
  function syncAnzeige() {
    const dot = document.getElementById('sync-dot');
    if(!dot) return;
    let pill = document.getElementById('hp-sync-pill');
    const n = wartendeMilchwerte();
    const offline = !navigator.onLine;
    if(!n && !offline) { if(pill) pill.remove(); return; }
    if(!pill) {
      pill = document.createElement('button');
      pill.id = 'hp-sync-pill';
      pill.type = 'button';
      pill.style.cssText = 'border:1.5px solid var(--orange);background:rgba(208,112,48,.15);color:var(--orange);border-radius:10px;padding:.1rem .45rem;font-size:.7rem;font-weight:800;cursor:pointer;line-height:1.3;white-space:nowrap';
      pill.onclick = function() {
        if(typeof window.showMilchPendingDetails === 'function') window.showMilchPendingDetails();
        else alert(wartendeMilchwerte() + ' Milchwert(e) warten auf Internet. Sie werden automatisch übertragen, sobald wieder Empfang ist.');
      };
      dot.parentNode.insertBefore(pill, dot);
    }
    pill.textContent = (offline ? '📴 offline' : '⏳') + (n ? ' · ' + n + ' wartend' : '');
    pill.title = n ? n + ' Milchwert(e) noch nicht übertragen' : 'Keine Internetverbindung';
  }

  // ═══ A5: Milchliste – Kühe geändert? ════════════════════════════════════
  function melkKuehe() {
    const k = window.kuehe || {};
    return Object.keys(k).filter(id => {
      const x = k[id];
      if(!x || x.almStatus !== 'oben') return false;
      const l = String(x.laktation || '').toLowerCase();
      return l !== 'trocken' && l !== 'trockengestellt';
    });
  }
  function milchListeCheck() {
    if(window.currentView !== 'milch_erfassen') { document.getElementById('hp-milch-neu')?.remove(); return; }
    if(window._milchZeigeAlle === true) return;   // "alle Kühe"-Ansicht: nicht vergleichen
    const rows = [...new Set([...document.querySelectorAll('#main-content input.kuh-liter[data-id]')].map(i => i.dataset.id))];
    if(!rows.length) return;
    const soll = melkKuehe();
    const neu = soll.filter(id => !rows.includes(id));
    const weg = rows.filter(id => !soll.includes(id));
    let box = document.getElementById('hp-milch-neu');
    if(!neu.length && !weg.length) { if(box) box.remove(); return; }
    const k = window.kuehe || {};
    const txt = [];
    if(neu.length) txt.push('Neu auf der Alm: ' + neu.slice(0, 4).map(id => '#' + esc(k[id] && k[id].nr)).join(', ') + (neu.length > 4 ? ' …' : ''));
    if(weg.length) txt.push(weg.length + ' nicht mehr in der Melkliste');
    const html = '<div style="flex:1;font-size:.82rem">🐄 ' + txt.join(' · ') + '</div>' +
      '<button type="button" class="btn-xs" style="background:var(--gold);color:#000;border:none;font-weight:800" onclick="hpMilchListeNeu()">Liste aktualisieren</button>';
    if(!box) {
      box = document.createElement('div');
      box.id = 'hp-milch-neu';
      box.style.cssText = 'display:flex;align-items:center;gap:.5rem;background:rgba(212,168,75,.12);border:1px solid var(--gold2);border-radius:10px;padding:.5rem .7rem;margin:.4rem 0 .6rem';
      const mc = document.getElementById('main-content');
      if(mc) mc.insertBefore(box, mc.firstChild);
    }
    box.innerHTML = html;
  }
  // Neu zeichnen, aber gewähltes Datum + Melkzeit behalten (Werte kommen aus DB/Zwischenspeicher)
  window.hpMilchListeNeu = function() {
    const datum = document.getElementById('m-datum')?.value;
    const zeit = document.getElementById('m-zeit')?.value || 'morgen';
    window._lastView = null;
    if(typeof render === 'function') render();
    setTimeout(() => {
      const d = document.getElementById('m-datum');
      if(d && datum) { d.value = datum; d.dispatchEvent(new Event('change', { bubbles: true })); d.dispatchEvent(new Event('input', { bubbles: true })); }
      const btn = document.getElementById('m-zeit-' + zeit);
      if(btn && typeof window.selectMilchZeit === 'function') window.selectMilchZeit(zeit, btn);
      document.getElementById('hp-milch-neu')?.remove();
    }, 150);
  };

  // ═══ Takt ═══════════════════════════════════════════════════════════════
  function tick() {
    try { syncAnzeige(); } catch(e) {}
    try { milchListeCheck(); } catch(e) {}
    try { hellKnopfEinbauen(); } catch(e) {}
  }
  window.addEventListener('online', tick);
  window.addEventListener('offline', tick);
  setInterval(tick, 3000);
  setTimeout(tick, 1500);
  setTimeout(() => zeigeWasIstNeu(false), 4000);

  console.log('[HP-Extras] geladen');
})();
