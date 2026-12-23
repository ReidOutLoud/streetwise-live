import * as THREE from 'three';
import { angleDiff } from '../core/geo.js';

/**
 * Deterministic PRNG so buildings, trees, and storefronts stay identical across reloads.
 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function distToSegSq(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-4) return (px - ax) ** 2 + (py - ay) ** 2;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  const cx = ax + dx * t;
  const cy = ay + dy * t;
  return (px - cx) ** 2 + (py - cy) ** 2;
}

function pointInPoly(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1];
    const xj = pts[j][0], yj = pts[j][1];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

// === PROCEDURAL PBR TEXTURE ATLASES (Bike-NYC inspired, zero external CORS/network wait) ===
function makeCanvasTex(w, h, drawFn, repeatX = 1, repeatY = 1) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  drawFn(g, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  return tex;
}

function createFacadeTextures(nightMode = false) {
  const mk = (style) => {
    return makeCanvasTex(512, 512, (g, W, H) => {
      const rnd = mulberry32(hashStr(style) + 77);
      if (style === 'brick') {
        g.fillStyle = '#9a4f3d';
        g.fillRect(0, 0, W, H);
        // Brick courses
        for (let y = 0; y < H; y += 16) {
          const offset = (y / 16) % 2 ? 16 : 0;
          for (let x = -16; x < W + 16; x += 32) {
            const v = Math.floor((rnd() - 0.5) * 26);
            g.fillStyle = `rgb(${152 + v}, ${78 + Math.floor(v * 0.6)}, ${60 + Math.floor(v * 0.5)})`;
            g.fillRect(x + offset + 1, y + 1, 30, 14);
          }
        }
        // Stone belt courses
        g.fillStyle = '#d6cfc2';
        g.fillRect(0, 0, W, 14);
        g.fillRect(0, 248, W, 10);
        g.fillRect(0, 384, W, 12);
      } else if (style === 'wood') {
        g.fillStyle = '#b9895b';
        g.fillRect(0, 0, W, H);
        // West Coast cedar horizontal siding + stucco contrast bands
        for (let y = 0; y < H; y += 10) {
          const v = Math.floor((rnd() - 0.5) * 18);
          g.fillStyle = `rgb(${182 + v}, ${134 + Math.floor(v * 0.8)}, ${90 + Math.floor(v * 0.6)})`;
          g.fillRect(0, y, W, 9);
          g.fillStyle = 'rgba(40,22,10,0.22)';
          g.fillRect(0, y + 9, W, 1);
        }
        g.fillStyle = '#e5e0d5';
        g.fillRect(0, 0, W, 12);
        g.fillRect(0, 250, W, 12);
        g.fillStyle = '#334155';
        g.fillRect(0, 382, W, 12);
      } else if (style === 'brewery') {
        g.fillStyle = '#3d454f';
        g.fillRect(0, 0, W, H);
        // Corrugated metal ribs & warm timber accent strip
        for (let x = 0; x < W; x += 12) {
          g.fillStyle = x % 24 === 0 ? '#4b5563' : '#323a44';
          g.fillRect(x, 0, 10, H);
        }
        g.fillStyle = '#8b5a2b';
        g.fillRect(0, 355, W, 28);
        g.fillStyle = '#1f2937';
        g.fillRect(0, 0, W, 16);
      } else {
        // Modern West Coast concrete & curtain-wall glass mid-rise
        g.fillStyle = '#cbd5e1';
        g.fillRect(0, 0, W, H);
        for (let y = 0; y < H; y += 128) {
          g.fillStyle = '#e2e8f0';
          g.fillRect(0, y, W, 24);
          g.fillStyle = '#64748b';
          g.fillRect(0, y + 24, W, 6);
        }
      }

      // Upper story windows (3 rows x 4 cols)
      const cols = 4;
      const rows = 3;
      for (let r = 0; r < rows; r++) {
        const wy = 28 + r * 120;
        for (let c = 0; c < cols; c++) {
          const wx = 20 + c * 124;
          const ww = style === 'modern' ? 104 : 76;
          const wh = style === 'modern' ? 84 : 74;

          // Frame
          g.fillStyle = style === 'brick' ? '#e7e2d8' : '#1e293b';
          g.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);

          // Glass interior (warm lit rooms at night or sunlit sky reflections by day)
          const lit = nightMode ? rnd() < 0.58 : rnd() < 0.16;
          if (lit) {
            const grd = g.createLinearGradient(wx, wy, wx, wy + wh);
            grd.addColorStop(0, '#fef08a');
            grd.addColorStop(1, '#d97706');
            g.fillStyle = grd;
          } else {
            const grd = g.createLinearGradient(wx, wy, wx + ww, wy + wh);
            grd.addColorStop(0, nightMode ? '#0f172a' : '#264666');
            grd.addColorStop(0.55, nightMode ? '#1e293b' : '#4a779e');
            grd.addColorStop(1, nightMode ? '#0b1120' : '#1c334a');
            g.fillStyle = grd;
          }
          g.fillRect(wx, wy, ww, wh);

          // Diagonal glass sheen
          g.fillStyle = nightMode ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.18)';
          g.beginPath();
          g.moveTo(wx, wy);
          g.lineTo(wx + ww * 0.45, wy);
          g.lineTo(wx, wy + wh * 0.6);
          g.closePath();
          g.fill();

          // Mullions
          g.fillStyle = style === 'brick' ? '#d6d1c7' : '#334155';
          g.fillRect(wx + ww * 0.5 - 2, wy, 4, wh);
          g.fillRect(wx, wy + wh * 0.48, ww, 4);

          // Sill / balcony rail
          g.fillStyle = '#f1f5f9';
          g.fillRect(wx - 6, wy + wh + 2, ww + 12, 6);
        }
      }

      // Ground-floor storefront bays (bottom band y = 396..512)
      g.fillStyle = style === 'brick' ? '#2c221e' : '#1e293b';
      g.fillRect(0, 396, W, 116);
      for (let c = 0; c < 2; c++) {
        const sx = 20 + c * 246;
        const sw = 226;
        const sh = 94;
        const grd = g.createLinearGradient(sx, 406, sx, 500);
        grd.addColorStop(0, nightMode ? '#f59e0b' : '#385874');
        grd.addColorStop(0.35, nightMode ? '#fde68a' : '#7ea5be');
        grd.addColorStop(1, nightMode ? '#b45309' : '#283c4f');
        g.fillStyle = grd;
        g.fillRect(sx, 406, sw, sh);
        // Shopfront trim + door
        g.strokeStyle = '#e2e8f0';
        g.lineWidth = 4;
        g.strokeRect(sx, 406, sw, sh);
        g.fillStyle = '#0f172a';
        g.fillRect(sx + sw - 54, 412, 46, 88);
        g.fillStyle = '#facc15';
        g.fillRect(sx + sw - 48, 456, 6, 12);
      }
    });
  };

  return {
    brick: mk('brick'),
    wood: mk('wood'),
    modern: mk('modern'),
    brewery: mk('brewery')
  };
}

function createRoadTextures() {
  const mkRoad = (mode) =>
    makeCanvasTex(256, 512, (g, W, H) => {
      const rnd = mulberry32(mode === '1way' ? 101 : mode === 'bike' ? 202 : 303);
      // Deep textured asphalt base
      g.fillStyle = '#2d333c';
      g.fillRect(0, 0, W, H);
      for (let i = 0; i < 4200; i++) {
        const v = 36 + Math.floor(rnd() * 24);
        g.fillStyle = `rgb(${v},${v + 2},${v + 6})`;
        g.fillRect(rnd() * W, rnd() * H, 2, 2);
      }

      // Subtle darker tire-wear tracks
      g.fillStyle = 'rgba(15, 20, 28, 0.22)';
      g.fillRect(W * 0.2, 0, W * 0.14, H);
      g.fillRect(W * 0.66, 0, W * 0.14, H);

      // Crisp white shoulder lines
      g.fillStyle = 'rgba(241, 245, 249, 0.72)';
      g.fillRect(8, 0, 5, H);
      g.fillRect(W - 13, 0, 5, H);

      // Green painted bike lane strip on right curb when bikeLane=true
      if (mode === 'bike') {
        g.fillStyle = 'rgba(22, 163, 74, 0.68)';
        g.fillRect(W - 42, 0, 26, H);
        g.fillStyle = '#f8fafc';
        g.fillRect(W - 44, 0, 3, H);
      }

      if (mode === '1way') {
        // Dashed white lane divider + painted one-way forward arrows (pointing -V / up in canvas)
        g.fillStyle = 'rgba(248, 250, 252, 0.85)';
        for (let y = 16; y < H; y += 96) {
          g.fillRect(W * 0.5 - 3, y, 6, 48);
        }
        // Painted white one-way lane arrows
        for (const ax of [W * 0.26, W * 0.74]) {
          g.fillStyle = 'rgba(248, 250, 252, 0.78)';
          g.beginPath();
          g.moveTo(ax, 140);
          g.lineTo(ax - 18, 178);
          g.lineTo(ax - 7, 178);
          g.lineTo(ax - 7, 232);
          g.lineTo(ax + 7, 232);
          g.lineTo(ax + 7, 178);
          g.lineTo(ax + 18, 178);
          g.closePath();
          g.fill();
        }
      } else {
        // Authentic North American double yellow centerline!
        g.fillStyle = '#eab308';
        g.fillRect(W * 0.5 - 6, 0, 4, H);
        g.fillRect(W * 0.5 + 2, 0, 4, H);
      }
    });

  const sidewalk = makeCanvasTex(256, 256, (g, W, H) => {
    const rnd = mulberry32(404);
    g.fillStyle = '#b9c0c8';
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 1600; i++) {
      const v = 168 + Math.floor(rnd() * 28);
      g.fillStyle = `rgb(${v},${v + 2},${v + 4})`;
      g.fillRect(rnd() * W, rnd() * H, 2, 2);
    }
    g.strokeStyle = 'rgba(71, 85, 105, 0.42)';
    g.lineWidth = 3;
    for (let y = 0; y < H; y += 64) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(W, y);
      g.stroke();
    }
    g.strokeRect(2, 2, W - 4, H - 4);
  });

  const crosswalk = makeCanvasTex(256, 128, (g, W, H) => {
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgba(248, 250, 252, 0.88)';
    for (let x = 14; x < W - 14; x += 36) {
      g.fillRect(x, 10, 20, H - 20);
    }
  });

  return {
    twoWay: mkRoad('2way'),
    oneWay: mkRoad('1way'),
    bike: mkRoad('bike'),
    sidewalk,
    crosswalk
  };
}

function createSignTexture(text, bg = '#14532d', fg = '#f8fafc', border = '#e2e8f0') {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = bg;
  g.fillRect(0, 0, 512, 128);
  g.strokeStyle = border;
  g.lineWidth = 8;
  g.strokeRect(6, 6, 500, 116);
  g.fillStyle = fg;
  g.font = '800 44px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text.slice(0, 22), 256, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// === SCULPTED CLOSE-UP HERO 3D VEHICLES ===
function buildHeroVehicle(style, colorHex) {
  const root = new THREE.Group();
  const bodyCol = new THREE.Color(colorHex || '#facc15');
  const bodyMat = new THREE.MeshStandardMaterial({ color: bodyCol, roughness: 0.28, metalness: 0.35 });
  const darkTrim = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.82 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xdbeafe, roughness: 0.25, metalness: 0.8 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x3b6990, emissive: 0x102236, emissiveIntensity: 0.45, roughness: 0.14, metalness: 0.65 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.18, metalness: 0.88 });

  // Ground contact shadow plane
  const shGeo = new THREE.PlaneGeometry(style === 'bus' ? 3.2 : style === 'bike' ? 1.2 : 2.55, style === 'bus' ? 9.0 : style === 'bike' ? 2.5 : 5.3);
  shGeo.rotateX(-Math.PI / 2);
  const shMat = new THREE.MeshBasicMaterial({ color: 0x050811, transparent: true, opacity: 0.42, depthWrite: false });
  const shadow = new THREE.Mesh(shGeo, shMat);
  shadow.position.y = 0.04;
  root.add(shadow);

  const wheels = [];

  if (style === 'bike') {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.62, 1.85), bodyMat);
    frame.position.set(0, 0.72, 0);
    frame.castShadow = true;
    root.add(frame);

    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.08, 0.1), darkTrim);
    handle.position.set(0, 1.15, -0.68);
    root.add(handle);

    const wGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.14, 14);
    wGeo.rotateZ(Math.PI / 2);
    for (const wz of [-0.68, 0.68]) {
      const wh = new THREE.Mesh(wGeo, darkTrim);
      wh.position.set(0, 0.36, wz);
      root.add(wh);
      wheels.push(wh);
    }

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.78, 0.42), new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.65 }));
    torso.position.set(0, 1.48, 0.08);
    torso.rotation.x = -0.25;
    torso.castShadow = true;
    root.add(torso);

    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 12), new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.25 }));
    helmet.position.set(0, 2.02, -0.05);
    root.add(helmet);

    root.userData = { bodyMat, wheels, leftSigMat: null, rightSigMat: null, brakeMat: null };
    return root;
  }

  const isBus = style === 'bus';
  const w = isBus ? 2.55 : 2.04;
  const l = isBus ? 8.3 : 4.75;

  // Sculpted wheels with alloy rims
  const tireGeo = new THREE.CylinderGeometry(0.39, 0.39, 0.28, 16);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.23, 0.23, 0.3, 12);
  rimGeo.rotateZ(Math.PI / 2);
  const wzs = isBus ? [-2.75, 2.75] : [-1.45, 1.45];
  for (const wz of wzs) {
    for (const wx of [-w * 0.48, w * 0.48]) {
      const wg = new THREE.Group();
      wg.add(new THREE.Mesh(tireGeo, darkTrim));
      wg.add(new THREE.Mesh(rimGeo, rimMat));
      wg.position.set(wx, 0.39, wz);
      root.add(wg);
      wheels.push(wg);
    }
  }

  if (isBus) {
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, 2.35, l), bodyMat);
    body.position.set(0, 1.55, 0);
    body.castShadow = true;
    root.add(body);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(w + 0.05, 0.22, l - 0.1), new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.4 }));
    stripe.position.set(0, 1.15, 0);
    root.add(stripe);

    const winBand = new THREE.Mesh(new THREE.BoxGeometry(w + 0.04, 0.95, l * 0.9), glassMat);
    winBand.position.set(0, 2.05, -0.05);
    root.add(winBand);
  } else {
    // Lower skirt & sculpted main chassis
    const lower = new THREE.Mesh(new THREE.BoxGeometry(w, 0.52, l), bodyMat);
    lower.position.set(0, 0.62, 0);
    lower.castShadow = true;
    root.add(lower);

    // Tapered hood & trunk deck
    const upperDeck = new THREE.Mesh(new THREE.BoxGeometry(w * 0.95, 0.28, l * 0.92), bodyMat);
    upperDeck.position.set(0, 0.98, 0.02);
    upperDeck.castShadow = true;
    root.add(upperDeck);

    // Sculpted greenhouse cabin with angled front windshield & rear glass
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(w * 0.84, 0.62, l * 0.44), glassMat);
    cabin.position.set(0, 1.38, 0.22);
    cabin.castShadow = true;
    root.add(cabin);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(w * 0.8, 0.1, l * 0.38), bodyMat);
    roof.position.set(0, 1.71, 0.24);
    roof.castShadow = true;
    root.add(roof);

    // Front & rear sloped glass wedges
    const frontGlass = new THREE.Mesh(new THREE.BoxGeometry(w * 0.8, 0.08, 0.72), glassMat);
    frontGlass.position.set(0, 1.4, -0.92);
    frontGlass.rotation.x = 0.68;
    root.add(frontGlass);

    const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(w * 0.8, 0.08, 0.64), glassMat);
    rearGlass.position.set(0, 1.42, 1.34);
    rearGlass.rotation.x = -0.62;
    root.add(rearGlass);

    // Side mirrors
    for (const sx of [-w * 0.54, w * 0.54]) {
      const mir = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.14), bodyMat);
      mir.position.set(sx, 1.12, -0.66);
      root.add(mir);
    }

    // Checkered side stripe + glowing TAXI sign
    if (style === 'taxi') {
      const checkTex = makeCanvasTex(256, 32, (g, W, H) => {
        for (let x = 0; x < W; x += 16) {
          g.fillStyle = (x / 16) % 2 === 0 ? '#111827' : '#f8fafc';
          g.fillRect(x, 0, 16, 16);
          g.fillStyle = (x / 16) % 2 === 1 ? '#111827' : '#f8fafc';
          g.fillRect(x, 16, 16, 16);
        }
      }, 2, 1);
      const stripeMat = new THREE.MeshBasicMaterial({ map: checkTex });
      for (const sx of [-w * 0.505, w * 0.505]) {
        const st = new THREE.Mesh(new THREE.PlaneGeometry(l * 0.82, 0.18), stripeMat);
        st.position.set(sx, 0.72, 0);
        st.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
        root.add(st);
      }
      const taxiTex = createSignTexture('TAXI', '#fef08a', '#111827', '#ca8a04');
      const domeSide = new THREE.MeshBasicMaterial({ color: 0xfef08a });
      const domeFace = new THREE.MeshBasicMaterial({ map: taxiTex });
      const dome = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.28, 0.34), [domeSide, domeSide, domeSide, domeSide, domeFace, domeFace]);
      dome.position.set(0, 1.88, 0.16);
      root.add(dome);
    }
  }

  // Front grille & chrome bumper (-Z = front)
  const fBump = new THREE.Mesh(new THREE.BoxGeometry(w * 0.96, 0.2, 0.2), chromeMat);
  fBump.position.set(0, 0.42, -l * 0.5 - 0.04);
  root.add(fBump);

  const grille = new THREE.Mesh(new THREE.BoxGeometry(w * 0.44, 0.28, 0.08), darkTrim);
  grille.position.set(0, 0.72, -l * 0.5 - 0.02);
  root.add(grille);

  const hlMat = new THREE.MeshBasicMaterial({ color: 0xfef9c3 });
  for (const hx of [-w * 0.34, w * 0.34]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.2, 0.1), hlMat);
    hl.position.set(hx, 0.76, -l * 0.5 - 0.02);
    root.add(hl);
  }

  // Rear bumper, brake strip, and independent left/right turn signals (+Z = rear)
  const rBump = new THREE.Mesh(new THREE.BoxGeometry(w * 0.96, 0.2, 0.2), chromeMat);
  rBump.position.set(0, 0.42, l * 0.5 + 0.04);
  root.add(rBump);

  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.2, 0.05), new THREE.MeshBasicMaterial({ color: 0xf8fafc }));
  plate.position.set(0, 0.68, l * 0.5 + 0.03);
  root.add(plate);

  const brakeMat = new THREE.MeshBasicMaterial({ color: 0xb91c1c });
  const leftSigMat = new THREE.MeshBasicMaterial({ color: 0xdc2626 });
  const rightSigMat = new THREE.MeshBasicMaterial({ color: 0xdc2626 });

  const leftLamp = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.2, 0.1), leftSigMat);
  leftLamp.position.set(-w * 0.34, 0.84, l * 0.5 + 0.03);
  root.add(leftLamp);

  const rightLamp = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.2, 0.1), rightSigMat);
  rightLamp.position.set(w * 0.34, 0.84, l * 0.5 + 0.03);
  root.add(rightLamp);

  const centerBrake = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.1, 0.08), brakeMat);
  centerBrake.position.set(0, isBus ? 2.68 : 1.18, l * 0.5 + 0.02);
  root.add(centerBrake);

  root.userData = { bodyMat, wheels, leftSigMat, rightSigMat, brakeMat };
  return root;
}

const PORT_MOODY_STOREFRONTS = [
  { name: 'YELLOW DOG BREWING', bg: '#7c2d12', fg: '#fef3c7' },
  { name: 'TWIN SAILS BREWING', bg: '#1e3a5f', fg: '#e0f2fe' },
  { name: 'PARKSIDE BREWERY', bg: '#14532d', fg: '#dcfce7' },
  { name: 'MOODY ALES', bg: '#451a03', fg: '#fde68a' },
  { name: 'ROCKY POINT ICE CREAM', bg: '#831843', fg: '#fce7f3' },
  { name: "GALLAGHER'S COFFEE", bg: '#3f2e21', fg: '#fef3c7' },
  { name: 'GABI & JULES', bg: '#4c1d95', fg: '#ede9fe' },
  { name: 'ST. JAMES WELL PUB', bg: '#14532d', fg: '#fef08a' },
  { name: 'SUSHI MODO', bg: '#7f1d1d', fg: '#fee2e2' },
  { name: 'TRAIN WRECK BBQ', bg: '#78350f', fg: '#fef08a' },
  { name: 'SUTER BROOK VILLAGE', bg: '#0f172a', fg: '#38bdf8' },
  { name: 'MOODY CENTRE', bg: '#1e293b', fg: '#facc15' }
];

/**
 * Ground-Level Bike-NYC-Style Three.js 3D Street Engine
 */
export class ThreeStreetScene {
  constructor(containerId, sim) {
    this.container = document.getElementById(containerId);
    this.sim = sim;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(58, 1, 0.35, 1600);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.domElement.style.cssText = 'width:100%;height:100%;display:block;';
    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);

    // Core scene groups
    this.worldGroup = new THREE.Group();
    this.scene.add(this.worldGroup);
    this.dynamicGroup = new THREE.Group();
    this.scene.add(this.dynamicGroup);
    this.routeGroup = new THREE.Group();
    this.scene.add(this.routeGroup);

    // Lighting (sun key + bright hemisphere + soft opposite fill so shadowed facades & cab rear stay crisp!)
    this.hemiLight = new THREE.HemisphereLight(0xdaf0ff, 0x4b5c49, 1.22);
    this.scene.add(this.hemiLight);

    this.fillLight = new THREE.DirectionalLight(0xdbeafe, 0.52);
    this.fillLight.position.set(-45, 42, 65);
    this.scene.add(this.fillLight);

    this.sunLight = new THREE.DirectionalLight(0xfff5e0, 1.55);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 260;
    const d = 68;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0008;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Sky dome + distant Coast Mountains ring (follows player horizontally so horizon is infinite!)
    this.horizonGroup = new THREE.Group();
    this.scene.add(this.horizonGroup);
    this._buildSkyAndMountains();

    // Cached procedural textures
    this.roadTex = createRoadTextures();
    this.dayFacades = createFacadeTextures(false);
    this.nightFacades = createFacadeTextures(true);
    this.facadeMats = {};
    for (const k of ['brick', 'wood', 'modern', 'brewery']) {
      this.facadeMats[k] = new THREE.MeshStandardMaterial({
        map: this.dayFacades[k],
        roughness: k === 'modern' ? 0.32 : 0.78,
        metalness: k === 'modern' ? 0.28 : 0.05
      });
    }
    this.roofMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.9 });
    this.waterMat = new THREE.MeshStandardMaterial({ color: 0x1d6fa3, roughness: 0.16, metalness: 0.45 });
    this.groundMat = new THREE.MeshStandardMaterial({ color: 0x4b6b46, roughness: 0.96 });
    this.lampGlowMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7 });

    // Player, NPCs, Beacon
    this.playerMesh = null;
    this.playerStyleKey = '';
    this.npcMeshes = [];
    this._buildBeacon();

    // Smooth camera state
    this.camYaw = sim.player.heading || 0;
    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();
    this.camInited = false;
    this.lastRouteKey = '';
    this.routeMat = null;

    this._onResize = () => this._resize();
    window.addEventListener('resize', this._onResize);
    this._resize();
    this.setTheme(sim.theme);
  }

  _resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = Math.max(0.4, w / Math.max(1, h));
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  _buildSkyAndMountains() {
    // Gradient sky dome
    const skyGeo = new THREE.SphereGeometry(1250, 24, 16);
    this.skyUniforms = {
      topColor: { value: new THREE.Color('#2563eb') },
      midColor: { value: new THREE.Color('#7cc4fa') },
      botColor: { value: new THREE.Color('#dbeafe') }
    };
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: this.skyUniforms,
      vertexShader: `
        varying vec3 vPos;
        void main() {
          vPos = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 midColor;
        uniform vec3 botColor;
        varying vec3 vPos;
        void main() {
          float h = clamp(vPos.y, 0.0, 1.0);
          vec3 col = mix(botColor, midColor, smoothstep(0.0, 0.22, h));
          col = mix(col, topColor, smoothstep(0.22, 0.82, h));
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    this.horizonGroup.add(new THREE.Mesh(skyGeo, skyMat));

    // Sun glow disc
    const sunGeo = new THREE.SphereGeometry(32, 16, 16);
    this.sunDiscMat = new THREE.MeshBasicMaterial({ color: 0xfff7d6, fog: false });
    this.sunDisc = new THREE.Mesh(sunGeo, this.sunDiscMat);
    this.sunDisc.position.set(340, 290, -780);
    this.horizonGroup.add(this.sunDisc);

    // Soft distant high clouds
    const cloudMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.48, fog: false });
    const rnd = mulberry32(808);
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2 + rnd() * 0.25;
      const dist = 680 + rnd() * 240;
      const cg = new THREE.Group();
      for (let p = 0; p < 3; p++) {
        const puff = new THREE.Mesh(new THREE.SphereGeometry(20 + rnd() * 20, 10, 8), cloudMat);
        puff.scale.set(2.0, 0.36, 1.1);
        puff.position.set((p - 1) * 28, rnd() * 5, (rnd() - 0.5) * 14);
        cg.add(puff);
      }
      cg.position.set(Math.sin(ang) * dist, 230 + rnd() * 90, -Math.cos(ang) * dist);
      cg.lookAt(0, cg.position.y, 0);
      this.horizonGroup.add(cg);
    }

    // Layered Pacific Northwest Coast Mountain ridges around the horizon (tallest to the North!)
    const mkRidge = (radius, baseH, peakH, colorHex, seed) => {
      const r2 = mulberry32(seed);
      const segs = 64;
      const pos = [];
      const idx = [];
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const northBias = 0.55 + 0.65 * Math.max(0, Math.cos(a)); // Higher North Shore peaks behind Burrard Inlet!
        const wave =
          Math.sin(a * 5 + seed) * 0.35 +
          Math.sin(a * 11 + seed * 1.7) * 0.25 +
          Math.cos(a * 19 + seed * 0.5) * 0.15 +
          (r2() - 0.5) * 0.18;
        const h = baseH + Math.max(6, (0.5 + wave) * peakH * northBias);
        const x = Math.sin(a) * radius;
        const z = -Math.cos(a) * radius;
        pos.push(x, -8, z);
        pos.push(x, h, z);
      }
      for (let i = 0; i < segs; i++) {
        const b = i * 2;
        idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const mat = new THREE.MeshBasicMaterial({ color: colorHex, side: THREE.DoubleSide, fog: true });
      return new THREE.Mesh(geo, mat);
    };

    this.mtnFar = mkRidge(920, 42, 130, 0x5c7c99, 11);
    this.mtnNear = mkRidge(760, 18, 72, 0x35574b, 29);
    this.horizonGroup.add(this.mtnFar);
    this.horizonGroup.add(this.mtnNear);
  }

  _buildBeacon() {
    this.beaconGroup = new THREE.Group();
    const beamGeo = new THREE.CylinderGeometry(1.1, 2.5, 48, 16, 1, true);
    this.beaconMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const beam = new THREE.Mesh(beamGeo, this.beaconMat);
    beam.position.y = 24;
    this.beaconGroup.add(beam);

    const ringGeo = new THREE.RingGeometry(2.6, 3.6, 28);
    ringGeo.rotateX(-Math.PI / 2);
    this.beaconRingMat = new THREE.MeshBasicMaterial({
      color: 0x4ade80,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide
    });
    const ring = new THREE.Mesh(ringGeo, this.beaconRingMat);
    ring.position.y = 0.26;
    this.beaconGroup.add(ring);

    // Floating spinning diamond marker above target
    const diaGeo = new THREE.OctahedronGeometry(1.45, 0);
    this.beaconDia = new THREE.Mesh(diaGeo, new THREE.MeshBasicMaterial({ color: 0xfef08a }));
    this.beaconDia.position.y = 6.2;
    this.beaconGroup.add(this.beaconDia);

    this.beaconGroup.visible = false;
    this.dynamicGroup.add(this.beaconGroup);
  }

  setTheme(theme) {
    this.sim.theme = theme;
    const isNight = Boolean(theme.night);
    const isGolden = theme.id === 'golden';
    const isRain = theme.id === 'rain-pnw';

    // Sky & fog
    this.skyUniforms.topColor.value.set(theme.skyTop || '#2563eb');
    this.skyUniforms.midColor.value.set(theme.skyMid || '#7cc4fa');
    this.skyUniforms.botColor.value.set(theme.skyBot || '#dbeafe');
    this.scene.fog = new THREE.FogExp2(theme.fogColor || '#bdd8ed', theme.fogDensity || 0.0022);
    this.scene.background = new THREE.Color(theme.fogColor || '#bdd8ed');

    // Sun & hemisphere lights
    this.sunLight.color.set(theme.sunColor || '#fff6e3');
    this.sunLight.intensity = theme.sunIntensity !== undefined ? theme.sunIntensity : 1.55;
    this.hemiLight.color.set(theme.hemiSky || '#cfe8ff');
    this.hemiLight.groundColor.set(theme.hemiGround || '#3a4a38');
    this.hemiLight.intensity = theme.hemiIntensity !== undefined ? theme.hemiIntensity : 0.95;

    this.sunDisc.visible = !isNight && !isRain;
    this.sunDiscMat.color.set(isGolden ? 0xffb347 : 0xfff8dc);
    this.sunDisc.position.set(isGolden ? -520 : 340, isGolden ? 115 : 290, -760);

    // Mountains & water tint
    this.mtnFar.material.color.set(isNight ? 0x111a2e : isGolden ? 0x6b5b7b : isRain ? 0x4b5c6b : 0x5c7c99);
    this.mtnNear.material.color.set(isNight ? 0x0b1622 : isGolden ? 0x3b3d3a : isRain ? 0x2f4346 : 0x315447);
    this.waterMat.color.set(isNight ? 0x0a2540 : isGolden ? 0x285678 : isRain ? 0x2a4e66 : 0x1b6ca8);
    this.groundMat.color.set(isNight ? 0x18251e : isGolden ? 0x4a5b3b : isRain ? 0x374c3c : 0x4a6b46);

    // Swap day/night lit facade window textures
    const src = isNight ? this.nightFacades : this.dayFacades;
    for (const k of ['brick', 'wood', 'modern', 'brewery']) {
      this.facadeMats[k].map = src[k];
      this.facadeMats[k].emissive = new THREE.Color(isNight ? 0x221a0c : 0x000000);
      this.facadeMats[k].emissiveIntensity = isNight ? 0.55 : 0;
      this.facadeMats[k].needsUpdate = true;
    }
    this.lampGlowMat.color.set(isNight || isGolden || isRain ? 0xfde047 : 0xe2e8f0);
  }

  setTerrainEnabled(enabled) {
    // Repurposed cleanly as High-Detail Shadows toggle for mobile performance tuning
    this.sim.terrainOn = enabled;
    this.renderer.shadowMap.enabled = enabled;
    this.sunLight.castShadow = enabled;
  }

  resetOrigin() {
    this._rebuildWorld();
    this.camYaw = this.sim.player.heading || 0;
    this.camInited = false;
    this.lastRouteKey = '';
  }

  _clearGroup(grp) {
    while (grp.children.length) {
      const ch = grp.children.pop();
      if (ch.geometry) ch.geometry.dispose();
    }
  }

  _rebuildWorld() {
    this._clearGroup(this.worldGroup);
    const graph = this.sim.graph;
    if (!graph) return;

    const rnd = mulberry32(hashStr(graph.id || 'city') + 13);

    // 1. Base terrain plane
    const baseGeo = new THREE.PlaneGeometry(3600, 3600);
    baseGeo.rotateX(-Math.PI / 2);
    const baseMesh = new THREE.Mesh(baseGeo, this.groundMat);
    baseMesh.position.y = 0;
    baseMesh.receiveShadow = true;
    this.worldGroup.add(baseMesh);

    // 2. Water polygons (Burrard Inlet!) & Parks (Rocky Point Park, Inlet Park!)
    const addFlatPoly = (pts, y, mat) => {
      if (!pts || pts.length < 3) return;
      const shape = new THREE.Shape();
      shape.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
      shape.closePath();
      const geo = new THREE.ShapeGeometry(shape);
      geo.rotateX(-Math.PI / 2); // (x, y) -> (x, 0, -y) EXACT match!
      const m = new THREE.Mesh(geo, mat);
      m.position.y = y;
      m.receiveShadow = true;
      this.worldGroup.add(m);
    };

    for (const w of graph.water || []) addFlatPoly(w.pts, 0.03, this.waterMat);
    const parkMat = new THREE.MeshStandardMaterial({ color: 0x3f7a44, roughness: 0.94 });
    for (const p of graph.parks || []) addFlatPoly(p.pts, 0.045, parkMat);

    // 3. Roads (asphalt with lane markings + raised sidewalks + intersection caps & crosswalks)
    const roadMats = {
      twoWay: new THREE.MeshStandardMaterial({ map: this.roadTex.twoWay, roughness: 0.86 }),
      oneWay: new THREE.MeshStandardMaterial({ map: this.roadTex.oneWay, roughness: 0.86 }),
      bike: new THREE.MeshStandardMaterial({ map: this.roadTex.bike, roughness: 0.86 })
    };
    const swMat = new THREE.MeshStandardMaterial({ map: this.roadTex.sidewalk, roughness: 0.9 });
    const juncMat = new THREE.MeshStandardMaterial({ color: 0x2e343d, roughness: 0.88 });
    const xwalkMat = new THREE.MeshBasicMaterial({ map: this.roadTex.crosswalk, transparent: true, opacity: 0.9, depthWrite: false });

    const lampTransforms = [];
    const treePositions = [];
    const parkedCarTransforms = [];
    const roadSegs = [];

    for (const seg of graph.uniqueRoads) {
      const a = graph.nodes.get(seg.from);
      const b = graph.nodes.get(seg.to);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1.5) continue;

      const w = seg.width || 12;
      const hdg = Math.atan2(dx, dy);
      const mx = (a.x + b.x) * 0.5;
      const my = (a.y + b.y) * 0.5;
      roadSegs.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y, w, len, hdg, name: seg.name });

      // Asphalt ribbon (PlaneGeometry default +Y -> rotated -PI/2 around X gives -Z = forward; rotateY(-hdg) aligns with road!)
      const rGeo = new THREE.PlaneGeometry(w, len);
      const uv = rGeo.attributes.uv;
      const vRep = Math.max(1, len / 18);
      for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * vRep);
      rGeo.rotateX(-Math.PI / 2);

      const matKey = seg.oneWayDrive ? 'oneWay' : seg.bikeLane ? 'bike' : 'twoWay';
      const rMesh = new THREE.Mesh(rGeo, roadMats[matKey]);
      rMesh.position.set(mx, 0.1, -my);
      rMesh.rotation.y = -hdg;
      rMesh.receiveShadow = true;
      this.worldGroup.add(rMesh);

      // Raised concrete sidewalks flanking both edges
      const swW = 2.8;
      const swLen = Math.max(2, len - 6);
      const swGeo = new THREE.BoxGeometry(swW, 0.22, swLen);
      const rx = Math.cos(hdg);
      const ry = -Math.sin(hdg);
      for (const side of [-1, 1]) {
        const off = w * 0.5 + swW * 0.5;
        const sx = mx + rx * off * side;
        const sy = my + ry * off * side;
        const swMesh = new THREE.Mesh(swGeo, swMat);
        swMesh.position.set(sx, 0.12, -sy);
        swMesh.rotation.y = -hdg;
        swMesh.receiveShadow = true;
        this.worldGroup.add(swMesh);
      }

      // Zebra crosswalks near both ends of longer road segments
      if (len > 22) {
        const cwGeo = new THREE.PlaneGeometry(w * 0.88, 3.2);
        cwGeo.rotateX(-Math.PI / 2);
        const fx = dx / len;
        const fy = dy / len;
        for (const endD of [w * 0.52 + 2.2, len - (w * 0.52 + 2.2)]) {
          const cx = a.x + fx * endD;
          const cy = a.y + fy * endD;
          const cw = new THREE.Mesh(cwGeo, xwalkMat);
          cw.position.set(cx, 0.125, -cy);
          cw.rotation.y = -hdg;
          this.worldGroup.add(cw);
        }
      }

      // Streetlamps, street trees & parked cars spaced neatly along sidewalks
      const fx = dx / len;
      const fy = dy / len;
      const lampStep = 38;
      for (let d = 14; d < len - 14; d += lampStep) {
        const side = Math.floor(d / lampStep) % 2 === 0 ? 1 : -1;
        const off = w * 0.5 + 0.65;
        const lx = a.x + fx * d + rx * off * side;
        const ly = a.y + fy * d + ry * off * side;
        lampTransforms.push({ x: lx, z: -ly, yaw: -hdg + (side > 0 ? Math.PI : 0) });

        // Tree opposite the lamp
        const tOff = w * 0.5 + 2.2;
        const tx = a.x + fx * d - rx * tOff * side;
        const ty = a.y + fy * d - ry * tOff * side;
        treePositions.push({ x: tx, y: ty, conifer: rnd() < 0.42, scale: 0.85 + rnd() * 0.45 });

        // Occasional parked car along quieter streets
        if (w <= 14 && rnd() < 0.32 && d + 8 < len - 16) {
          const pOff = w * 0.5 - 1.35;
          parkedCarTransforms.push({
            x: a.x + fx * (d + 7) + rx * pOff * side,
            z: -(a.y + fy * (d + 7) + ry * pOff * side),
            yaw: -hdg + (side < 0 ? Math.PI : 0)
          });
        }
      }
    }

    // Intersection asphalt pads + green overhead BC street name signs + traffic light poles!
    const signalTransforms = [];
    const seenSignNodes = new Set();
    for (const n of graph.nodes.values()) {
      let maxW = 11;
      for (const ed of n.edgesOut) maxW = Math.max(maxW, ed.width || 11);
      const pad = new THREE.Mesh(new THREE.CircleGeometry(maxW * 0.68, 16), juncMat);
      pad.rotation.x = -Math.PI / 2;
      pad.position.set(n.x, 0.092, -n.y);
      pad.receiveShadow = true;
      this.worldGroup.add(pad);

      // Major intersection (2+ distinct street names): add traffic light & readable green BC street sign!
      if (n.streets.length >= 2 && seenSignNodes.size < 32 && !seenSignNodes.has(n.id)) {
        seenSignNodes.add(n.id);
        const off = maxW * 0.56 + 1.2;
        signalTransforms.push({ x: n.x + off, z: -(n.y + off) });

        // Green street sign blade above corner
        const sTex = createSignTexture(n.streets[0], '#14532d', '#f8fafc', '#bbf7d0');
        const sMesh = new THREE.Mesh(
          new THREE.BoxGeometry(3.8, 0.72, 0.1),
          new THREE.MeshBasicMaterial({ map: sTex })
        );
        sMesh.position.set(n.x + off, 5.4, -(n.y + off));
        this.worldGroup.add(sMesh);
      }
    }

    // 4. Real OSM Extruded 3D Buildings (when streamed live from Overpass!)
    const occupiedCenters = [];
    for (const b of graph.buildings || []) {
      if (!b.pts || b.pts.length < 3) continue;
      // Keep buildings safely off roads
      let tooClose = false;
      for (const s of roadSegs) {
        if (distToSegSq(b.cx, b.cy, s.ax, s.ay, s.bx, s.by) < (s.w * 0.5 + 1.2) ** 2) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      const shape = new THREE.Shape();
      shape.moveTo(b.pts[0][0], b.pts[0][1]);
      for (let i = 1; i < b.pts.length; i++) shape.lineTo(b.pts[i][0], b.pts[i][1]);
      shape.closePath();

      const h = Math.max(4.5, Math.min(68, b.height || 9));
      const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
      // Scale side UVs cleanly in meters (~14m per facade tile) so windows look realistic
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) / 14, uv.getY(i) / 14);
      }
      geo.rotateX(-Math.PI / 2); // Extrusion +Z -> +Y UP, shape +Y -> -Z North!

      const fMat = this.facadeMats[b.style] || this.facadeMats.wood;
      const mesh = new THREE.Mesh(geo, [this.roofMat, fMat]);
      mesh.castShadow = h > 6;
      mesh.receiveShadow = true;
      this.worldGroup.add(mesh);
      occupiedCenters.push({ x: b.cx, y: b.cy, r: 16 });
    }

    // 5. Smart Street-Aligned 3D Storefronts & Mid-Rises (fills in Port Moody avenues immediately at t=0 and along sparse OSM stretches!)
    const awningColors = [0x991b1b, 0x1e40af, 0x166534, 0x92400e, 0x1f2937, 0x0f766e];
    let storefrontIdx = 0;
    let infillCount = 0;
    const isClearLot = (bx, by, halfDiag) => {
      for (const s of roadSegs) {
        const minClear = s.w * 0.5 + 3.2 + halfDiag * 0.65;
        if (distToSegSq(bx, by, s.ax, s.ay, s.bx, s.by) < minClear * minClear) return false;
      }
      for (const w of graph.water || []) {
        if (pointInPoly(bx, by, w.pts)) return false;
      }
      for (const p of graph.parks || []) {
        if (pointInPoly(bx, by, p.pts)) return false;
      }
      for (const oc of occupiedCenters) {
        if ((bx - oc.x) ** 2 + (by - oc.y) ** 2 < (oc.r + halfDiag * 0.72) ** 2) return false;
      }
      return true;
    };

    for (const s of roadSegs) {
      if (infillCount > 420 || s.len < 8) continue;
      const fx = (s.bx - s.ax) / s.len;
      const fy = (s.by - s.ay) / s.len;
      const rx = Math.cos(s.hdg);
      const ry = -Math.sin(s.hdg);

      const isBrewers = /murray/i.test(s.name);
      const isMain = /st johns|clarke|ioco|pinetree|shaughnessy|robson|barnet|guildford/i.test(s.name);

      const startD = s.len >= 32 ? 16 : s.len * 0.5;
      const endD = s.len >= 32 ? s.len - 16 : s.len * 0.51;
      for (let d = startD; d <= endD; d += 20) {
        for (const side of [-1, 1]) {
          if (infillCount > 420) break;
          const bw = 13 + rnd() * 6;
          const bd = 11 + rnd() * 5;
          const off = s.w * 0.5 + 3.4 + bd * 0.5;
          const bx = s.ax + fx * d + rx * off * side;
          const by = s.ay + fy * d + ry * off * side;
          const halfDiag = Math.hypot(bw, bd) * 0.5;
          if (!isClearLot(bx, by, halfDiag)) continue;

          // Height & architectural style tuned to Port Moody neighborhoods!
          const style = isBrewers
            ? (rnd() < 0.7 ? 'brewery' : 'brick')
            : isMain
              ? (rnd() < 0.42 ? 'brick' : rnd() < 0.72 ? 'wood' : 'modern')
              : (rnd() < 0.65 ? 'wood' : 'brick');
          const bh = isBrewers
            ? 7.2 + rnd() * 4.5
            : isMain
              ? (rnd() < 0.25 ? 16 + rnd() * 14 : 8.5 + rnd() * 7.5)
              : 6.5 + rnd() * 5.5;

          const bGeo = new THREE.BoxGeometry(bd, bh, bw);
          // Materials array: +X, -X, +Y(roof), -Y, +Z, -Z
          const fMat = this.facadeMats[style];
          const bMesh = new THREE.Mesh(bGeo, [fMat, fMat, this.roofMat, this.roofMat, fMat, fMat]);
          bMesh.position.set(bx, bh * 0.5, -by);
          bMesh.rotation.y = -s.hdg;
          bMesh.castShadow = true;
          bMesh.receiveShadow = true;
          this.worldGroup.add(bMesh);

          // Rooftop parapet trim
          const cap = new THREE.Mesh(new THREE.BoxGeometry(bd + 0.3, 0.45, bw + 0.3), this.roofMat);
          cap.position.set(bx, bh + 0.22, -by);
          cap.rotation.y = -s.hdg;
          this.worldGroup.add(cap);

          // Street-facing colorful fabric awning right over the ground-floor shopfront!
          if (isMain || isBrewers || rnd() < 0.5) {
            const awnCol = awningColors[Math.floor(rnd() * awningColors.length)];
            const awn = new THREE.Mesh(
              new THREE.BoxGeometry(1.7, 0.24, bw * 0.76),
              new THREE.MeshStandardMaterial({ color: awnCol, roughness: 0.75 })
            );
            const frontOff = off - bd * 0.5 - 0.72;
            awn.position.set(s.ax + fx * d + rx * frontOff * side, 3.35, -(s.ay + fy * d + ry * frontOff * side));
            awn.rotation.y = -s.hdg;
            awn.rotation.z = side > 0 ? 0.28 : -0.28;
            this.worldGroup.add(awn);

            // Real Port Moody storefront signage on featured buildings!
            if ((isBrewers || isMain) && storefrontIdx < PORT_MOODY_STOREFRONTS.length * 2 && rnd() < 0.48) {
              const sf = PORT_MOODY_STOREFRONTS[storefrontIdx % PORT_MOODY_STOREFRONTS.length];
              storefrontIdx++;
              const signTex = createSignTexture(sf.name, sf.bg, sf.fg, '#f8fafc');
              const sign = new THREE.Mesh(
                new THREE.PlaneGeometry(Math.min(bw * 0.72, 9.5), 1.35),
                new THREE.MeshBasicMaterial({ map: signTex })
              );
              const sOff = off - bd * 0.5 - 0.14;
              sign.position.set(s.ax + fx * d + rx * sOff * side, 4.35, -(s.ay + fy * d + ry * sOff * side));
              // Face toward the road!
              sign.rotation.y = -s.hdg + (side > 0 ? -Math.PI / 2 : Math.PI / 2);
              this.worldGroup.add(sign);
            }
          }

          occupiedCenters.push({ x: bx, y: by, r: halfDiag * 0.85 });
          infillCount++;
        }
      }
    }

    // 6. Add lush Pacific Northwest park trees inside Rocky Point Park / Inlet Park
    for (const p of graph.parks || []) {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const pt of p.pts) {
        minX = Math.min(minX, pt[0]); maxX = Math.max(maxX, pt[0]);
        minY = Math.min(minY, pt[1]); maxY = Math.max(maxY, pt[1]);
      }
      for (let i = 0; i < 42; i++) {
        const tx = minX + rnd() * (maxX - minX);
        const ty = minY + rnd() * (maxY - minY);
        if (pointInPoly(tx, ty, p.pts)) {
          treePositions.push({ x: tx, y: ty, conifer: rnd() < 0.72, scale: 1.0 + rnd() * 0.65 });
        }
      }
    }

    // 7. Instanced Trees (Conifers + Broadleaf Maples — super fast on mobile!)
    const conifers = treePositions.filter((t) => t.conifer);
    const maples = treePositions.filter((t) => !t.conifer);
    const dummy = new THREE.Object3D();

    if (conifers.length) {
      const trunkInst = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(0.24, 0.36, 3.6, 6),
        new THREE.MeshStandardMaterial({ color: 0x5c3d28, roughness: 0.95 }),
        conifers.length
      );
      const cone1 = new THREE.InstancedMesh(
        new THREE.ConeGeometry(2.3, 5.2, 7),
        new THREE.MeshStandardMaterial({ color: 0x1b4d32, roughness: 0.88 }),
        conifers.length
      );
      const cone2 = new THREE.InstancedMesh(
        new THREE.ConeGeometry(1.7, 4.4, 7),
        new THREE.MeshStandardMaterial({ color: 0x24633f, roughness: 0.88 }),
        conifers.length
      );
      cone1.castShadow = true;
      conifers.forEach((t, i) => {
        const sc = t.scale;
        dummy.position.set(t.x, 1.8 * sc, -t.y);
        dummy.scale.set(sc, sc, sc);
        dummy.rotation.set(0, i * 1.1, 0);
        dummy.updateMatrix();
        trunkInst.setMatrixAt(i, dummy.matrix);
        dummy.position.set(t.x, 5.2 * sc, -t.y);
        dummy.updateMatrix();
        cone1.setMatrixAt(i, dummy.matrix);
        dummy.position.set(t.x, 7.6 * sc, -t.y);
        dummy.updateMatrix();
        cone2.setMatrixAt(i, dummy.matrix);
      });
      this.worldGroup.add(trunkInst, cone1, cone2);
    }

    if (maples.length) {
      const trunkInst = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(0.18, 0.28, 3.2, 6),
        new THREE.MeshStandardMaterial({ color: 0x6b4c35, roughness: 0.95 }),
        maples.length
      );
      const crownInst = new THREE.InstancedMesh(
        new THREE.DodecahedronGeometry(2.35, 1),
        new THREE.MeshStandardMaterial({ color: 0x3b7d3c, roughness: 0.85 }),
        maples.length
      );
      crownInst.castShadow = true;
      maples.forEach((t, i) => {
        const sc = t.scale;
        dummy.position.set(t.x, 1.6 * sc, -t.y);
        dummy.scale.set(sc, sc, sc);
        dummy.rotation.set(0, i * 0.7, 0);
        dummy.updateMatrix();
        trunkInst.setMatrixAt(i, dummy.matrix);
        dummy.position.set(t.x, 4.6 * sc, -t.y);
        dummy.scale.set(sc * 1.05, sc * 0.88, sc * 1.05);
        dummy.updateMatrix();
        crownInst.setMatrixAt(i, dummy.matrix);
      });
      this.worldGroup.add(trunkInst, crownInst);
    }

    // 8. Instanced Streetlamps
    if (lampTransforms.length) {
      const poleMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5, metalness: 0.6 });
      const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.08, 0.11, 6.4, 6), poleMat, lampTransforms.length);
      const arms = new THREE.InstancedMesh(new THREE.BoxGeometry(1.4, 0.08, 0.08), poleMat, lampTransforms.length);
      const bulbs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.45, 0.14, 0.24), this.lampGlowMat, lampTransforms.length);
      lampTransforms.forEach((lt, i) => {
        dummy.position.set(lt.x, 3.2, lt.z);
        dummy.rotation.set(0, lt.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poles.setMatrixAt(i, dummy.matrix);

        const ox = Math.cos(lt.yaw) * 0.65;
        const oz = -Math.sin(lt.yaw) * 0.65;
        dummy.position.set(lt.x + ox, 6.35, lt.z + oz);
        dummy.updateMatrix();
        arms.setMatrixAt(i, dummy.matrix);

        dummy.position.set(lt.x + ox * 1.85, 6.24, lt.z + oz * 1.85);
        dummy.updateMatrix();
        bulbs.setMatrixAt(i, dummy.matrix);
      });
      this.worldGroup.add(poles, arms, bulbs);
    }

    // 9. Instanced Intersection Traffic Signals
    if (signalTransforms.length) {
      const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.65 });
      const sigPoles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.12, 0.14, 6.2, 6), poleMat, signalTransforms.length);
      const sigBoxes = new THREE.InstancedMesh(new THREE.BoxGeometry(0.38, 1.15, 0.38), new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.4 }), signalTransforms.length);
      const sigGreen = new THREE.InstancedMesh(new THREE.SphereGeometry(0.14, 8, 8), new THREE.MeshBasicMaterial({ color: 0x22c55e }), signalTransforms.length);
      signalTransforms.forEach((st, i) => {
        dummy.scale.set(1, 1, 1);
        dummy.rotation.set(0, 0, 0);
        dummy.position.set(st.x, 3.1, st.z);
        dummy.updateMatrix();
        sigPoles.setMatrixAt(i, dummy.matrix);
        dummy.position.set(st.x, 4.6, st.z);
        dummy.updateMatrix();
        sigBoxes.setMatrixAt(i, dummy.matrix);
        dummy.position.set(st.x, 4.3, st.z + 0.2);
        dummy.updateMatrix();
        sigGreen.setMatrixAt(i, dummy.matrix);
      });
      this.worldGroup.add(sigPoles, sigBoxes, sigGreen);
    }

    // 10. Instanced Parked Cars along neighborhood curbs
    if (parkedCarTransforms.length) {
      const parkedMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.35, metalness: 0.4 });
      const pBodies = new THREE.InstancedMesh(new THREE.BoxGeometry(1.9, 0.72, 4.3), parkedMat, parkedCarTransforms.length);
      const pCabins = new THREE.InstancedMesh(new THREE.BoxGeometry(1.6, 0.56, 2.1), new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.2 }), parkedCarTransforms.length);
      const palette = [0x94a3b8, 0x334155, 0x1d4ed8, 0x991b1b, 0x0f766e, 0xe2e8f0, 0x475569];
      const col = new THREE.Color();
      parkedCarTransforms.forEach((pc, i) => {
        dummy.scale.set(1, 1, 1);
        dummy.rotation.set(0, pc.yaw, 0);
        dummy.position.set(pc.x, 0.56, pc.z);
        dummy.updateMatrix();
        pBodies.setMatrixAt(i, dummy.matrix);
        col.setHex(palette[i % palette.length]);
        pBodies.setColorAt(i, col);

        dummy.position.set(pc.x, 1.16, pc.z);
        dummy.updateMatrix();
        pCabins.setMatrixAt(i, dummy.matrix);
      });
      if (pBodies.instanceColor) pBodies.instanceColor.needsUpdate = true;
      this.worldGroup.add(pBodies, pCabins);
    }
  }

  _syncRouteRibbon() {
    const sim = this.sim;
    const path = sim.session.showArrow && sim.session.target ? sim.getNavRoute() : [];
    const key = path.length ? `${path.length}:${Math.round(path[0].x)}:${Math.round(path[path.length - 1].x)}` : 'none';
    if (key === this.lastRouteKey) return;
    this.lastRouteKey = key;

    this._clearGroup(this.routeGroup);
    if (path.length < 2) return;

    const isPick = sim.session.target && sim.session.target.type === 'pickup';
    const rCol = isPick ? 0x22c55e : 0xf59e0b;
    const mat = new THREE.MeshBasicMaterial({
      color: rCol,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.routeMat = mat;

    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i];
      const b = path[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 0.8) continue;
      const hdg = Math.atan2(dx, dy);
      const geo = new THREE.PlaneGeometry(1.05, len);
      geo.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(geo, mat);
      m.position.set((a.x + b.x) * 0.5, 0.16, -((a.y + b.y) * 0.5));
      m.rotation.y = -hdg;
      this.routeGroup.add(m);
    }
  }

  _syncEntities(dt) {
    const sim = this.sim;
    const p = sim.player;
    const mods = sim.getModsSummary();
    const styleKey = `${sim.veh.style}:${mods.color || sim.veh.col}`;

    if (styleKey !== this.playerStyleKey) {
      if (this.playerMesh) this.dynamicGroup.remove(this.playerMesh);
      this.playerMesh = buildHeroVehicle(sim.veh.style, mods.color || sim.veh.col);
      this.dynamicGroup.add(this.playerMesh);
      this.playerStyleKey = styleKey;
    }

    // Player transform + wheel spin + turn signals / brake lights
    this.playerMesh.position.set(p.x, 0.11, -p.y);
    this.playerMesh.rotation.set(0, -p.heading, -(p.lean || 0) * 0.55);

    const ud = this.playerMesh.userData;
    if (ud && ud.wheels) {
      const spin = (p.speed * dt) / 0.39 * (p.reversing ? -1 : 1);
      for (const wh of ud.wheels) wh.rotation.x -= spin;
    }
    if (ud && ud.leftSigMat) {
      const blinkOn = Math.floor(sim.simTime * 5.2) % 2 === 0;
      const turnDir = p.pendingTurn || (p.activeTurn && p.activeTurn.dir) || (p.laneChanging ? p.laneChanging.dir : null);
      ud.leftSigMat.color.setHex(turnDir === 'left' && blinkOn ? 0xf59e0b : p.braking ? 0xff2222 : 0x7f1d1d);
      ud.rightSigMat.color.setHex(turnDir === 'right' && blinkOn ? 0xf59e0b : p.braking ? 0xff2222 : 0x7f1d1d);
      ud.brakeMat.color.setHex(p.braking || p.reversing ? 0xff2222 : 0x6b1111);
    }

    // NPC Traffic meshes
    while (this.npcMeshes.length < sim.traffic.length) {
      const t = sim.traffic[this.npcMeshes.length];
      const m = buildHeroVehicle(t.isBus ? 'bus' : 'sedan', t.col);
      this.dynamicGroup.add(m);
      this.npcMeshes.push(m);
    }
    while (this.npcMeshes.length > sim.traffic.length) {
      this.dynamicGroup.remove(this.npcMeshes.pop());
    }
    for (let i = 0; i < sim.traffic.length; i++) {
      const t = sim.traffic[i];
      const m = this.npcMeshes[i];
      m.position.set(t.x, 0.11, -t.y);
      m.rotation.set(0, -t.heading, 0);
    }

    // Destination 3D Beacon
    if (sim.session.target) {
      const tgt = sim.session.target;
      const isPick = tgt.type === 'pickup';
      this.beaconGroup.visible = true;
      this.beaconGroup.position.set(tgt.x, 0.1, -tgt.y);
      const pulse = 1 + Math.sin(sim.simTime * 4.5) * 0.15;
      this.beaconGroup.scale.set(pulse, 1, pulse);
      this.beaconMat.color.setHex(isPick ? 0x22c55e : 0xf59e0b);
      this.beaconRingMat.color.setHex(isPick ? 0x4ade80 : 0xfbbf24);
      this.beaconDia.rotation.y += dt * 2.2;
      this.beaconDia.position.y = 6.2 + Math.sin(sim.simTime * 3.5) * 0.6;
    } else {
      this.beaconGroup.visible = false;
    }
  }

  syncFrame(dt) {
    const sim = this.sim;
    if (sim.sheetOpen) return;

    this._syncEntities(dt);
    this._syncRouteRibbon();

    const p = sim.player;
    // Smooth camera heading follow (Bike-NYC ground-level street feel!)
    const yawDiff = angleDiff(p.heading, this.camYaw);
    this.camYaw += yawDiff * Math.min(1, dt * 6.5);

    const fx = Math.sin(this.camYaw);
    const fz = -Math.cos(this.camYaw);

    const speedRatio = Math.min(1, p.speed / Math.max(12, sim.veh.maxSpeed));
    const desiredPos = new THREE.Vector3();
    const desiredLook = new THREE.Vector3();

    if (sim.camMode === 'hood') {
      this.playerMesh.visible = false;
      desiredPos.set(p.x + fx * 0.65, 1.55, -p.y + fz * 0.65);
      desiredLook.set(p.x + fx * 36, 1.45, -p.y + fz * 36);
      this.camera.fov = 66 + speedRatio * 7;
    } else if (sim.camMode === 'aerial') {
      this.playerMesh.visible = true;
      desiredPos.set(p.x - fx * 22, 18.5, -p.y - fz * 22);
      desiredLook.set(p.x + fx * 15, 0.8, -p.y + fz * 15);
      this.camera.fov = 54;
    } else {
      // Iconic Crazy Taxi / Bike-NYC Street-Level Chase Camera!
      this.playerMesh.visible = true;
      const dist = 9.2 + speedRatio * 1.6;
      const height = 3.95 + speedRatio * 0.35;
      desiredPos.set(p.x - fx * dist, height, -p.y - fz * dist);
      desiredLook.set(p.x + fx * 26, 1.75, -p.y + fz * 26);
      this.camera.fov = 58 + speedRatio * 8;
    }
    this.camera.updateProjectionMatrix();

    if (!this.camInited) {
      this.camPos.copy(desiredPos);
      this.camLook.copy(desiredLook);
      this.camInited = true;
    } else {
      const k = Math.min(1, dt * 9.5);
      this.camPos.lerp(desiredPos, k);
      this.camLook.lerp(desiredLook, k);
    }

    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);

    // Keep infinite sky & Coast Mountains centered on player
    this.horizonGroup.position.set(p.x, 0, -p.y);

    // Keep crisp shadow frustum centered around player!
    const isGolden = sim.theme.id === 'golden';
    this.sunLight.position.set(p.x + (isGolden ? -80 : 48), isGolden ? 34 : 78, -p.y - 54);
    this.sunLight.target.position.set(p.x, 0, -p.y);
    this.sunLight.target.updateMatrixWorld();

    this.renderer.render(this.scene, this.camera);
  }

  destroy() {
    window.removeEventListener('resize', this._onResize);
    this._clearGroup(this.worldGroup);
    this._clearGroup(this.dynamicGroup);
    this._clearGroup(this.routeGroup);
    this.renderer.dispose();
    if (this.renderer.domElement && this.renderer.domElement.parentNode) {
      this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
    }
  }
}
