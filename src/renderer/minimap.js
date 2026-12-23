import { angleDiff } from '../core/geo.js';

/**
 * High-DPI Real-Street GPS Navigation Minimap
 * - Compact mode: Zoomed Heading-Up Follow GPS (UP === straight ahead through windshield!)
 * - Expanded mode: Full-width North-Up city overview floating cleanly above bottom controls
 * - Renders real OSM road ribbons, one-way arrows, glowing animated A* best route, and upright street names
 */
export class GpsMinimap {
  constructor(canvas, wrapEl, zoomTagEl) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.wrapEl = wrapEl;
    this.zoomTagEl = zoomTagEl;
    this.expanded = false;
    this.smoothH = 0;
  }

  snapHeading(h) {
    this.smoothH = h;
  }

  toggleExpand() {
    this.expanded = !this.expanded;
    if (this.wrapEl) this.wrapEl.classList.toggle('expanded', this.expanded);
    if (this.zoomTagEl) this.zoomTagEl.textContent = this.expanded ? '✕ GPS' : '⤢ MAP';
  }

  render(sim) {
    if (!sim.graph) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = this.canvas.clientWidth || 118;
    const ch = this.canvas.clientHeight || 118;
    const pw = Math.floor(cw * dpr);
    const ph = Math.floor(ch * dpr);
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
    const rCtx = this.ctx;
    rCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    this.smoothH += angleDiff(sim.player.heading, this.smoothH) * 0.22;

    const w = cw;
    const h = ch;
    rCtx.fillStyle = '#141e30';
    rCtx.fillRect(0, 0, w, h);

    // Local coordinates: +X = East, +Y = North -> Canvas screen space has +Y = Down (-North)
    let sc, mapRot, anchorX, anchorY, focusX, focusY;
    const b = sim.graph.bounds;
    if (this.expanded) {
      const sx = Math.max(100, b.maxX - b.minX);
      const sy = Math.max(100, b.maxY - b.minY);
      sc = Math.min((w - 28) / sx, (h - 28) / sy);
      mapRot = 0;
      anchorX = w * 0.5;
      anchorY = h * 0.5;
      focusX = (b.minX + b.maxX) * 0.5;
      focusY = (b.minY + b.maxY) * 0.5;
    } else {
      sc = Math.max(0.28, Math.min(0.42, w / 340));
      // Clockwise-from-North heading: to point heading UP on canvas, rotate by -heading!
      mapRot = -this.smoothH;
      anchorX = w * 0.5;
      anchorY = h * 0.68;
      focusX = sim.player.x;
      focusY = sim.player.y;
    }

    const cosR = Math.cos(mapRot);
    const sinR = Math.sin(mapRot);
    const toMap = (wx, wy) => {
      const dx = (wx - focusX) * sc;
      const dy = -(wy - focusY) * sc; // North (+Y) maps to canvas UP (-Y)
      return {
        x: anchorX + dx * cosR - dy * sinR,
        y: anchorY + dx * sinR + dy * cosR
      };
    };

    rCtx.save();
    rCtx.translate(anchorX, anchorY);
    rCtx.rotate(mapRot);
    rCtx.scale(sc, -sc); // Flip Y once so world (+X East, +Y North) draws directly!
    rCtx.translate(-focusX, -focusY);

    rCtx.lineCap = 'round';
    rCtx.lineJoin = 'round';

    // 1. Road dark casing
    rCtx.strokeStyle = '#090f1c';
    for (const e of sim.graph.uniqueRoads) {
      if (!this.expanded && Math.hypot((e.ax + e.bx) * 0.5 - focusX, (e.ay + e.by) * 0.5 - focusY) > 480) continue;
      rCtx.lineWidth = Math.max(4.4 / sc, e.width + 2.5);
      rCtx.beginPath();
      rCtx.moveTo(e.ax, e.ay);
      rCtx.lineTo(e.bx, e.by);
      rCtx.stroke();
    }

    // 2. Road asphalt fill + explored highlights + one-way arrows
    for (const e of sim.graph.uniqueRoads) {
      if (!this.expanded && Math.hypot((e.ax + e.bx) * 0.5 - focusX, (e.ay + e.by) * 0.5 - focusY) > 480) continue;
      const mas = sim.knowledge.mastered.has(e.streetName);
      const sn = sim.knowledge.seen.has(e.streetName);
      rCtx.strokeStyle = mas ? '#1e4b3a' : sn ? '#2d4766' : '#2a364a';
      rCtx.lineWidth = Math.max(3.0 / sc, e.width);
      rCtx.beginPath();
      rCtx.moveTo(e.ax, e.ay);
      rCtx.lineTo(e.bx, e.by);
      rCtx.stroke();

      if (e.oneWayDrive && e.length > 18) {
        const mx = (e.ax + e.bx) * 0.5;
        const my = (e.ay + e.by) * 0.5;
        const aLen = Math.max(4.5, 3.2 / sc);
        rCtx.strokeStyle = 'rgba(125, 211, 252, 0.72)';
        rCtx.lineWidth = Math.max(1.2 / sc, 1.3);
        rCtx.beginPath();
        rCtx.moveTo(mx - e.dx * aLen + e.dy * aLen * 0.55, my - e.dy * aLen - e.dx * aLen * 0.55);
        rCtx.lineTo(mx + e.dx * aLen * 0.55, my + e.dy * aLen * 0.55);
        rCtx.lineTo(mx - e.dx * aLen - e.dy * aLen * 0.55, my - e.dy * aLen + e.dx * aLen * 0.55);
        rCtx.stroke();
      }
    }

    // 3. Glowing Highlighted Best Route (Live Legal A* Path!)
    const route = sim.getNavRoute();
    if (route.length >= 2) {
      const isPick = sim.session.target.type === 'pickup';
      const isDrop = sim.session.target.type === 'dropoff';
      const rGlow = isPick ? 'rgba(34, 197, 94, 0.36)' : isDrop ? 'rgba(245, 158, 11, 0.38)' : 'rgba(56, 189, 248, 0.38)';
      const rCore = isPick ? '#4ade80' : isDrop ? '#fbbf24' : '#38bdf8';

      rCtx.beginPath();
      for (let i = 0; i < route.length; i++) {
        if (i === 0) rCtx.moveTo(route[i].x, route[i].y);
        else rCtx.lineTo(route[i].x, route[i].y);
      }
      rCtx.strokeStyle = rGlow;
      rCtx.lineWidth = Math.max(11 / sc, 13);
      rCtx.stroke();
      rCtx.strokeStyle = rCore;
      rCtx.lineWidth = Math.max(4.6 / sc, 6.2);
      rCtx.stroke();

      rCtx.save();
      rCtx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
      rCtx.lineWidth = Math.max(1.8 / sc, 2.2);
      rCtx.setLineDash([4.5 / sc, 7 / sc]);
      rCtx.lineDashOffset = -(sim.simTime * 24) / sc;
      rCtx.stroke();
      rCtx.restore();
    }
    rCtx.restore();

    // 4. Crisp Upright Street Labels (deduplicated & spaced)
    rCtx.save();
    rCtx.font = this.expanded ? '700 8.5px -apple-system, BlinkMacSystemFont, sans-serif' : '700 8px -apple-system, BlinkMacSystemFont, sans-serif';
    rCtx.textAlign = 'center';
    rCtx.textBaseline = 'middle';
    const seenSt = new Set();
    const placed = [];
    for (const re of sim.graph.uniqueRoads) {
      if (re.streetName === 'Local Road' || seenSt.has(re.streetName)) continue;
      const mp = toMap((re.ax + re.bx) * 0.5, (re.ay + re.by) * 0.5);
      if (mp.x < 18 || mp.x > w - 18 || mp.y < 18 || mp.y > h - 18) continue;
      if (placed.some((p) => Math.hypot(mp.x - p.x, mp.y - p.y) < (this.expanded ? 40 : 30))) continue;
      seenSt.add(re.streetName);
      placed.push(mp);
      rCtx.lineWidth = 2.6;
      rCtx.strokeStyle = 'rgba(10, 15, 28, 0.9)';
      rCtx.strokeText(re.streetName, mp.x, mp.y);
      rCtx.fillStyle = 'rgba(226, 232, 240, 0.92)';
      rCtx.fillText(re.streetName, mp.x, mp.y);
      if (placed.length >= (this.expanded ? 12 : 5)) break;
    }
    rCtx.restore();

    // 5. Pulsing Destination Pin (clamped to rim if offscreen in zoomed mode)
    if (sim.session.target && sim.session.showArrow) {
      const tp = toMap(sim.session.target.x, sim.session.target.y);
      const pinCol = sim.session.target.type === 'pickup' ? '#22c55e' : sim.session.target.type === 'dropoff' ? '#f59e0b' : '#38bdf8';
      const pad = 10;
      const pxPin = Math.max(pad, Math.min(w - pad, tp.x));
      const pyPin = Math.max(pad, Math.min(h - pad, tp.y));
      const pulseR = 6 + Math.sin(sim.simTime * 6) * 2.2;

      rCtx.save();
      rCtx.strokeStyle = pinCol;
      rCtx.lineWidth = 2;
      rCtx.beginPath();
      rCtx.arc(pxPin, pyPin, pulseR, 0, Math.PI * 2);
      rCtx.stroke();
      rCtx.fillStyle = pinCol;
      rCtx.beginPath();
      rCtx.arc(pxPin, pyPin, 5, 0, Math.PI * 2);
      rCtx.fill();
      rCtx.strokeStyle = '#fff';
      rCtx.lineWidth = 1.6;
      rCtx.stroke();
      if (this.expanded && sim.session.target.label) {
        rCtx.font = '800 9px -apple-system, BlinkMacSystemFont, sans-serif';
        rCtx.textAlign = 'center';
        rCtx.strokeStyle = 'rgba(10,15,28,0.92)';
        rCtx.lineWidth = 3;
        rCtx.strokeText(sim.session.target.label, pxPin, pyPin - 11);
        rCtx.fillStyle = '#fde047';
        rCtx.fillText(sim.session.target.label, pxPin, pyPin - 11);
      }
      rCtx.restore();
    }

    // 6. Player GPS Arrow
    const pp = toMap(sim.player.x, sim.player.y);
    rCtx.save();
    rCtx.translate(pp.x, pp.y);
    rCtx.rotate(this.expanded ? sim.player.heading : 0);
    rCtx.fillStyle = 'rgba(56, 189, 248, 0.28)';
    rCtx.beginPath();
    rCtx.arc(0, 0, 10, 0, Math.PI * 2);
    rCtx.fill();
    rCtx.fillStyle = '#facc15';
    rCtx.strokeStyle = '#0f172a';
    rCtx.lineWidth = 1.8;
    rCtx.beginPath();
    rCtx.moveTo(0, -8);
    rCtx.lineTo(6, 6);
    rCtx.lineTo(0, 3);
    rCtx.lineTo(-6, 6);
    rCtx.closePath();
    rCtx.fill();
    rCtx.stroke();
    rCtx.restore();

    // 7. Compact North Dial
    rCtx.save();
    rCtx.fillStyle = 'rgba(10,15,28,0.84)';
    rCtx.beginPath();
    rCtx.arc(14, 14, 9, 0, Math.PI * 2);
    rCtx.fill();
    rCtx.strokeStyle = 'rgba(255,255,255,0.22)';
    rCtx.lineWidth = 1;
    rCtx.stroke();
    rCtx.font = '900 8px -apple-system, BlinkMacSystemFont, sans-serif';
    rCtx.textAlign = 'center';
    rCtx.textBaseline = 'middle';
    rCtx.fillStyle = '#f87171';
    rCtx.fillText('N', 14, 14.5);
    if (!this.expanded) {
      const nAng = mapRot - Math.PI / 2;
      rCtx.fillStyle = '#ef4444';
      rCtx.beginPath();
      rCtx.arc(14 + Math.cos(nAng) * 9, 14 + Math.sin(nAng) * 9, 2.2, 0, Math.PI * 2);
      rCtx.fill();
    }
    rCtx.restore();
  }
}
