import { EventBus } from './core/event-bus.js';
import { angleDiff } from './core/geo.js';
import { createSeedRoadGraph, fetchLiveOsmRoadGraph, geocodePlace } from './core/osm-loader.js';
import { DrivingSimulation } from './core/simulation.js';
import { ThreeStreetScene } from './renderer/three-street-scene.js';
import { Photoreal3DScene } from './renderer/photoreal-3d-scene.js';
import { GpsMinimap } from './renderer/minimap.js';
import { CITIES, VEHICLES, MODES, THEMES, BEHAVIORS, SAMPLE_MOD } from './mods/catalog.js';

const GOOGLE_KEY_STORAGE = 'sw_google_3dtiles_key';
const RENDERER_MODE_STORAGE = 'sw_renderer_mode';

const bus = new EventBus();
const sim = new DrivingSimulation(bus);
let scene3D = null;
let rendererMode = 'stylized'; // 'photoreal' | 'stylized'

const minimap = new GpsMinimap(
  document.getElementById('radar'),
  document.getElementById('radar-tap'),
  document.getElementById('radar-zoom')
);

const hudCanvas = document.getElementById('overlay-hud');
const hudCtx = hudCanvas.getContext('2d');
const sheet = document.getElementById('sheet');
const osmPill = document.getElementById('osm-pill');

let audioCtx = null;
let hintHidden = false;
let cityLoadSeq = 0;

function unlockAudio() {
  if (audioCtx) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (AC) { try { audioCtx = new AC(); } catch (_) {} }
}

function playChime(freqs) {
  if (!audioCtx) return;
  try {
    const now = audioCtx.currentTime;
    freqs.forEach((f, i) => {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = 'triangle';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.06, now + i * 0.065);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.065 + 0.2);
      o.connect(g);
      g.connect(audioCtx.destination);
      o.start(now + i * 0.065);
      o.stop(now + i * 0.065 + 0.22);
    });
  } catch (_) {}
}
bus.on('audio:chime', playChime);

function hideHint() {
  if (hintHidden) return;
  hintHidden = true;
  const el = document.getElementById('gesture-hint');
  if (el) el.classList.add('gone');
}

function resetTouchInputs() {
  Object.assign(sim.gesture, { active: false, id: null, dy: 0, steer: 0, vZone: 'cruise', brakeAmt: 0, reverseAmt: 0, horizTriggered: false });
  sim.pillTouch.brake = false;
  sim.pillTouch.drift = false;
  sim.pillTouch.boost = false;
  ['ctl-brake', 'ctl-drift', 'ctl-boost'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.remove('held');
  });
}

function setOsmStatus(text, fadeAfterMs = 0) {
  if (!osmPill) return;
  osmPill.textContent = text;
  osmPill.classList.remove('done');
  if (fadeAfterMs > 0) {
    setTimeout(() => osmPill.classList.add('done'), fadeAfterMs);
  }
}

async function selectCity(city) {
  const seq = ++cityLoadSeq;
  const seed = createSeedRoadGraph(city);
  sim.initCity(city, seed);
  scene3D.resetOrigin();
  minimap.snapHeading(sim.player.heading);
  renderSheet();

  setOsmStatus(`Streaming live OpenStreetMap roads for ${city.name}...`);
  const liveGraph = await fetchLiveOsmRoadGraph(city);
  if (seq !== cityLoadSeq) return;
  if (liveGraph) {
    sim.upgradeGraphLive(liveGraph);
    scene3D.resetOrigin();
    setOsmStatus(`Live OSM loaded: ${liveGraph.streetNames.size} real streets in ${city.name}`, 2800);
  } else {
    setOsmStatus(`Using local GPS map for ${city.name} (Overpass busy)`, 3200);
  }
}

// === MOBILE-NATIVE SINGLE-FAMILY GESTURE CONTROLS ===
function startG(id, x, y) {
  if (sheet.classList.contains('open')) return;
  unlockAudio();
  hideHint();
  if (sim.robotOn) { sim.robotOn = false; syncBtns(); }
  Object.assign(sim.gesture, { active: true, id, sx: x, sy: y, cx: x, cy: y, dy: 0, steer: 0, vZone: 'cruise', brakeAmt: 0, reverseAmt: 0, horizTriggered: false });
}

function moveG(id, x, y) {
  if (!sim.gesture.active || sim.gesture.id !== id) return;
  sim.gesture.cx = x;
  sim.gesture.cy = y;
  const dx = x - sim.gesture.sx;
  const dy = y - sim.gesture.sy;
  sim.gesture.dy = dy;

  if (sim.laneAssist && !sim.pillTouch.drift && !sim.gesture.horizTriggered && Math.abs(dx) >= 34 && Math.abs(dx) > Math.abs(dy) * 1.1) {
    sim.gesture.horizTriggered = true;
    sim.triggerLaneOrTurn(dx > 0 ? 'right' : 'left');
  }

  const dead = 14;
  const rawDx = Math.abs(dx) < dead ? 0 : dx > 0 ? dx - dead : dx + dead;
  const norm = Math.max(-1, Math.min(1, rawDx / 88));
  sim.gesture.steer = Math.sign(norm) * Math.pow(Math.abs(norm), 1.32);

  if (dy < -52) {
    sim.gesture.vZone = 'boost';
    sim.gesture.brakeAmt = 0;
    sim.gesture.reverseAmt = 0;
    if (sim.player.boostT <= 0.1) {
      sim.player.boostT = 1.25;
      sim.toast('TURBO BOOST!', 'ok');
      playChime([520, 780]);
    }
  } else if (dy > 76) {
    sim.gesture.vZone = 'reverse';
    sim.gesture.brakeAmt = 0;
    sim.gesture.reverseAmt = Math.max(0.35, Math.min(1, (dy - 76) / 56));
  } else if (dy > 24) {
    sim.gesture.vZone = 'stop';
    sim.gesture.brakeAmt = Math.max(0.45, Math.min(1, (dy - 24) / 38));
    sim.gesture.reverseAmt = 0;
  } else {
    sim.gesture.vZone = 'cruise';
    sim.gesture.brakeAmt = 0;
    sim.gesture.reverseAmt = 0;
  }
}

function endG(id) {
  if (!sim.gesture.active || sim.gesture.id !== id) return;
  Object.assign(sim.gesture, { active: false, id: null, dy: 0, steer: 0, vZone: 'cruise', brakeAmt: 0, reverseAmt: 0, horizTriggered: false });
}

if (window.PointerEvent) {
  hudCanvas.addEventListener('pointerdown', (e) => { startG(e.pointerId, e.clientX, e.clientY); try { hudCanvas.setPointerCapture(e.pointerId); } catch (_) {} });
  hudCanvas.addEventListener('pointermove', (e) => moveG(e.pointerId, e.clientX, e.clientY));
  hudCanvas.addEventListener('pointerup', (e) => endG(e.pointerId));
  hudCanvas.addEventListener('pointercancel', (e) => endG(e.pointerId));
} else {
  hudCanvas.addEventListener('touchstart', (e) => { if (e.changedTouches[0]) { e.preventDefault(); const t = e.changedTouches[0]; startG('t' + t.identifier, t.clientX, t.clientY); } }, { passive: false });
  hudCanvas.addEventListener('touchmove', (e) => { e.preventDefault(); for (const t of e.changedTouches) moveG('t' + t.identifier, t.clientX, t.clientY); }, { passive: false });
  hudCanvas.addEventListener('touchend', (e) => { for (const t of e.changedTouches) endG('t' + t.identifier); });
  hudCanvas.addEventListener('touchcancel', (e) => { for (const t of e.changedTouches) endG('t' + t.identifier); });
}

function bindPill(id, keyName) {
  const el = document.getElementById(id);
  const dn = (e) => {
    e.preventDefault();
    e.stopPropagation();
    unlockAudio();
    hideHint();
    if (sim.robotOn) { sim.robotOn = false; syncBtns(); }
    sim.pillTouch[keyName] = true;
    el.classList.add('held');
    if (e.pointerId !== undefined && el.setPointerCapture) { try { el.setPointerCapture(e.pointerId); } catch (_) {} }
  };
  const up = (e) => {
    if (e) { e.preventDefault(); e.stopPropagation(); }
    sim.pillTouch[keyName] = false;
    el.classList.remove('held');
  };
  if (window.PointerEvent) {
    el.addEventListener('pointerdown', dn);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  } else {
    el.addEventListener('touchstart', dn, { passive: false });
    el.addEventListener('touchend', up, { passive: false });
    el.addEventListener('touchcancel', up, { passive: false });
  }
}
bindPill('ctl-brake', 'brake');
bindPill('ctl-drift', 'drift');
bindPill('ctl-boost', 'boost');
window.addEventListener('blur', resetTouchInputs);

window.addEventListener('keydown', (e) => {
  if (document.activeElement && (document.activeElement.tagName === 'TEXTAREA' || document.activeElement.tagName === 'INPUT')) return;
  unlockAudio();
  hideHint();
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k) && sim.robotOn) {
    sim.robotOn = false;
    syncBtns();
  }
  if (!e.repeat && sim.laneAssist && !sim.keys.has(' ')) {
    if (k === 'a' || k === 'arrowleft') sim.triggerLaneOrTurn('left');
    if (k === 'd' || k === 'arrowright') sim.triggerLaneOrTurn('right');
  }
  sim.keys.add(k);
  if (k === 'c') cycleCam();
  if (k === 'g') sim.peekGps();
  if (k === 'r') toggleRobot();
  if (k === 'm') toggleSheet();
});
window.addEventListener('keyup', (e) => sim.keys.delete(e.key.toLowerCase()));

// === HUD COMPASS DISC & GESTURE OVERLAY ===
function renderOverlayHud() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = hudCanvas.clientWidth || window.innerWidth;
  const H = hudCanvas.clientHeight || window.innerHeight;
  const pw = Math.floor(W * dpr);
  const ph = Math.floor(H * dpr);
  if (hudCanvas.width !== pw || hudCanvas.height !== ph) {
    hudCanvas.width = pw;
    hudCanvas.height = ph;
  }
  hudCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  hudCtx.clearRect(0, 0, W, H);

  // Top-Center HUD Compass Arrow (always clear of the road!)
  if (sim.session.target && sim.session.showArrow) {
    const tgtAng = Math.atan2(sim.session.target.x - sim.player.x, sim.session.target.y - sim.player.y);
    const relAng = angleDiff(tgtAng, sim.player.heading);
    const distM = Math.round(Math.hypot(sim.session.target.x - sim.player.x, sim.session.target.y - sim.player.y));
    const ax = W * 0.5;
    const ctaVis = Boolean(prCta && !prCta.classList.contains('hidden'));
    const turnVis = Boolean(sim.player.pendingTurn || sim.player.activeTurn);
    const ay = 136 + (ctaVis ? 34 : 0) + (turnVis ? 34 : 0) + Math.sin(sim.simTime * 5) * 2.5;
    const isPick = sim.session.target.type === 'pickup';
    const isDrop = sim.session.target.type === 'dropoff';
    const aFill = isPick ? '#22c55e' : isDrop ? '#f59e0b' : '#38bdf8';
    const aBorder = isPick ? '#dcfce7' : isDrop ? '#fef08a' : '#e0f2fe';

    hudCtx.save();
    hudCtx.fillStyle = 'rgba(10, 15, 28, 0.58)';
    hudCtx.beginPath();
    hudCtx.arc(ax, ay, 24, 0, Math.PI * 2);
    hudCtx.fill();
    hudCtx.strokeStyle = 'rgba(255,255,255,0.22)';
    hudCtx.lineWidth = 1.5;
    hudCtx.stroke();

    hudCtx.translate(ax, ay);
    hudCtx.rotate(relAng);
    hudCtx.fillStyle = aFill;
    hudCtx.strokeStyle = aBorder;
    hudCtx.lineWidth = 2;
    hudCtx.beginPath();
    hudCtx.moveTo(0, -16);
    hudCtx.lineTo(12, 11);
    hudCtx.lineTo(0, 5);
    hudCtx.lineTo(-12, 11);
    hudCtx.closePath();
    hudCtx.fill();
    hudCtx.stroke();
    hudCtx.restore();

    // Distance pill below compass disc
    hudCtx.save();
    hudCtx.font = '800 10px -apple-system, BlinkMacSystemFont, sans-serif';
    hudCtx.textAlign = 'center';
    hudCtx.textBaseline = 'middle';
    const dTxt = distM >= 1000 ? `${(distM / 1000).toFixed(1)}km` : `${distM}m`;
    const dw = hudCtx.measureText(dTxt).width + 12;
    hudCtx.fillStyle = 'rgba(10, 15, 28, 0.82)';
    hudCtx.beginPath();
    hudCtx.roundRect ? hudCtx.roundRect(ax - dw / 2, ay + 22, dw, 16, 8) : hudCtx.rect(ax - dw / 2, ay + 22, dw, 16);
    hudCtx.fill();
    hudCtx.fillStyle = '#f8fafc';
    hudCtx.fillText(dTxt, ax, ay + 30);
    hudCtx.restore();
  }

  // Mobile thumb gesture guide (Boost / Stop / Reverse)
  if (sim.gesture.active) {
    const { sx, sy, dy, steer, vZone } = sim.gesture;
    const clampedDy = Math.max(-68, Math.min(110, dy));
    hudCtx.save();
    hudCtx.strokeStyle = 'rgba(255,255,255,0.28)';
    hudCtx.lineWidth = 2;
    hudCtx.beginPath();
    hudCtx.moveTo(sx - 70, sy);
    hudCtx.lineTo(sx + 70, sy);
    hudCtx.moveTo(sx, sy - 54);
    hudCtx.lineTo(sx, sy + 104);
    hudCtx.stroke();

    hudCtx.font = '800 9px -apple-system, BlinkMacSystemFont, sans-serif';
    hudCtx.textAlign = 'center';
    hudCtx.textBaseline = 'middle';
    hudCtx.fillStyle = 'rgba(255,255,255,0.6)';
    hudCtx.fillText('BOOST', sx, sy - 64);
    hudCtx.fillText('STOP', sx + 30, sy + 48);
    hudCtx.fillText('REV', sx + 28, sy + 92);

    const kx = sx + steer * 72;
    const ky = sy + clampedDy;
    hudCtx.fillStyle = vZone === 'reverse' ? 'rgba(220,38,38,0.95)' : vZone === 'stop' ? 'rgba(245,158,11,0.95)' : vZone === 'boost' ? 'rgba(22,163,74,0.95)' : 'rgba(250,204,21,0.92)';
    hudCtx.beginPath();
    hudCtx.arc(kx, ky, 18, 0, Math.PI * 2);
    hudCtx.fill();
    const kLbl = vZone === 'reverse' ? 'REV' : vZone === 'stop' ? 'STOP' : vZone === 'boost' ? 'GO!' : '';
    if (kLbl) {
      hudCtx.fillStyle = '#fff';
      hudCtx.fillText(kLbl, kx, ky + 0.5);
    }
    hudCtx.restore();
  }
}

// === UI & MOD WORKBENCH ===
function toggleSheet(force) {
  const open = force !== undefined ? force : !sheet.classList.contains('open');
  sheet.classList.toggle('open', open);
  sim.sheetOpen = open;
  if (open) resetTouchInputs();
}

function cycleCam() {
  sim.camMode = sim.camMode === 'chase' ? 'hood' : sim.camMode === 'hood' ? 'aerial' : 'chase';
  syncBtns();
  sim.toast(`Camera: ${sim.camMode.toUpperCase()}`);
}

function toggleRobot() {
  sim.robotOn = !sim.robotOn;
  syncBtns();
  sim.toast(sim.robotOn ? 'Auto-Pilot ON' : 'Manual Driving');
}

function syncBtns() {
  const rb = document.getElementById('b-robot');
  rb.textContent = sim.robotOn ? 'Auto: ON' : 'Auto';
  rb.classList.toggle('on', sim.robotOn);
  document.getElementById('lbl-lane').textContent = sim.laneAssist ? 'ON' : 'OFF';
  document.getElementById('opt-lane').classList.toggle('sel', sim.laneAssist);
  document.getElementById('lbl-auto').textContent = sim.autoCruise ? 'ON' : 'OFF';
  document.getElementById('opt-auto').classList.toggle('sel', sim.autoCruise);
  document.getElementById('lbl-terrain').textContent = sim.terrainOn ? 'ON' : 'OFF';
  document.getElementById('opt-terrain').classList.toggle('sel', sim.terrainOn);
  document.getElementById('lbl-cam').textContent = sim.camMode[0].toUpperCase() + sim.camMode.slice(1);
}

function renderSheet() {
  const build = (id, items, selId, onPick) => {
    const el = document.getElementById(id);
    el.innerHTML = '';
    for (const it of items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mod-opt' + (it.id === selId ? ' sel' : '');
      b.innerHTML = `<div class="mo-t"><span>${it.name}</span></div><div class="mo-s">${it.subtitle || it.description || ''}</div>`;
      b.onclick = () => onPick(it);
      el.appendChild(b);
    }
  };
  build('l-cities', CITIES, sim.city.id, (c) => { selectCity(c); toggleSheet(false); });
  build('l-themes', THEMES, sim.theme.id, (t) => { scene3D.setTheme(t); renderSheet(); });
  build('l-modes', MODES, sim.mode.id, (m) => sim.startMode(m, false));
  build('l-veh', VEHICLES, sim.veh.id, (v) => { sim.veh = v; sim.navCache.key = ''; renderSheet(); });

  const behEl = document.getElementById('l-beh');
  behEl.innerHTML = '';
  for (const b of [...BEHAVIORS, ...sim.customMods]) {
    const on = sim.activeBehaviors.has(b.id);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mod-opt' + (on ? ' sel' : '');
    btn.innerHTML = `<div class="mo-t"><span>${b.name}</span><span style="color:#facc15;">${on ? 'ACTIVE' : 'OFF'}</span></div><div class="mo-s">${b.description || ''}</div>`;
    btn.onclick = () => {
      if (on) sim.activeBehaviors.delete(b.id);
      else sim.activeBehaviors.add(b.id);
      sim.spawnTraffic();
      renderSheet();
    };
    behEl.appendChild(btn);
  }
}

bus.on('ui:refresh', renderSheet);

document.getElementById('b-mods').onclick = () => toggleSheet();
document.getElementById('b-close').onclick = () => toggleSheet(false);
document.getElementById('b-robot').onclick = toggleRobot;
document.getElementById('mission-tap').onclick = () => sim.peekGps();
document.getElementById('radar-tap').onclick = () => minimap.toggleExpand();
document.getElementById('speed-tap').onclick = cycleCam;
document.getElementById('turn-pill').onclick = () => {
  if (sim.player.pendingTurn && !sim.player.activeTurn) {
    sim.player.pendingTurn = null;
    sim.toast('Turn signal cancelled');
  }
};
document.getElementById('opt-lane').onclick = () => { sim.laneAssist = !sim.laneAssist; syncBtns(); sim.toast(`Lane Guard Rails: ${sim.laneAssist ? 'ON' : 'OFF'}`); };
document.getElementById('opt-auto').onclick = () => { sim.autoCruise = !sim.autoCruise; syncBtns(); };
document.getElementById('opt-terrain').onclick = () => { if (scene3D) scene3D.setTerrainEnabled(!sim.terrainOn); syncBtns(); sim.toast(`High 3D Detail: ${sim.terrainOn ? 'ON' : 'OFF'}`); };
document.getElementById('opt-cam').onclick = cycleCam;

// === GOOGLE PHOTOREALISTIC 3D TILES MANAGER (localStorage-only key, never committed) ===
const prCta = document.getElementById('photoreal-cta');
const prStatus = document.getElementById('pr-status');
const prKeyInput = document.getElementById('pr-key-input');
const prMsg = document.getElementById('pr-msg');
const prToggleBtn = document.getElementById('b-pr-toggle');
const prClearBtn = document.getElementById('b-pr-clear');

function getSavedGoogleKey() {
  try { return (localStorage.getItem(GOOGLE_KEY_STORAGE) || '').trim(); } catch (_) { return ''; }
}

function syncPhotorealUi(statusOverride, isError = false) {
  const key = getSavedGoogleKey();
  const hasKey = Boolean(key);
  if (prKeyInput && document.activeElement !== prKeyInput) {
    prKeyInput.value = key;
  }
  if (prCta) prCta.classList.toggle('hidden', hasKey && rendererMode === 'photoreal');
  if (prToggleBtn) {
    prToggleBtn.classList.toggle('hidden', !hasKey);
    prToggleBtn.textContent = rendererMode === 'photoreal' ? 'Switch to Stylized 3D' : 'Switch to Google 3D Tiles';
  }
  if (prClearBtn) prClearBtn.classList.toggle('hidden', !hasKey);
  if (prStatus) {
    prStatus.classList.toggle('live', rendererMode === 'photoreal' && !isError);
    prStatus.textContent =
      statusOverride ||
      (rendererMode === 'photoreal'
        ? 'Mode: Google Photorealistic 3D Tiles (Real Port Moody buildings, trees & signs!)'
        : 'Mode: Stylized 3D · Paste a Google Map Tiles API key below for real photographed 3D Port Moody.');
  }
}

function mountRenderer(wantMode) {
  const key = getSavedGoogleKey();
  const nextMode = wantMode === 'photoreal' && key ? 'photoreal' : 'stylized';

  if (scene3D && typeof scene3D.destroy === 'function') {
    scene3D.destroy();
  }
  rendererMode = nextMode;
  try { localStorage.setItem(RENDERER_MODE_STORAGE, nextMode); } catch (_) {}

  if (nextMode === 'photoreal') {
    syncPhotorealUi('Loading CesiumJS & Google Photorealistic 3D Tiles...');
    setOsmStatus('Loading real Google Photorealistic 3D Tiles...');
    scene3D = new Photoreal3DScene('map', sim, key, {
      onReady: () => {
        syncPhotorealUi('Mode: Google Photorealistic 3D Tiles LIVE');
        setOsmStatus('Google Photorealistic 3D Tiles LIVE!', 2600);
        sim.toast('Photorealistic 3D LIVE!', 'ok');
      },
      onError: (msg) => {
        if (prMsg) {
          prMsg.style.color = '#f87171';
          prMsg.textContent = msg;
        }
        sim.toast('Google 3D Tiles key error — check Mods', 'warn');
        mountRenderer('stylized');
        syncPhotorealUi('Google 3D Tiles failed — switched back to Stylized 3D.', true);
      }
    });
  } else {
    scene3D = new ThreeStreetScene('map', sim);
    if (sim.graph) scene3D.resetOrigin();
    syncPhotorealUi();
  }
}

if (prCta) {
  prCta.onclick = () => {
    toggleSheet(true);
    if (prKeyInput) setTimeout(() => prKeyInput.focus(), 220);
  };
}

document.getElementById('pr-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const key = (prKeyInput.value || '').trim();
  if (!key) {
    if (prMsg) {
      prMsg.style.color = '#f87171';
      prMsg.textContent = 'Paste your Google Maps Map Tiles API key first.';
    }
    return;
  }
  try { localStorage.setItem(GOOGLE_KEY_STORAGE, key); } catch (_) {}
  if (prMsg) {
    prMsg.style.color = '#4ade80';
    prMsg.textContent = 'Key saved locally in this browser. Loading Google Photorealistic 3D Tiles...';
  }
  mountRenderer('photoreal');
  toggleSheet(false);
});

if (prToggleBtn) {
  prToggleBtn.onclick = () => {
    mountRenderer(rendererMode === 'photoreal' ? 'stylized' : 'photoreal');
    toggleSheet(false);
  };
}

if (prClearBtn) {
  prClearBtn.onclick = () => {
    try {
      localStorage.removeItem(GOOGLE_KEY_STORAGE);
      localStorage.setItem(RENDERER_MODE_STORAGE, 'stylized');
    } catch (_) {}
    if (prKeyInput) prKeyInput.value = '';
    if (prMsg) {
      prMsg.style.color = '#38bdf8';
      prMsg.textContent = 'Key cleared from this browser.';
    }
    mountRenderer('stylized');
  };
}

// "Drive Anywhere" live Nominatim teleport
document.getElementById('place-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const inp = document.getElementById('place-input');
  const msg = document.getElementById('place-msg');
  const q = inp.value.trim();
  if (!q) return;
  msg.textContent = `Finding "${q}"...`;
  try {
    const customCity = await geocodePlace(q);
    msg.textContent = `Loaded ${customCity.name}!`;
    await selectCity(customCity);
    toggleSheet(false);
  } catch (err) {
    msg.textContent = err.message || 'Could not locate place';
  }
});

// Live JSON Mod Injector
const jsonBox = document.getElementById('mod-json');
jsonBox.value = JSON.stringify(SAMPLE_MOD, null, 2);
document.getElementById('b-inject').onclick = () => {
  const err = document.getElementById('mod-err');
  try {
    const m = JSON.parse(jsonBox.value);
    if (!m.id || !m.name) throw new Error('Requires id & name');
    sim.customMods = sim.customMods.filter((x) => x.id !== m.id);
    sim.customMods.push(m);
    sim.activeBehaviors.add(m.id);
    sim.spawnTraffic();
    err.textContent = '';
    sim.toast(`Injected: ${m.name}!`, 'ok');
    renderSheet();
  } catch (e) {
    err.textContent = `JSON error: ${e.message}`;
  }
};

function syncHud() {
  document.getElementById('h-card').textContent = sim.player.card;
  document.getElementById('h-street').textContent = sim.player.street || sim.city.name;
  document.getElementById('h-cross').textContent = sim.player.cross ? `Next: ${sim.player.cross} · ${sim.player.dist}m` : sim.city.name;

  const owEl = document.getElementById('h-oneway');
  if (sim.player.wrong) {
    owEl.textContent = 'WRONG WAY';
    owEl.classList.add('wrong');
    owEl.classList.remove('hidden');
  } else if (sim.player.oneWay) {
    owEl.textContent = '1-WAY →';
    owEl.classList.remove('wrong');
    owEl.classList.remove('hidden');
  } else {
    owEl.classList.add('hidden');
  }

  document.getElementById('h-status').textContent = sim.session.status;
  document.getElementById('h-hint').textContent = sim.session.hint;
  document.getElementById('h-cash').textContent = `$${sim.session.cash}`;
  document.getElementById('h-fares').textContent = String(sim.session.fares);

  const tpEl = document.getElementById('turn-pill');
  if (sim.player.pendingTurn || sim.player.activeTurn) {
    const tDir = sim.player.pendingTurn || (sim.player.activeTurn && sim.player.activeTurn.dir) || 'right';
    const dStr = tDir === 'left' ? '↰ AUTO-TURN LEFT' : '↱ AUTO-TURN RIGHT';
    tpEl.textContent = sim.player.cross ? `${dStr} AT ${sim.player.cross.toUpperCase()}` : dStr;
    tpEl.classList.remove('hidden');
  } else {
    tpEl.classList.add('hidden');
  }

  document.getElementById('h-mastery').textContent = `${sim.knowledge.seen.size}/${sim.graph ? sim.graph.streetNames.size : 0}`;
  document.getElementById('h-gear').classList.toggle('hidden', !sim.player.reversing);

  const spdEl = document.getElementById('h-spd');
  spdEl.textContent = Math.round(sim.player.speed * (sim.city.metric ? 3.6 : 2.237));
  spdEl.style.color = sim.player.reversing ? '#f87171' : '#facc15';
  document.getElementById('h-unit').textContent = sim.city.metric ? 'km/h' : 'mph';
  document.getElementById('h-veh').textContent = `${sim.veh.name} · ${sim.city.name}`;
  document.getElementById('toasts').innerHTML = sim.toasts.map((t) => `<div class="toast ${t.cls}">${t.txt}</div>`).join('');
}

// === BOOT ===
const savedPref = (() => { try { return localStorage.getItem(RENDERER_MODE_STORAGE); } catch (_) { return null; } })();
mountRenderer(getSavedGoogleKey() && savedPref !== 'stylized' ? 'photoreal' : 'stylized');
selectCity(CITIES[0]);
syncBtns();

let last = performance.now();
let acc = 0;
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  acc += dt;
  while (acc >= 1 / 60) {
    sim.step(1 / 60);
    acc -= 1 / 60;
  }
  try {
    if (scene3D) scene3D.syncFrame(dt);
  } catch (e) {
    console.error('[Scene3D]', e);
  }
  minimap.render(sim);
  renderOverlayHud();
  syncHud();
}
requestAnimationFrame(loop);
