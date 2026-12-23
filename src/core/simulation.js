import { angleDiff, headingToCardinal } from './geo.js';
import { CITIES, VEHICLES, MODES, THEMES, BEHAVIORS } from '../mods/catalog.js';

/**
 * Core Fixed-Timestep Driving & Gameplay Simulation
 * Handles mobile-native 2-lane guard rails, real OSM curve-following,
 * one-swipe queued auto-turns, one-way protection, traffic, and endless fares.
 */
export class DrivingSimulation {
  constructor(bus) {
    this.bus = bus;
    this.city = CITIES[0];
    this.veh = VEHICLES[0];
    this.mode = MODES[0];
    this.theme = THEMES[0];
    this.graph = null;

    this.activeBehaviors = new Set();
    this.customMods = [];
    this.camMode = 'chase';
    this.robotOn = false;
    this.autoCruise = true;
    this.laneAssist = true;
    this.terrainOn = false;

    this.simTime = 0;
    this.tickCount = 0;
    this.toasts = [];
    this.traffic = [];
    this.robotPath = null;
    this.robotKey = '';
    this.navCache = { key: '', pts: [] };

    this.knowledge = { seen: new Set(), mastered: new Set() };
    this.session = { cash: 0, fares: 0, combo: 0, status: '', hint: '', showArrow: true, target: null, fare: null, peek: 0 };

    this.player = {
      x: 0,
      y: 0,
      lng: this.city.spawnLon,
      lat: this.city.spawnLat,
      vx: 0,
      vy: 0,
      speed: 0,
      forwardVel: 0,
      heading: (this.city.spawnHeadingDeg * Math.PI) / 180,
      steerVisual: 0,
      lean: 0,
      drifting: false,
      braking: false,
      reversing: false,
      driftT: 0,
      boostT: 0,
      spawnGrace: 0.85,
      stopHoldT: 0,
      laneSlot: 1,
      pendingTurn: null,
      activeTurn: null,
      street: '',
      cross: '',
      card: 'E',
      dist: 0,
      wrong: false,
      oneWay: false
    };

    // Live input state written by app.js touch/keyboard layer
    this.gesture = { active: false, id: null, sx: 0, sy: 0, cx: 0, cy: 0, dy: 0, steer: 0, vZone: 'cruise', brakeAmt: 0, reverseAmt: 0, horizTriggered: false };
    this.pillTouch = { brake: false, drift: false, boost: false };
    this.keys = new Set();
    this.sheetOpen = false;
  }

  toast(txt, cls = '') {
    this.toasts.push({ txt, cls, ttl: 2.5 });
    if (this.toasts.length > 3) this.toasts.shift();
  }

  getModsSummary() {
    const s = { speedMult: 1, accelMult: 1, driftMult: 1, cashMult: 1, driftCash: 1, trafficMult: 1, bonusCash: 0, color: null };
    for (const b of [...BEHAVIORS, ...this.customMods]) {
      if (!this.activeBehaviors.has(b.id) || !b.overrides) continue;
      const o = b.overrides;
      if (o.speedMult) s.speedMult *= o.speedMult;
      if (o.accelMult) s.accelMult *= o.accelMult;
      if (o.driftMult) s.driftMult *= o.driftMult;
      if (o.cashMult) s.cashMult *= o.cashMult;
      if (o.driftCash) s.driftCash *= o.driftCash;
      if (o.trafficMult) s.trafficMult *= o.trafficMult;
      if (o.bonusCash) s.bonusCash += o.bonusCash;
      if (o.color) s.color = o.color;
    }
    return s;
  }

  /** Attaches initial seed graph for a city and snaps player cleanly onto the nearest real road */
  initCity(city, graph) {
    this.city = city;
    this.graph = graph;
    this.knowledge = { seen: new Set(), mastered: new Set() };
    this.navCache.key = '';
    this.robotPath = null;

    const spLocal = graph.geo.toLocal(city.spawnLat ?? city.lat, city.spawnLon ?? city.lon);
    const nearest = graph.findNearestNode(spLocal.x, spLocal.y, 'drive') || graph.findNearestNode(spLocal.x, spLocal.y);
    let initH = ((city.spawnHeadingDeg ?? 0) * Math.PI) / 180;
    let sx = nearest ? nearest.x : 0;
    let sy = nearest ? nearest.y : 0;

    // Align cleanly with a real outgoing edge from the spawn node
    if (nearest && nearest.edgesOut.length) {
      const wantX = Math.sin(initH);
      const wantY = Math.cos(initH);
      let bestE = nearest.edgesOut[0];
      let bestDot = -2;
      for (const e of nearest.edgesOut) {
        if (!e.allowedModes.includes('drive')) continue;
        const d = e.dx * wantX + e.dy * wantY;
        if (d > bestDot) { bestDot = d; bestE = e; }
      }
      initH = Math.atan2(bestE.dx, bestE.dy);
      const rx = bestE.dy;
      const ry = -bestE.dx;
      const laneOff = bestE.oneWay ? bestE.width * 0.18 : bestE.width * 0.28;
      sx = bestE.ax + bestE.dx * Math.min(12, bestE.length * 0.35) + rx * laneOff;
      sy = bestE.ay + bestE.dy * Math.min(12, bestE.length * 0.35) + ry * laneOff;
    }

    const [lng, lat] = graph.geo.toLngLat(sx, sy);
    Object.assign(this.player, {
      x: sx, y: sy, lng, lat,
      vx: 0, vy: 0, speed: 0, forwardVel: 0,
      heading: initH, steerVisual: 0, lean: 0,
      drifting: false, braking: false, reversing: false,
      driftT: 0, boostT: 0, spawnGrace: 0.85, stopHoldT: 0,
      laneSlot: 1, pendingTurn: null, activeTurn: null
    });

    this.spawnTraffic();
    this.startMode(this.mode, true);
    this.bus.emit('city:ready', { city, graph });
  }

  /** Seamlessly upgrades seed graph to full live OpenStreetMap graph mid-drive! */
  upgradeGraphLive(newGraph) {
    if (!newGraph || newGraph.id !== this.city.id) return;
    this.graph = newGraph;
    this.navCache.key = '';
    this.robotPath = null;
    // Project player's current real lng/lat into newGraph's frame
    const pLoc = newGraph.geo.toLocal(this.player.lat, this.player.lng);
    this.player.x = pLoc.x;
    this.player.y = pLoc.y;
    this.spawnTraffic();
    // Refresh fare target coordinates if needed
    if (!this.session.fare && !this.mode.free) this.spawnFare(null, true);
    this.bus.emit('graph:upgraded', { graph: newGraph });
  }

  spawnTraffic() {
    this.traffic = [];
    if (!this.graph) return;
    const driveE = this.graph.edges.filter((e) => e.allowedModes.includes('drive') && e.length > 20);
    if (!driveE.length) return;
    const count = Math.min(28, Math.round(14 * this.getModsSummary().trafficMult));
    const cols = ['#e2e8f0', '#38bdf8', '#f97316', '#ef4444', '#84cc16', '#94a3b8', '#f43f5e'];
    for (let i = 0; i < count; i++) {
      let e = driveE[(i * 13 + 5) % driveE.length];
      const d = (((i * 0.37) % 0.8) + 0.1) * e.length;
      const npcLane = e.oneWay ? (i % 2 === 0 ? -2.1 : 2.1) : (i % 2 === 0 ? 1.8 : 4.1);
      let cx = e.ax + e.dx * d + e.dy * npcLane;
      let cy = e.ay + e.dy * d - e.dx * npcLane;
      if (Math.hypot(cx - this.player.x, cy - this.player.y) < 32) {
        e = driveE[(i * 13 + 19) % driveE.length];
        cx = e.ax + e.dx * d + e.dy * npcLane;
        cy = e.ay + e.dy * d - e.dx * npcLane;
      }
      const [lng, lat] = this.graph.geo.toLngLat(cx, cy);
      this.traffic.push({
        edge: e, d, x: cx, y: cy, lng, lat,
        h: Math.atan2(e.dx, e.dy),
        spd: 7 + (i % 4) * 2,
        maxSpd: 7 + (i % 4) * 2,
        col: cols[i % cols.length]
      });
    }
  }

  spawnFare(excludeId, isFirst = false) {
    if (!this.graph || this.graph.landmarks.length < 2) {
      // Fallback: pick random road nodes if custom city has <2 POIs
      const nodes = [...this.graph.nodes.values()];
      if (nodes.length < 4) return;
      const a = nodes[Math.floor(Math.random() * nodes.length)];
      const b = nodes[Math.floor(Math.random() * nodes.length)];
      const p = { id: a.id, name: a.streets[0] || 'Downtown Stop', clue: a.streets.join(' & '), curbX: a.x, curbY: a.y, curbLngLat: [a.lon, a.lat], street: a.streets[0] || '', crossStreet: a.streets[1] || '' };
      const d = { id: b.id, name: b.streets[0] || 'Destination', clue: b.streets.join(' & '), curbX: b.x, curbY: b.y, curbLngLat: [b.lon, b.lat], street: b.streets[0] || '', crossStreet: b.streets[1] || '' };
      this._assignFare(p, d);
      return;
    }

    const pool = this.graph.landmarks.filter((l) => l.id !== excludeId);
    let p = null;
    if (isFirst) {
      const fx = Math.sin(this.player.heading);
      const fy = Math.cos(this.player.heading);
      let bestScore = Infinity;
      for (const lm of pool) {
        const dx = lm.curbX - this.player.x;
        const dy = lm.curbY - this.player.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 40) continue;
        const aheadDot = (dx * fx + dy * fy) / (dist || 1);
        const score = Math.abs(dist - 240) - aheadDot * 120;
        if (score < bestScore) { bestScore = score; p = lm; }
      }
    }
    if (!p) p = pool[Math.floor(Math.random() * pool.length)];
    const far = this.graph.landmarks.filter((l) => l.id !== p.id && Math.hypot(l.curbX - p.curbX, l.curbY - p.curbY) > 160);
    const dPool = far.length ? far : this.graph.landmarks.filter((l) => l.id !== p.id);
    const d = dPool[Math.floor(Math.random() * dPool.length)];
    this._assignFare(p, d);
  }

  _assignFare(p, d) {
    const dist = Math.hypot(d.curbX - p.curbX, d.curbY - p.curbY);
    this.session.fare = { pickup: p, dropoff: d, state: 'seeking', base: Math.round(14 + dist * 0.08), elapsed: 0, usedGps: false };
    this.session.target = { x: p.curbX, y: p.curbY, lngLat: p.curbLngLat, type: 'pickup', label: p.name };
    this.session.showArrow = !this.mode.knowledge;
    this.session.status = this.mode.knowledge ? `PICKUP: ${p.street}${p.crossStreet ? ' & ' + p.crossStreet : ''}` : `PICKUP: ${p.name}`;
    this.session.hint = this.mode.knowledge ? `${p.clue} · Tap for GPS peek` : p.clue;
    this.navCache.key = '';
    this.robotPath = null;
  }

  startMode(m, isFirst = false) {
    this.mode = m;
    this.robotPath = null;
    this.navCache.key = '';
    this.session.cash = 0;
    this.session.fares = 0;
    this.session.combo = 0;
    this.session.peek = 0;

    if (m.free) {
      this.session.fare = null;
      const lm = this.graph && this.graph.landmarks[0];
      this.session.target = lm ? { x: lm.curbX, y: lm.curbY, lngLat: lm.curbLngLat, type: 'waypoint', label: lm.name, idx: 0 } : null;
      this.session.showArrow = true;
      this.session.status = `FREE ROAM · ${this.city.name}`;
      this.session.hint = lm ? `Waypoint: ${lm.name} (tap here for next)` : 'Explore the real streets freely!';
    } else {
      this.spawnFare(null, isFirst);
    }
    this.bus.emit('ui:refresh');
  }

  peekGps() {
    if (this.mode.free && this.graph && this.graph.landmarks.length) {
      const ni = ((this.session.target ? this.session.target.idx : 0) + 1) % this.graph.landmarks.length;
      const lm = this.graph.landmarks[ni];
      this.session.target = { x: lm.curbX, y: lm.curbY, lngLat: lm.curbLngLat, type: 'waypoint', label: lm.name, idx: ni };
      this.session.status = `WAYPOINT: ${lm.name}`;
      this.session.hint = lm.clue;
      this.navCache.key = '';
      this.robotPath = null;
      return;
    }
    this.session.peek = 3.5;
    if (this.session.fare) this.session.fare.usedGps = true;
    this.toast('GPS Route & Arrow ON for 3.5s');
  }

  /** One-swipe lane change OR queued auto-turn with real OSM one-way protection */
  triggerLaneOrTurn(dir) {
    if (!this.graph || !this.laneAssist || this.robotOn || this.pillTouch.drift || this.player.activeTurn) return;
    if (this.player.pendingTurn && this.player.pendingTurn !== dir) {
      this.player.pendingTurn = null;
      this.toast('Turn signal cancelled');
      return;
    }
    const guide = this.graph.getLaneGuide(this.player.x, this.player.y, this.player.heading, this.veh.mode, this.player.laneSlot);
    const nearCorner = guide && guide.alongDist <= 42 && guide.alongDist > 0;
    const atEdgeLane = (dir === 'right' && this.player.laneSlot === 1) || (dir === 'left' && this.player.laneSlot === 0);

    if (nearCorner || atEdgeLane) {
      const cand = guide ? this.graph.findUpcomingTurnCandidate(guide.aheadNode, guide.roadHeading, guide.edge.streetName, dir, this.veh.mode) : null;
      if (!cand) {
        if (!atEdgeLane) {
          this.player.laneSlot = dir === 'right' ? 1 : 0;
          this.toast(this.player.laneSlot === 1 ? 'Right Lane' : 'Left Lane');
        } else {
          this.toast(`No road ${dir} ahead`);
        }
        return;
      }
      if (!cand.legal && (this.veh.mode === 'drive' || this.veh.mode === 'transit')) {
        if (!atEdgeLane) {
          this.player.laneSlot = dir === 'right' ? 1 : 0;
          this.toast(this.player.laneSlot === 1 ? 'Right Lane' : 'Left Lane');
        } else {
          this.toast(`One-Way (${cand.edge.streetName}) — Do Not Enter`);
          this.bus.emit('audio:chime', [240, 180]);
        }
        return;
      }
      this.player.pendingTurn = dir;
      this.player.laneSlot = dir === 'left' ? 0 : 1;
      this.bus.emit('audio:chime', [660]);
    } else {
      this.player.laneSlot = dir === 'right' ? 1 : 0;
      this.toast(this.player.laneSlot === 1 ? 'Right Lane' : 'Left Lane');
    }
  }

  /** Returns live legal A* best-route points (in local meters & lngLat) for 3D map & GPS minimap */
  getNavRoute() {
    if (!this.graph || !this.session.target || !this.session.showArrow) return [];
    const sn = this.graph.findNearestNode(this.player.x, this.player.y, this.veh.mode) || this.graph.findNearestNode(this.player.x, this.player.y);
    const gn = this.graph.findNearestNode(this.session.target.x, this.session.target.y, this.veh.mode) || this.graph.findNearestNode(this.session.target.x, this.session.target.y);
    if (!sn || !gn) return [];
    const key = `${this.graph.id}|${this.graph.source}|${this.veh.mode}|${sn.id}|${gn.id}|${Math.round(this.session.target.x)}_${Math.round(this.session.target.y)}`;
    if (this.navCache.key !== key) {
      let path = this.graph.findPath(sn.id, gn.id, this.veh.mode);
      if (!path) path = this.graph.findPath(sn.id, gn.id, 'bike');
      this.navCache.key = key;
      this.navCache.pts = path ? path.map((n) => ({ x: n.x, y: n.y, lngLat: [n.lon, n.lat] })) : [{ x: sn.x, y: sn.y, lngLat: [sn.lon, sn.lat] }, { x: gn.x, y: gn.y, lngLat: [gn.lon, gn.lat] }];
      this.navCache.pts.push({ x: this.session.target.x, y: this.session.target.y, lngLat: this.session.target.lngLat });
    }
    const pts = this.navCache.pts.slice();
    if (pts.length >= 2) {
      const d01 = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      const along = ((this.player.x - pts[0].x) * (pts[1].x - pts[0].x) + (this.player.y - pts[0].y) * (pts[1].y - pts[0].y)) / d01;
      if (along > 4 && along < d01 + 12) pts.shift();
    }
    pts.unshift({ x: this.player.x, y: this.player.y, lngLat: [this.player.lng, this.player.lat] });
    return pts;
  }

  _getRobotInput() {
    if (!this.session.target || !this.graph) return { throttle: 0, stopOnly: 0.5, reverse: 0, steer: 0, handbrake: false };
    const route = this.getNavRoute();
    const wp = route.length >= 2 ? route[1] : this.session.target;
    const dx = wp.x - this.player.x;
    const dy = wp.y - this.player.y;
    const dist = Math.hypot(dx, dy);
    const err = angleDiff(Math.atan2(dx, dy), this.player.heading);
    const steer = Math.max(-1, Math.min(1, err * 2.1));
    const nearGoal = route.length <= 2 && dist < 18;
    return {
      throttle: nearGoal ? (this.player.speed > 7 ? 0 : 0.45) : Math.abs(err) > 1.0 ? 0.35 : 0.78,
      stopOnly: nearGoal && this.player.speed > 9 ? 0.85 : Math.abs(err) > 1.6 && this.player.speed > 9 ? 0.6 : 0,
      reverse: 0,
      steer,
      handbrake: false
    };
  }

  step(dt) {
    if (!this.graph) return;
    this.simTime += dt;
    this.tickCount++;
    for (let i = this.toasts.length - 1; i >= 0; i--) {
      this.toasts[i].ttl -= dt;
      if (this.toasts[i].ttl <= 0) this.toasts.splice(i, 1);
    }
    if (this.session.peek > 0) this.session.peek = Math.max(0, this.session.peek - dt);
    if (this.player.boostT > 0) this.player.boostT = Math.max(0, this.player.boostT - dt);
    if (this.player.spawnGrace > 0) this.player.spawnGrace = Math.max(0, this.player.spawnGrace - dt);

    const kbT = this.keys.has('w') || this.keys.has('arrowup') ? 1 : 0;
    const kbB = this.keys.has('s') || this.keys.has('arrowdown') ? 1 : 0;
    const kbS = (this.keys.has('d') || this.keys.has('arrowright') ? 1 : 0) - (this.keys.has('a') || this.keys.has('arrowleft') ? 1 : 0);

    let inp;
    if (this.robotOn) {
      inp = this._getRobotInput();
      this.player.stopHoldT = 0;
    } else {
      const pullStop = this.gesture.vZone === 'stop' ? this.gesture.brakeAmt : 0;
      const pullRev = this.gesture.vZone === 'reverse' ? this.gesture.reverseAmt : 0;
      const pillOrKbBrake = kbB > 0 || this.pillTouch.brake;
      let pillStop = 0;
      let pillRev = 0;
      if (pillOrKbBrake) {
        if (this.player.forwardVel > 0.6) {
          pillStop = 1;
          this.player.stopHoldT = 0.32;
        } else if (this.player.stopHoldT > 0) {
          pillStop = 1;
          this.player.stopHoldT = Math.max(0, this.player.stopHoldT - dt);
        } else {
          pillRev = 1;
        }
      } else {
        this.player.stopHoldT = 0;
      }
      const boosting = this.pillTouch.boost || this.player.boostT > 0 || this.gesture.vZone === 'boost';
      const wantSlowOrRev = pullStop > 0 || pullRev > 0 || pillOrKbBrake;
      const cruiseScale = 0.62 * (1 - 0.58 * (this.player.spawnGrace / 0.85));
      const throttle = wantSlowOrRev ? 0 : boosting ? 1.24 : kbT || (this.autoCruise && !this.sheetOpen ? cruiseScale : 0);
      const freeSteer = !this.laneAssist || this.pillTouch.drift || this.keys.has(' ') || this.player.reversing;
      inp = {
        throttle,
        stopOnly: Math.max(pullStop, pillStop),
        reverse: Math.max(pullRev, pillRev),
        steer: freeSteer ? (kbS !== 0 ? kbS : this.gesture.steer) : 0,
        handbrake: this.keys.has(' ') || this.pillTouch.drift
      };
    }

    const m = this.getModsSummary();
    const bMult = this.pillTouch.boost || this.player.boostT > 0 || this.gesture.vZone === 'boost' ? 1.24 : 1.0;
    const maxSpd = this.veh.maxSpeed * m.speedMult * bMult;
    const acc = this.veh.accel * m.accelMult * bMult;

    const fx = Math.sin(this.player.heading);
    const fy = Math.cos(this.player.heading);
    const rx = fy;
    const ry = -fx;
    let fv = this.player.vx * fx + this.player.vy * fy;
    let lv = this.player.vx * rx + this.player.vy * ry;

    if (inp.throttle > 0) fv += acc * inp.throttle * dt;
    if (inp.stopOnly > 0) {
      const decel = this.veh.brake * (0.8 + inp.stopOnly * 0.65) * dt;
      fv = Math.abs(fv) <= decel + 0.35 ? 0 : fv - Math.sign(fv) * decel;
    } else if (inp.reverse > 0) {
      if (fv > 0.6) fv = Math.max(0, fv - this.veh.brake * 1.15 * inp.reverse * dt);
      else fv -= acc * 0.58 * inp.reverse * dt;
    }

    if (this.player.activeTurn && fv > 11.5) fv -= (fv - 11.5) * Math.min(1, 4.0 * dt);

    fv -= fv * (inp.handbrake ? this.veh.drag * 1.75 : this.veh.drag) * dt;
    fv = Math.max(-this.veh.rev * 0.72, Math.min(maxSpd, fv));
    if (inp.stopOnly > 0 && Math.abs(fv) < 0.25) fv = 0;

    const sr = Math.min(1, Math.abs(fv) / 6.5);
    const dir = fv >= -0.15 ? 1 : -1;
    const drifting = inp.handbrake && Math.abs(fv) > 8.5 && Math.abs(inp.steer) > 0.12;
    // Clockwise-from-North heading: steer RIGHT (+1) increases heading!
    this.player.heading += inp.steer * this.veh.turn * (drifting ? 1.38 : 1) * sr * dir * dt;
    this.player.steerVisual += (inp.steer - this.player.steerVisual) * Math.min(1, dt * 12);
    this.player.lean += ((this.veh.mode === 'bike' ? inp.steer * sr * 0.35 : inp.steer * sr * 0.06) - this.player.lean) * Math.min(1, dt * 10);

    // === REAL-OSM 2-LANE GUARD RAILS + CURVE FOLLOWING + ONE-SWIPE AUTO-TURN ===
    let laneNudgeX = 0;
    let laneNudgeY = 0;
    if (this.laneAssist && !this.robotOn && !drifting && fv > 0.5) {
      if (this.player.activeTurn) {
        const turn = this.player.activeTurn;
        const hErrT = angleDiff(turn.heading, this.player.heading);
        this.player.heading += Math.sign(hErrT) * Math.min(Math.abs(hErrT), 4.4 * dt);
        const tRx = turn.ty;
        const tRy = -turn.tx;
        const hwT = turn.edge.width * 0.5;
        const desiredLat = turn.edge.oneWayDrive ? (this.player.laneSlot === 1 ? hwT * 0.36 : -hwT * 0.36) : (this.player.laneSlot === 1 ? hwT * 0.65 : hwT * 0.24);
        const curLat = (this.player.x - turn.node.x) * tRx + (this.player.y - turn.node.y) * tRy;
        const latFix = (desiredLat - curLat) * Math.min(1, 3.8 * dt);
        laneNudgeX += tRx * latFix;
        laneNudgeY += tRy * latFix;
        if (Math.abs(hErrT) < 0.05) {
          this.player.heading = turn.heading;
          this.player.activeTurn = null;
          this.player.pendingTurn = null;
        }
      } else {
        const guide = this.graph.getLaneGuide(this.player.x, this.player.y, this.player.heading, this.veh.mode, this.player.laneSlot);
        if (guide) {
          // 1) Trigger queued Auto-Turn at real intersection
          if (this.player.pendingTurn) {
            const triggerAlong = this.player.pendingTurn === 'right' ? 8.0 : 4.5;
            if (guide.alongDist <= triggerAlong && guide.alongDist >= -3.5) {
              const nextEdge = this.graph.findTurnEdge(guide.aheadNode, guide.roadHeading, this.player.pendingTurn, this.veh.mode);
              if (nextEdge && (nextEdge.legal || this.veh.mode === 'bike')) {
                this.player.activeTurn = nextEdge;
              } else if (nextEdge && !nextEdge.legal) {
                this.toast(`One-Way (${nextEdge.edge.streetName}) — Do Not Enter`);
                this.player.pendingTurn = null;
              }
            }
          }
          // 2) Smooth curve-following on real curved OSM roads OR perimeter/dead-end auto-turn
          if (!this.player.activeTurn && !this.player.pendingTurn && guide.aheadNode && guide.alongDist <= 8.0 && guide.alongDist >= -4.5) {
            const cont = this.graph.findContinueEdge(guide.aheadNode, guide.roadHeading, guide.edge.streetName, this.veh.mode);
            if (cont && cont.legal) {
              if (cont.dot < 0.99) {
                this.player.heading += angleDiff(cont.heading, this.player.heading) * Math.min(1, 6.2 * dt);
              }
            } else {
              const perim = this.graph.findBestPerimeterTurn(guide.aheadNode, guide.roadHeading, this.session.showArrow ? this.session.target : null, this.veh.mode);
              if (perim) {
                this.player.activeTurn = perim;
                this.player.laneSlot = perim.dir === 'left' ? 0 : 1;
                this.toast(`Road end — turning ${perim.dir}`);
              }
            }
          }
          if (!this.player.activeTurn) {
            // Pull smoothly onto chosen lane (clockwise-from-North: positive laneErr means too far right -> steer LEFT = negative heading delta)
            const laneAim = Math.max(-0.34, Math.min(0.34, -guide.laneErr * 0.11));
            const desiredH = guide.roadHeading + laneAim;
            const hErr = angleDiff(desiredH, this.player.heading);
            if (Math.abs(hErr) < 0.95) {
              this.player.heading += hErr * Math.min(1, 6.8 * dt);
            }
            const pull = -guide.laneErr * 3.5 * dt;
            laneNudgeX += guide.rx * pull;
            laneNudgeY += guide.ry * pull;
          }
        } else {
          // Gently steer back onto nearest road if off-road
          const nn = this.graph.findNearestNode(this.player.x, this.player.y, 'drive') || this.graph.findNearestNode(this.player.x, this.player.y);
          if (nn) {
            const recH = Math.atan2(nn.x - this.player.x, nn.y - this.player.y);
            this.player.heading += angleDiff(recH, this.player.heading) * Math.min(1, 4.5 * dt);
          }
        }
      }
    }

    const grip = drifting ? this.veh.driftGrip * m.driftMult : this.veh.grip;
    lv -= lv * Math.min(1, grip * dt);
    if (drifting) {
      lv -= inp.steer * 8.0 * dt;
      this.player.driftT += dt;
      if (this.player.driftT > 0.4 && this.tickCount % 16 === 0 && this.session.fare && this.session.fare.state === 'carrying') {
        const dCash = Math.round(6 * m.driftCash * m.cashMult);
        this.session.cash += dCash;
        this.toast(`+$${dCash} Drift Tip!`, 'ok');
      }
    } else {
      this.player.driftT = 0;
    }

    this.player.drifting = drifting;
    this.player.braking = inp.stopOnly > 0 || (inp.reverse > 0 && fv > 0.2);
    this.player.reversing = fv < -0.35;
    this.player.forwardVel = fv;

    const nfx = Math.sin(this.player.heading);
    const nfy = Math.cos(this.player.heading);
    const nrx = nfy;
    const nry = -nfx;
    this.player.vx = nfx * fv + nrx * lv;
    this.player.vy = nfy * fv + nry * lv;
    this.player.speed = Math.hypot(this.player.vx, this.player.vy);

    this.player.x += this.player.vx * dt + laneNudgeX;
    this.player.y += this.player.vy * dt + laneNudgeY;

    // Keep smoothly inside loaded map bounds
    const b = this.graph.bounds;
    this.player.x = Math.max(b.minX + 12, Math.min(b.maxX - 12, this.player.x));
    this.player.y = Math.max(b.minY + 12, Math.min(b.maxY - 12, this.player.y));

    const [pLng, pLat] = this.graph.geo.toLngLat(this.player.x, this.player.y);
    this.player.lng = pLng;
    this.player.lat = pLat;

    // Update NPC Traffic along real OSM edges
    for (let ti = 0; ti < this.traffic.length; ti++) {
      const car = this.traffic[ti];
      const relX = this.player.x - car.x;
      const relY = this.player.y - car.y;
      const distP = Math.hypot(relX, relY);
      const ahead = (relX * car.edge.dx + relY * car.edge.dy) / (distP || 1);
      const latToP = Math.abs(relX * car.edge.dy - relY * car.edge.dx);
      const tgtSpd = distP < 11 && ahead > 0.72 && latToP < 2.4 ? 0 : car.maxSpd;
      car.spd += (tgtSpd - car.spd) * Math.min(1, dt * 4);
      car.d += car.spd * dt;
      if (car.d >= car.edge.length) {
        const nd = this.graph.nodes.get(car.edge.to);
        const opts = nd ? nd.edgesOut.filter((e) => e.allowedModes.includes('drive') && e.to !== car.edge.from) : [];
        if (opts.length) {
          const str = opts.find((e) => e.streetName === car.edge.streetName);
          car.edge = str && (this.tickCount + ti) % 3 !== 0 ? str : opts[(this.tickCount + ti) % opts.length];
        } else if (nd && nd.edgesOut.length) {
          car.edge = nd.edgesOut[0];
        }
        car.d = 0;
      }
      const npcLane = car.edge.oneWay ? (ti % 2 === 0 ? -2.0 : 2.0) : (ti % 2 === 0 ? 1.8 : 4.0);
      car.x = car.edge.ax + car.edge.dx * car.d + car.edge.dy * npcLane;
      car.y = car.edge.ay + car.edge.dy * car.d - car.edge.dx * npcLane;
      car.h = Math.atan2(car.edge.dx, car.edge.dy);
      const [cLng, cLat] = this.graph.geo.toLngLat(car.x, car.y);
      car.lng = cLng;
      car.lat = cLat;
    }

    // Street Context & Mastery
    const sc = this.graph.getStreetContext(this.player.x, this.player.y, this.player.heading, this.veh.mode);
    if (sc.street && this.graph.streetNames.has(sc.street)) this.knowledge.seen.add(sc.street);
    this.player.street = sc.street;
    this.player.cross = sc.cross;
    this.player.card = sc.card;
    this.player.dist = sc.dist;
    this.player.wrong = sc.wrongWay;
    this.player.oneWay = sc.oneWay;

    // Endless uninterrupted fare pickup/dropoff
    if (!this.mode.free) {
      this.session.showArrow = !this.mode.knowledge || this.session.peek > 0;
      if (this.session.fare) {
        this.session.fare.elapsed += dt;
        const tgt = this.session.fare.state === 'seeking' ? this.session.fare.pickup : this.session.fare.dropoff;
        if (Math.hypot(this.player.x - tgt.curbX, this.player.y - tgt.curbY) < 20 && this.player.speed < 48) {
          if (this.session.fare.state === 'seeking') {
            this.session.fare.state = 'carrying';
            this.session.fare.elapsed = 0;
            this.session.fare.usedGps = false;
            const dr = this.session.fare.dropoff;
            this.session.target = { x: dr.curbX, y: dr.curbY, lngLat: dr.curbLngLat, type: 'dropoff', label: dr.name };
            this.session.status = this.mode.knowledge ? `DROP AT: ${dr.street}${dr.crossStreet ? ' & ' + dr.crossStreet : ''}` : `DROP AT: ${dr.name}`;
            this.session.hint = this.mode.knowledge ? `${dr.clue} · No-GPS bonus!` : dr.clue;
            this.navCache.key = '';
            this.toast(`Passenger aboard -> ${dr.name}`, 'ok');
            this.bus.emit('audio:chime', [523, 659, 784]);
          } else {
            this.session.fares++;
            this.session.combo++;
            const spdB = Math.max(0, Math.round(35 - this.session.fare.elapsed * 0.6));
            const knB = this.mode.knowledge && !this.session.fare.usedGps ? 30 : 0;
            const total = Math.round((this.session.fare.base + spdB + this.session.combo * 6 + knB + m.bonusCash) * m.cashMult);
            this.session.cash += total;
            if (!this.session.fare.usedGps || !this.mode.knowledge) {
              if (tgt.street) this.knowledge.mastered.add(tgt.street);
              if (tgt.crossStreet) this.knowledge.mastered.add(tgt.crossStreet);
            }
            this.toast(`+$${total}${knB ? ' Knowledge Bonus!' : ' Fare Delivered!'}`, 'ok');
            this.bus.emit('audio:chime', [587, 740, 880, 1175]);
            this.spawnFare(tgt.id, false);
          }
        }
      }
    } else if (this.session.target && Math.hypot(this.player.x - this.session.target.x, this.player.y - this.session.target.y) < 20) {
      const clm = this.graph.landmarks[this.session.target.idx || 0];
      if (clm && clm.street) this.knowledge.mastered.add(clm.street);
      this.peekGps();
    }
  }
}
