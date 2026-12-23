import { createGeoFrame, angleDiff, headingToCardinal } from './geo.js';

/**
 * Real-World OpenStreetMap Road Graph Engine
 *
 * Works with arbitrary curved multi-node OSM polylines, true one-way tags,
 * arbitrary intersection angles, legal A* routing, and smooth curve-following.
 */
export class RoadGraph {
  constructor({ id, name, originLat, originLon, nodes, ways, landmarks = [], buildings = [], water = [], parks = [], source = 'seed' }) {
    this.id = id;
    this.name = name;
    this.source = source;
    this.geo = createGeoFrame(originLat, originLon);
    this.nodes = new Map();
    this.edges = [];
    this.uniqueRoads = [];
    this.landmarks = [];
    this.buildings = [];
    this.water = [];
    this.parks = [];
    this.streetNames = new Set();
    this.bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };

    this._build(nodes, ways, landmarks, buildings, water, parks);
  }

  _build(rawNodes, rawWays, rawLandmarks, rawBuildings = [], rawWater = [], rawParks = []) {
    // 1. Register nodes in local meter frame (+X = East, +Y = North)
    for (const n of rawNodes) {
      const local = this.geo.toLocal(n.lat, n.lon);
      this.nodes.set(String(n.id), {
        id: String(n.id),
        lat: n.lat,
        lon: n.lon,
        x: local.x,
        y: local.y,
        streets: [],
        edgesOut: []
      });
    }

    // 2. Build directed road edges respecting real OSM oneway & bike tags
    for (const w of rawWays) {
      const name = w.name || 'Local Road';
      const width = w.width || 11.5;
      const oneWay = w.oneWay || 0; // 0 = 2-way, 1 = forward only, -1 = reverse only
      const bikeLane = Boolean(w.bikeLane);
      const isCycleway = Boolean(w.isCycleway);
      const modes = isCycleway ? ['bike'] : ['drive', 'bike', 'transit'];
      const nids = w.nodes || [];

      for (let i = 0; i < nids.length - 1; i++) {
        const aId = String(nids[i]);
        const bId = String(nids[i + 1]);
        if (aId === bId) continue;
        if (oneWay === 0 || oneWay === 1) {
          this._addEdge(aId, bId, name, width, oneWay !== 0, bikeLane, modes);
        }
        if (oneWay === 0 || oneWay === -1) {
          this._addEdge(bId, aId, name, width, oneWay !== 0, bikeLane, modes);
        }
        if (oneWay === 1 && bikeLane) {
          this._addEdge(bId, aId, name, width, false, true, ['bike']);
        }
        if (oneWay === -1 && bikeLane) {
          this._addEdge(aId, bId, name, width, false, true, ['bike']);
        }
      }
    }

    // 3. Deduplicate canonical segments (oriented in legal driving direction for 1-ways!)
    const seen = new Set();
    for (const ed of this.edges) {
      const k = ed.from < ed.to ? `${ed.from}|${ed.to}` : `${ed.to}|${ed.from}`;
      if (seen.has(k)) continue;
      const driveFwd = this.edges.find((x) => x.from === ed.from && x.to === ed.to && x.allowedModes.includes('drive'));
      const driveRev = this.edges.find((x) => x.from === ed.to && x.to === ed.from && x.allowedModes.includes('drive'));
      const canon = driveFwd || driveRev || ed;
      canon.oneWayDrive = Boolean((driveFwd && !driveRev) || (!driveFwd && driveRev));
      seen.add(k);
      this.uniqueRoads.push(canon);
    }

    // 4. Keep ONLY the largest weakly-connected drivable road component (prevents disconnected
    // driveways/parking lots from causing crow-flies routes across grass!)
    const adj = new Map();
    for (const r of this.uniqueRoads) {
      if (!r.allowedModes.includes('drive')) continue;
      if (!adj.has(r.from)) adj.set(r.from, []);
      if (!adj.has(r.to)) adj.set(r.to, []);
      adj.get(r.from).push(r.to);
      adj.get(r.to).push(r.from);
    }
    const visited = new Set();
    let bestComp = new Set();
    for (const startId of adj.keys()) {
      if (visited.has(startId)) continue;
      const comp = new Set();
      const q = [startId];
      visited.add(startId);
      comp.add(startId);
      while (q.length) {
        const cur = q.pop();
        for (const nb of adj.get(cur) || []) {
          if (!visited.has(nb)) {
            visited.add(nb);
            comp.add(nb);
            q.push(nb);
          }
        }
      }
      if (comp.size > bestComp.size) bestComp = comp;
    }
    if (bestComp.size >= 6) {
      this.edges = this.edges.filter((e) => bestComp.has(e.from) && bestComp.has(e.to));
      this.uniqueRoads = this.uniqueRoads.filter((e) => bestComp.has(e.from) && bestComp.has(e.to));
      this.streetNames.clear();
      for (const e of this.edges) {
        if (e.streetName) this.streetNames.add(e.streetName);
      }
      for (const [id, n] of this.nodes) {
        if (!bestComp.has(id)) {
          this.nodes.delete(id);
        } else {
          n.edgesOut = n.edgesOut.filter((e) => bestComp.has(e.to));
        }
      }
    }

    // 4b. Prune isolated nodes and compute bounds
    for (const [id, n] of this.nodes) {
      if (!n.edgesOut.length && !this.uniqueRoads.some((r) => r.from === id || r.to === id)) {
        this.nodes.delete(id);
        continue;
      }
      this.bounds.minX = Math.min(this.bounds.minX, n.x - 45);
      this.bounds.maxX = Math.max(this.bounds.maxX, n.x + 45);
      this.bounds.minY = Math.min(this.bounds.minY, n.y - 45);
      this.bounds.maxY = Math.max(this.bounds.maxY, n.y + 45);
    }

    // 5. Snap landmarks cleanly onto nearest drivable road node
    for (const lm of rawLandmarks) {
      const loc = this.geo.toLocal(lm.lat, lm.lon);
      const nearest = this.findNearestNode(loc.x, loc.y, 'drive') || this.findNearestNode(loc.x, loc.y);
      if (!nearest) continue;
      this.landmarks.push({
        id: lm.id,
        name: lm.name,
        clue: lm.clue || `${nearest.streets[0] || 'Downtown'}`,
        lat: lm.lat,
        lon: lm.lon,
        x: loc.x,
        y: loc.y,
        curbX: nearest.x,
        curbY: nearest.y,
        curbLngLat: [nearest.lon, nearest.lat],
        nodeId: nearest.id,
        street: nearest.streets[0] || lm.name,
        crossStreet: nearest.streets[1] || ''
      });
    }

    // 6. Project real OSM building footprints, water bodies, and parks into local meters
    const projectPoly = (ring) => {
      const pts = [];
      for (const pt of ring || []) {
        const loc = Array.isArray(pt) ? this.geo.toLocal(pt[0], pt[1]) : this.geo.toLocal(pt.lat, pt.lon);
        pts.push([loc.x, loc.y]);
      }
      return pts;
    };

    for (const b of rawBuildings) {
      const pts = projectPoly(b.ring || b.pts);
      if (pts.length < 3) continue;
      let cx = 0, cy = 0;
      for (const p of pts) { cx += p[0]; cy += p[1]; }
      cx /= pts.length;
      cy /= pts.length;
      this.buildings.push({
        pts,
        cx,
        cy,
        height: b.height || (b.levels ? b.levels * 3.6 : 9),
        levels: b.levels || Math.max(1, Math.round((b.height || 9) / 3.6)),
        style: b.style || 'brick',
        name: b.name || '',
        color: b.color || null
      });
    }

    for (const w of rawWater) {
      const pts = projectPoly(w.ring || w.pts);
      if (pts.length >= 3) this.water.push({ pts, name: w.name || 'Water' });
    }

    for (const p of rawParks) {
      const pts = projectPoly(p.ring || p.pts);
      if (pts.length >= 3) this.parks.push({ pts, name: p.name || 'Park' });
    }
  }

  _addEdge(from, to, name, width, oneWay, bikeLane, modes) {
    const a = this.nodes.get(from);
    const b = this.nodes.get(to);
    if (!a || !b) return;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length < 1.2) return;
    const e = {
      from,
      to,
      ax: a.x,
      ay: a.y,
      bx: b.x,
      by: b.y,
      aLngLat: [a.lon, a.lat],
      bLngLat: [b.lon, b.lat],
      dx: dx / length,
      dy: dy / length,
      length,
      streetName: name,
      width,
      oneWay,
      bikeLane,
      allowedModes: modes
    };
    this.edges.push(e);
    a.edgesOut.push(e);
    if (!a.streets.includes(name)) a.streets.push(name);
    if (!b.streets.includes(name)) b.streets.push(name);
    if (name !== 'Local Road') this.streetNames.add(name);
  }

  findNearestNode(x, y, mode = null) {
    let best = null;
    let bestD2 = Infinity;
    for (const n of this.nodes.values()) {
      if (mode && !n.edgesOut.some((e) => e.allowedModes.includes(mode))) continue;
      const d2 = (n.x - x) ** 2 + (n.y - y) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = n;
      }
    }
    return best;
  }

  isEdgeLegal(fromId, toId, mode = 'drive') {
    return this.edges.some((e) => e.from === fromId && e.to === toId && e.allowedModes.includes(mode));
  }

  /** Returns current street, upcoming named cross-street, cardinal dir, and 1-way flags */
  getStreetContext(x, y, heading, mode = 'drive') {
    const fx = Math.sin(heading);
    const fy = Math.cos(heading);
    let best = null;
    let bestScore = Infinity;
    for (const e of this.uniqueRoads) {
      const t = Math.max(0, Math.min(e.length, (x - e.ax) * e.dx + (y - e.ay) * e.dy));
      const px = e.ax + e.dx * t;
      const py = e.ay + e.dy * t;
      const dist = Math.hypot(x - px, y - py);
      const align = Math.abs(fx * e.dx + fy * e.dy);
      const score = dist - align * 5.2;
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    const card = headingToCardinal(heading);
    if (!best) return { street: this.name, cross: '', card, dist: 0, wrongWay: false, oneWay: false };

    const dot = fx * best.dx + fy * best.dy;
    const aheadNode = this.nodes.get(dot >= 0 ? best.to : best.from);
    // Look ahead past intermediate curve nodes to find the next real named cross-street!
    const crossInfo = this._findNextNamedCross(aheadNode, best.streetName, dot >= 0 ? best.dx : -best.dx, dot >= 0 ? best.dy : -best.dy, x, y);
    const wrongWay = (mode === 'drive' || mode === 'transit') && best.oneWayDrive && dot < -0.45;

    return {
      street: best.streetName,
      cross: crossInfo.name,
      card,
      dist: crossInfo.dist,
      wrongWay,
      oneWay: Boolean(best.oneWayDrive)
    };
  }

  _findNextNamedCross(startNode, curStreet, dirX, dirY, px, py) {
    if (!startNode) return { name: '', dist: 0 };
    let cur = startNode;
    let dx = dirX;
    let dy = dirY;
    const visited = new Set([cur.id]);
    for (let hop = 0; hop < 8; hop++) {
      const other = cur.streets.find((s) => s !== curStreet && s !== 'Local Road');
      if (other) {
        return { name: other, dist: Math.round(Math.hypot(cur.x - px, cur.y - py)) };
      }
      // Advance along same-street curve node
      const next = this.findContinueEdge(cur, Math.atan2(dx, dy), curStreet, 'drive');
      if (!next) break;
      const nextId = next.edge.from === cur.id ? next.edge.to : next.edge.from;
      if (visited.has(nextId)) break;
      visited.add(nextId);
      cur = this.nodes.get(nextId);
      dx = next.tx;
      dy = next.ty;
      if (!cur) break;
    }
    return { name: '', dist: Math.round(Math.hypot(startNode.x - px, startNode.y - py)) };
  }

  /**
   * Computes nearest aligned road lane guide + forward distance to upcoming node.
   * Right-hand vector in (+X East, +Y North) is (rx, ry) = (ty, -tx).
   */
  getLaneGuide(x, y, heading, mode = 'drive', laneSlot = 1) {
    const fx = Math.sin(heading);
    const fy = Math.cos(heading);
    let best = null;
    let bestScore = Infinity;
    let bestPx = 0;
    let bestPy = 0;
    let bestDist = 0;
    let bestDot = 0;

    for (const e of this.uniqueRoads) {
      const t = Math.max(0, Math.min(e.length, (x - e.ax) * e.dx + (y - e.ay) * e.dy));
      const px = e.ax + e.dx * t;
      const py = e.ay + e.dy * t;
      const dist = Math.hypot(x - px, y - py);
      if (dist > 34) continue;
      const dot = fx * e.dx + fy * e.dy;
      const score = dist - Math.abs(dot) * 7.5;
      if (score < bestScore) {
        bestScore = score;
        best = e;
        bestPx = px;
        bestPy = py;
        bestDist = dist;
        bestDot = dot;
      }
    }
    if (!best) return null;

    const sign = bestDot >= 0 ? 1 : -1;
    const tx = best.dx * sign;
    const ty = best.dy * sign;
    // Right-hand side of travel direction in (+X=East, +Y=North)
    const rx = ty;
    const ry = -tx;
    const lat = (x - bestPx) * rx + (y - bestPy) * ry;
    const hw = best.width * 0.5;

    let laneTarget;
    if (mode === 'bike' && best.bikeLane) {
      laneTarget = hw - 1.1;
    } else if (best.oneWayDrive) {
      laneTarget = laneSlot === 1 ? hw * 0.36 : -hw * 0.36;
    } else {
      laneTarget = laneSlot === 1 ? hw * 0.65 : hw * 0.24;
    }

    const aheadNodeId = sign > 0 ? best.to : best.from;
    const aheadNode = this.nodes.get(aheadNodeId);
    const alongDist = aheadNode ? (aheadNode.x - x) * tx + (aheadNode.y - y) * ty : 999;

    return {
      edge: best,
      tx,
      ty,
      rx,
      ry,
      roadHeading: Math.atan2(tx, ty),
      lat,
      laneTarget,
      laneErr: lat - laneTarget,
      oneWay: Boolean(best.oneWayDrive),
      dist: bestDist,
      aheadNode,
      alongDist
    };
  }

  /** Finds a continuing straight or curved road leaving `node` */
  findContinueEdge(node, curHeading, curStreetName, mode = 'drive') {
    if (!node) return null;
    const fx = Math.sin(curHeading);
    const fy = Math.cos(curHeading);
    let best = null;
    let bestScore = -Infinity;

    for (const e of this.uniqueRoads) {
      const dirSign = e.from === node.id ? 1 : e.to === node.id ? -1 : 0;
      if (!dirSign) continue;
      const ex = e.dx * dirSign;
      const ey = e.dy * dirSign;
      const dot = ex * fx + ey * fy;
      if (dot < 0.58) continue;
      const nextId = dirSign > 0 ? e.to : e.from;
      const legal = this.isEdgeLegal(node.id, nextId, mode);
      const score = dot + (e.streetName === curStreetName ? 0.38 : 0) + (legal ? 0.5 : -1.0);
      if (score > bestScore) {
        bestScore = score;
        best = { edge: e, tx: ex, ty: ey, heading: Math.atan2(ex, ey), node, dot, legal };
      }
    }
    return best;
  }

  /**
   * Finds a left or right turn edge leaving `node` at any real intersection angle (24..150 deg).
   * In clockwise-from-North heading: RIGHT turn has dAng > 0, LEFT turn has dAng < 0!
   */
  findTurnEdge(node, curHeading, turnDir, mode = 'drive') {
    if (!node) return null;
    const wantSign = turnDir === 'right' ? 1 : -1;
    let bestLegal = null;
    let bestLegalErr = Infinity;
    let bestIllegal = null;
    let bestIllegalErr = Infinity;

    for (const e of this.uniqueRoads) {
      const dirSign = e.from === node.id ? 1 : e.to === node.id ? -1 : 0;
      if (!dirSign) continue;
      const ex = e.dx * dirSign;
      const ey = e.dy * dirSign;
      const eh = Math.atan2(ex, ey);
      const dAng = angleDiff(eh, curHeading);
      if (dAng * wantSign < 0.40 || Math.abs(dAng) > 2.65) continue;
      const err = Math.abs(Math.abs(dAng) - Math.PI / 2);
      const nextId = dirSign > 0 ? e.to : e.from;
      const legal = this.isEdgeLegal(node.id, nextId, mode);
      const cand = { edge: e, tx: ex, ty: ey, heading: eh, node, dir: turnDir, legal, oneWay: Boolean(e.oneWayDrive) };
      if (legal) {
        if (err < bestLegalErr) { bestLegalErr = err; bestLegal = cand; }
      } else {
        if (err < bestIllegalErr) { bestIllegalErr = err; bestIllegal = cand; }
      }
    }
    return bestLegal || bestIllegal;
  }

  /** Looks ahead past curve-only vertices to find the next real turn opportunity in `turnDir` */
  findUpcomingTurnCandidate(startNode, curHeading, curStreet, turnDir, mode = 'drive') {
    if (!startNode) return null;
    let cur = startNode;
    let h = curHeading;
    const seen = new Set([cur.id]);
    for (let hop = 0; hop < 6; hop++) {
      const cand = this.findTurnEdge(cur, h, turnDir, mode);
      if (cand) return cand;
      const cont = this.findContinueEdge(cur, h, curStreet, mode);
      if (!cont || !cont.legal) break;
      const nextId = cont.edge.from === cur.id ? cont.edge.to : cont.edge.from;
      if (seen.has(nextId)) break;
      seen.add(nextId);
      cur = this.nodes.get(nextId);
      h = cont.heading;
      if (!cur) break;
    }
    return null;
  }

  /** Picks the best legal auto-turn at a city perimeter or dead-end */
  findBestPerimeterTurn(node, curHeading, target, mode = 'drive') {
    const leftE = this.findTurnEdge(node, curHeading, 'left', mode);
    const rightE = this.findTurnEdge(node, curHeading, 'right', mode);
    const opts = [];
    if (leftE && leftE.legal) opts.push(leftE);
    if (rightE && rightE.legal) opts.push(rightE);
    if (!opts.length) {
      // Fallback: U-turn back along the current legal road if dead-end cul-de-sac!
      for (const e of node.edgesOut) {
        if (!e.allowedModes.includes(mode)) continue;
        return { edge: e, tx: e.dx, ty: e.dy, heading: Math.atan2(e.dx, e.dy), node, dir: 'left', legal: true };
      }
      return null;
    }
    if (opts.length === 1) return opts[0];
    const gx = target ? target.x : 0;
    const gy = target ? target.y : 0;
    const tdx = gx - node.x;
    const tdy = gy - node.y;
    const tl = Math.hypot(tdx, tdy) || 1;
    return (opts[0].tx * tdx + opts[0].ty * tdy) / tl >= (opts[1].tx * tdx + opts[1].ty * tdy) / tl ? opts[0] : opts[1];
  }

  /** Legal A* shortest path respecting OSM one-way directions & vehicle mode */
  findPath(startId, goalId, mode = 'drive') {
    const start = this.nodes.get(startId);
    const goal = this.nodes.get(goalId);
    if (!start || !goal) return null;
    if (startId === goalId) return [start];

    const open = new Set([startId]);
    const came = new Map();
    const g = new Map([[startId, 0]]);
    const f = new Map([[startId, Math.hypot(goal.x - start.x, goal.y - start.y)]]);

    while (open.size > 0) {
      let cur = null;
      let bestF = Infinity;
      for (const id of open) {
        const val = f.get(id);
        if (val < bestF) { bestF = val; cur = id; }
      }
      if (cur === goalId) {
        const out = [];
        while (cur) {
          out.unshift(this.nodes.get(cur));
          cur = came.get(cur);
        }
        return out;
      }
      open.delete(cur);
      const cn = this.nodes.get(cur);
      if (!cn) continue;
      for (const e of cn.edgesOut) {
        if (!e.allowedModes.includes(mode)) continue;
        const tg = g.get(cur) + e.length;
        if (tg < (g.has(e.to) ? g.get(e.to) : Infinity)) {
          came.set(e.to, cur);
          g.set(e.to, tg);
          const nn = this.nodes.get(e.to);
          if (nn) {
            f.set(e.to, tg + Math.hypot(goal.x - nn.x, goal.y - nn.y));
            open.add(e.to);
          }
        }
      }
    }
    return null;
  }

  /** Undirected road-hugging A* fallback (follows real streets even if a 1-way dead-end blocks directed routing) */
  findPathUndirected(startId, goalId) {
    const start = this.nodes.get(startId);
    const goal = this.nodes.get(goalId);
    if (!start || !goal) return null;
    if (startId === goalId) return [start];

    if (!this._undirAdj) {
      this._undirAdj = new Map();
      for (const r of this.uniqueRoads) {
        if (!this._undirAdj.has(r.from)) this._undirAdj.set(r.from, []);
        if (!this._undirAdj.has(r.to)) this._undirAdj.set(r.to, []);
        this._undirAdj.get(r.from).push({ to: r.to, len: r.len });
        this._undirAdj.get(r.to).push({ to: r.from, len: r.len });
      }
    }

    const open = new Set([startId]);
    const came = new Map();
    const g = new Map([[startId, 0]]);
    const f = new Map([[startId, Math.hypot(goal.x - start.x, goal.y - start.y)]]);

    while (open.size > 0) {
      let cur = null;
      let bestF = Infinity;
      for (const id of open) {
        const val = f.get(id);
        if (val < bestF) { bestF = val; cur = id; }
      }
      if (cur === goalId) {
        const out = [];
        let k = cur;
        while (k !== undefined) {
          out.push(this.nodes.get(k));
          k = came.get(k);
        }
        return out.reverse();
      }
      open.delete(cur);
      const cg = g.get(cur);
      for (const nb of this._undirAdj.get(cur) || []) {
        const ng = cg + nb.len;
        if (ng < (g.has(nb.to) ? g.get(nb.to) : Infinity)) {
          came.set(nb.to, cur);
          g.set(nb.to, ng);
          const nn = this.nodes.get(nb.to);
          if (nn) {
            f.set(nb.to, ng + Math.hypot(goal.x - nn.x, goal.y - nn.y));
            open.add(nb.to);
          }
        }
      }
    }
    return null;
  }

  /** Exports GeoJSON FeatureCollection of one-way streets for MapLibre pavement arrow overlay */
  toOneWayGeoJSON() {
    const features = [];
    for (const e of this.uniqueRoads) {
      if (!e.oneWayDrive) continue;
      features.push({
        type: 'Feature',
        properties: { name: e.streetName },
        geometry: { type: 'LineString', coordinates: [e.aLngLat, e.bLngLat] }
      });
    }
    return { type: 'FeatureCollection', features };
  }
}
