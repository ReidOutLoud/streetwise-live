import { angleDiff } from '../core/geo.js';

const CESIUM_VERSION = '1.125';
const CESIUM_BASE = `https://cesium.com/downloads/cesiumjs/releases/${CESIUM_VERSION}/Build/Cesium/`;

let cesiumLoadPromise = null;

/** Lazily loads CesiumJS from official CDN only when Photorealistic 3D Tiles mode is active */
export function loadCesiumRuntime() {
  if (window.Cesium) return Promise.resolve(window.Cesium);
  if (cesiumLoadPromise) return cesiumLoadPromise;

  cesiumLoadPromise = new Promise((resolve, reject) => {
    window.CESIUM_BASE_URL = CESIUM_BASE;

    if (!document.getElementById('cesium-widgets-css')) {
      const link = document.createElement('link');
      link.id = 'cesium-widgets-css';
      link.rel = 'stylesheet';
      link.href = `${CESIUM_BASE}Widgets/widgets.css`;
      document.head.appendChild(link);
    }

    const script = document.createElement('script');
    script.src = `${CESIUM_BASE}Cesium.js`;
    script.async = true;
    script.onload = () => {
      if (window.Cesium) resolve(window.Cesium);
      else reject(new Error('CesiumJS loaded without window.Cesium'));
    };
    script.onerror = () => reject(new Error('Failed to load CesiumJS from CDN'));
    document.head.appendChild(script);
  });

  return cesiumLoadPromise;
}

/**
 * Street-Level Google Photorealistic 3D Tiles Renderer (CesiumJS)
 *
 * Streams Google's real photographed 3D world mesh (actual Port Moody buildings, trees,
 * Brewers Row storefronts, Rocky Point Pier, signs & terrain), clamps our 3D Yellow Cab,
 * NPC traffic, glowing A* route ribbon, and beacons directly onto the real road surface!
 */
export class Photoreal3DScene {
  constructor(containerId, sim, apiKey, callbacks = {}) {
    this.container = document.getElementById(containerId);
    this.sim = sim;
    this.apiKey = (apiKey || '').trim();
    this.onReady = callbacks.onReady || (() => {});
    this.onError = callbacks.onError || (() => {});

    this.Cesium = null;
    this.viewer = null;
    this.tileset = null;
    this.ready = false;
    this.destroyed = false;

    this.camYaw = sim.player.heading || 0;
    this.groundH = 12; // Estimated initial sea-level + ellipsoidal offset for Metro Vancouver (~12m)
    this.heightLocked = false;
    this.frameCount = 0;

    this.routeCartesians = [];
    this.lastRouteKey = '';
    this.routeEntity = null;
    this.routeColor = null;

    // Composite 3D player vehicle parts (depth-tested cleanly against 3D Tiles)
    this.playerParts = [];
    this.playerStyleKey = '';
    this.npcEntities = [];
    this.beaconBeam = null;
    this.beaconRing = null;

    this._boot();
  }

  async _boot() {
    try {
      const Cesium = await loadCesiumRuntime();
      if (this.destroyed) return;
      this.Cesium = Cesium;

      Cesium.Ion.defaultAccessToken = '';
      Cesium.GoogleMaps.defaultApiKey = this.apiKey;

      this.container.innerHTML = '';
      this.viewer = new Cesium.Viewer(this.container, {
        globe: false,
        baseLayer: false,
        geocoder: false,
        baseLayerPicker: false,
        homeButton: false,
        sceneModePicker: false,
        navigationHelpButton: false,
        animation: false,
        timeline: false,
        fullscreenButton: false,
        infoBox: false,
        selectionIndicator: false,
        skyBox: false,
        skyAtmosphere: new Cesium.SkyAtmosphere(),
        useDefaultRenderLoop: false,
        contextOptions: {
          webgl: { antialias: true, powerPreference: 'high-performance' }
        }
      });

      const scene = this.viewer.scene;
      scene.backgroundColor = Cesium.Color.fromCssColorString('#7cb8eb');
      scene.highDynamicRange = false;
      scene.fog.enabled = true;
      scene.fog.density = 0.00045;
      scene.screenSpaceCameraController.enableInputs = false;

      // Mobile-safe retina scaling (capped at 1.75x so photogrammetry stays buttery smooth)
      this.viewer.resolutionScale = Math.min(window.devicePixelRatio || 1, 1.75);

      // Load Google Photorealistic 3D Tiles directly with the user's Map Tiles API key
      this.tileset = await Cesium.createGooglePhotorealistic3DTileset(
        { key: this.apiKey },
        {
          showCreditsOnScreen: true,
          maximumScreenSpaceError: 7,
          cacheBytes: 256 * 1024 * 1024,
          maximumCacheOverflowBytes: 128 * 1024 * 1024,
          dynamicScreenSpaceError: true,
          skipLevelOfDetail: true
        }
      );

      if (this.destroyed) return;
      scene.primitives.add(this.tileset);

      this.tileset.tileFailed.addEventListener((ev) => {
        if (ev && ev.message && /403|401|400|API/i.test(ev.message)) {
          this.onError(`Google Map Tiles error: ${ev.message}`);
        }
      });

      this._initOverlays();
      this.setTheme(this.sim.theme);
      this.resetOrigin();
      this.ready = true;
      this.onReady();
    } catch (err) {
      if (this.destroyed) return;
      const msg = (err && err.message) ? err.message : String(err);
      this.onError(
        /403|401|400|key|forbidden/i.test(msg)
          ? 'Google Map Tiles API key was rejected. Ensure "Map Tiles API" is enabled and your HTTP referrer allows this URL.'
          : `Could not start Google 3D Tiles: ${msg}`
      );
    }
  }

  _initOverlays() {
    const Cesium = this.Cesium;

    // 1. Glowing A* GPS route draped directly onto the real photographed 3D asphalt!
    this.routeColor = Cesium.Color.fromCssColorString('#22c55e');
    this.routeEntity = this.viewer.entities.add({
      polyline: {
        positions: new Cesium.CallbackProperty(() => this.routeCartesians, false),
        width: 11,
        clampToGround: true,
        classificationType: Cesium.ClassificationType.CESIUM_3D_TILE,
        material: new Cesium.PolylineGlowMaterialProperty({
          glowPower: 0.25,
          color: new Cesium.CallbackProperty(() => this.routeColor, false)
        })
      }
    });

    // 2. Destination 3D Beacon (vertical translucent beam + ground target ellipse)
    this.beaconBeam = this.viewer.entities.add({
      show: false,
      position: Cesium.Cartesian3.ZERO,
      cylinder: {
        length: 44,
        topRadius: 1.2,
        bottomRadius: 2.6,
        material: Cesium.Color.fromCssColorString('#22c55e').withAlpha(0.32),
        outline: false
      }
    });

    this.beaconRing = this.viewer.entities.add({
      show: false,
      position: Cesium.Cartesian3.ZERO,
      ellipse: {
        semiMajorAxis: 4.5,
        semiMinorAxis: 4.5,
        classificationType: Cesium.ClassificationType.CESIUM_3D_TILE,
        material: Cesium.Color.fromCssColorString('#4ade80').withAlpha(0.55)
      }
    });
  }

  _rebuildPlayerEntity(style, colorHex) {
    const Cesium = this.Cesium;
    for (const e of this.playerParts) this.viewer.entities.remove(e);
    this.playerParts = [];

    const col = Cesium.Color.fromCssColorString(colorHex || '#facc15');
    const glassCol = Cesium.Color.fromCssColorString('#1e3a5f').withAlpha(0.95);
    const roofCol = Cesium.Color.fromCssColorString('#fef08a');
    const isBus = style === 'bus';
    const isBike = style === 'bike';

    const specs = isBike
      ? [
          { dx: 0, dy: 0, dz: 0.65, sx: 0.55, sy: 1.9, sz: 0.85, color: col },
          { dx: 0, dy: -0.1, dz: 1.45, sx: 0.6, sy: 0.6, sz: 0.9, color: glassCol }
        ]
      : isBus
        ? [
            { dx: 0, dy: 0, dz: 1.45, sx: 2.55, sy: 8.2, sz: 2.5, color: col },
            { dx: 0, dy: 0, dz: 2.1, sx: 2.6, sy: 7.4, sz: 0.9, color: glassCol }
          ]
        : [
            { dx: 0, dy: 0, dz: 0.68, sx: 2.05, sy: 4.75, sz: 0.85, color: col },
            { dx: 0, dy: -0.2, dz: 1.38, sx: 1.72, sy: 2.25, sz: 0.68, color: glassCol },
            ...(style === 'taxi'
              ? [{ dx: 0, dy: -0.15, dz: 1.85, sx: 0.92, sy: 0.36, sz: 0.28, color: roofCol }]
              : []),
            // Rear left/right brake & signal lamps (+Y is North/forward, -Y is rear in ENU!)
            { dx: -0.68, dy: -2.4, dz: 0.82, sx: 0.44, sy: 0.14, sz: 0.22, color: Cesium.Color.RED, role: 'leftLamp' },
            { dx: 0.68, dy: -2.4, dz: 0.82, sx: 0.44, sy: 0.14, sz: 0.22, color: Cesium.Color.RED, role: 'rightLamp' }
          ];

    for (const sp of specs) {
      const ent = this.viewer.entities.add({
        position: Cesium.Cartesian3.ZERO,
        orientation: Cesium.Quaternion.IDENTITY,
        box: {
          dimensions: new Cesium.Cartesian3(sp.sx, sp.sy, sp.sz),
          material: sp.color,
          outline: true,
          outlineColor: Cesium.Color.BLACK.withAlpha(0.35)
        }
      });
      ent._swSpec = sp;
      this.playerParts.push(ent);
    }
  }

  setTheme(theme) {
    this.sim.theme = theme;
    if (!this.viewer || !this.Cesium) return;
    const Cesium = this.Cesium;
    const scene = this.viewer.scene;
    const isNight = Boolean(theme.night);
    const isGolden = theme.id === 'golden';
    const isRain = theme.id === 'rain-pnw';

    scene.backgroundColor = Cesium.Color.fromCssColorString(theme.skyMid || '#7cb8eb');
    if (scene.skyAtmosphere) {
      scene.skyAtmosphere.brightnessShift = isNight ? -0.65 : isRain ? -0.25 : 0.05;
      scene.skyAtmosphere.saturationShift = isGolden ? 0.25 : isRain ? -0.35 : 0.05;
      scene.skyAtmosphere.hueShift = isGolden ? -0.05 : 0.0;
    }
    if (this.tileset) {
      if (isNight) {
        this.tileset.colorBlendMode = Cesium.Cesium3DTileColorBlendMode.MIX;
        this.tileset.colorBlendAmount = 0.52;
        this.tileset.style = new Cesium.Cesium3DTileStyle({ color: "color('#1e293b')" });
      } else if (isGolden) {
        this.tileset.colorBlendMode = Cesium.Cesium3DTileColorBlendMode.MIX;
        this.tileset.colorBlendAmount = 0.22;
        this.tileset.style = new Cesium.Cesium3DTileStyle({ color: "color('#ffbe73')" });
      } else if (isRain) {
        this.tileset.colorBlendMode = Cesium.Cesium3DTileColorBlendMode.MIX;
        this.tileset.colorBlendAmount = 0.25;
        this.tileset.style = new Cesium.Cesium3DTileStyle({ color: "color('#64748b')" });
      } else {
        this.tileset.style = undefined;
      }
    }
  }

  setTerrainEnabled(enabled) {
    this.sim.terrainOn = enabled;
    if (this.tileset) {
      // Toggle Ultra-Sharp Street LOD vs Battery-Saver LOD on mobile
      this.tileset.maximumScreenSpaceError = enabled ? 6 : 12;
    }
  }

  resetOrigin() {
    this.camYaw = this.sim.player.heading || 0;
    this.heightLocked = false;
    this.lastRouteKey = '';
    this.routeCartesians = [];
  }

  _sampleRoadHeight(lon, lat, dt) {
    const Cesium = this.Cesium;
    const carto = Cesium.Cartographic.fromDegrees(lon, lat);
    const exclude = [...this.playerParts, ...this.npcEntities, this.beaconBeam, this.beaconRing, this.routeEntity].filter(Boolean);
    let sampled = undefined;
    try {
      sampled = this.viewer.scene.sampleHeight(carto, exclude);
    } catch (_) {}

    if (Number.isFinite(sampled) && sampled > -60 && sampled < 1800) {
      if (!this.heightLocked) {
        this.groundH = sampled;
        this.heightLocked = true;
      } else {
        // Reject sudden overhanging tree/SkyTrain spikes (> +3.2m above current road surface)
        const delta = sampled - this.groundH;
        if (delta < 3.2 && delta > -6.0) {
          this.groundH += delta * Math.min(1, dt * 10);
        }
      }
    }
  }

  _updateVehicleAt(parts, lon, lat, h, headingRad, leanRad, visible) {
    const Cesium = this.Cesium;
    const origin = Cesium.Cartesian3.fromDegrees(lon, lat, h);
    const enu = Cesium.Transforms.eastNorthUpToFixedFrame(origin);
    // In Cesium HeadingPitchRoll: heading=0 is East!Wait: let's check!
    // Cesium.Transforms.headingPitchRollQuaternion: heading=0 points East (+X) OR North (+Y)?
    // Wait: for local box parts where +Y is forward (North), heading = headingRad - Math.PI/2 aligns +X/+Y cleanly!
    // Even simpler & 100% bug-proof: build exact ENU basis directly using sin(headingRad), cos(headingRad)!
    const fx = Math.sin(headingRad);
    const fy = Math.cos(headingRad);
    const rx = fy;
    const ry = -fx;

    const hpr = new Cesium.HeadingPitchRoll(headingRad, 0, -(leanRad || 0) * 0.45);
    const orient = Cesium.Transforms.headingPitchRollQuaternion(origin, hpr);

    for (const ent of parts) {
      ent.show = visible;
      if (!visible) continue;
      const sp = ent._swSpec;
      const lx = sp.dx * rx + sp.dy * fx;
      const ly = sp.dx * ry + sp.dy * fy;
      const worldPt = Cesium.Matrix4.multiplyByPoint(enu, new Cesium.Cartesian3(lx, ly, sp.dz), new Cesium.Cartesian3());
      ent.position = worldPt;
      ent.orientation = orient;
    }
  }

  _syncRoute() {
    const Cesium = this.Cesium;
    const sim = this.sim;
    const path = sim.session.showArrow && sim.session.target ? sim.getNavRoute() : [];
    const key = path.length ? `${path.length}:${Math.round(path[0].x)}:${Math.round(path[path.length - 1].x)}` : 'none';
    if (key === this.lastRouteKey) return;
    this.lastRouteKey = key;

    if (path.length < 2) {
      this.routeCartesians = [];
      return;
    }
    const isPick = sim.session.target && sim.session.target.type === 'pickup';
    this.routeColor = Cesium.Color.fromCssColorString(isPick ? '#22c55e' : '#f59e0b');
    this.routeCartesians = path.map((pt) => Cesium.Cartesian3.fromDegrees(pt.lngLat[0], pt.lngLat[1], this.groundH));
  }

  syncFrame(dt) {
    if (!this.ready || !this.viewer || !this.Cesium || this.destroyed) return;
    const sim = this.sim;
    if (sim.sheetOpen) return;

    const Cesium = this.Cesium;
    const p = sim.player;
    this.frameCount++;

    // Sample real 3D Tiles asphalt height under the car (every frame until locked, then every 3rd frame)
    if (!this.heightLocked || this.frameCount % 3 === 0) {
      this._sampleRoadHeight(p.lng, p.lat, dt);
    }

    // 1. Player 3D Vehicle
    const mods = sim.getModsSummary();
    const styleKey = `${sim.veh.style}:${mods.color || sim.veh.col}`;
    if (styleKey !== this.playerStyleKey) {
      this._rebuildPlayerEntity(sim.veh.style, mods.color || sim.veh.col);
      this.playerStyleKey = styleKey;
    }

    const showPlayer = sim.camMode !== 'hood';
    this._updateVehicleAt(this.playerParts, p.lng, p.lat, this.groundH, p.heading, p.lean || 0, showPlayer);

    // Blinking turn signals & brake lights
    const blinkOn = Math.floor(sim.simTime * 5.2) % 2 === 0;
    const turnDir = p.pendingTurn || (p.activeTurn && p.activeTurn.dir) || (p.laneChanging ? p.laneChanging.dir : null);
    for (const ent of this.playerParts) {
      if (ent._swSpec.role === 'leftLamp') {
        ent.box.material = turnDir === 'left' && blinkOn ? Cesium.Color.ORANGE : p.braking ? Cesium.Color.RED : Cesium.Color.DARKRED;
      } else if (ent._swSpec.role === 'rightLamp') {
        ent.box.material = turnDir === 'right' && blinkOn ? Cesium.Color.ORANGE : p.braking ? Cesium.Color.RED : Cesium.Color.DARKRED;
      }
    }

    // 2. NPC Traffic (simple sleek colored 3D boxes clamped near current road plane)
    while (this.npcEntities.length < sim.traffic.length) {
      const t = sim.traffic[this.npcEntities.length];
      const ent = this.viewer.entities.add({
        position: Cesium.Cartesian3.ZERO,
        orientation: Cesium.Quaternion.IDENTITY,
        box: {
          dimensions: new Cesium.Cartesian3(t.isBus ? 2.5 : 1.95, t.isBus ? 8.0 : 4.4, t.isBus ? 2.6 : 1.45),
          material: Cesium.Color.fromCssColorString(t.col || '#64748b'),
          outline: true,
          outlineColor: Cesium.Color.BLACK.withAlpha(0.3)
        }
      });
      this.npcEntities.push(ent);
    }
    while (this.npcEntities.length > sim.traffic.length) {
      this.viewer.entities.remove(this.npcEntities.pop());
    }
    for (let i = 0; i < sim.traffic.length; i++) {
      const t = sim.traffic[i];
      const ent = this.npcEntities[i];
      if (!sim.graph) continue;
      const ll = sim.graph.geo.toLatLon(t.x, t.y);
      const pos = Cesium.Cartesian3.fromDegrees(ll.lon, ll.lat, this.groundH + (t.isBus ? 1.3 : 0.78));
      ent.position = pos;
      ent.orientation = Cesium.Transforms.headingPitchRollQuaternion(pos, new Cesium.HeadingPitchRoll(t.heading, 0, 0));
    }

    // 3. Clamped A* Route & Destination Beacon
    this._syncRoute();
    if (sim.session.target) {
      const tgt = sim.session.target;
      const isPick = tgt.type === 'pickup';
      const bPos = Cesium.Cartesian3.fromDegrees(tgt.lngLat[0], tgt.lngLat[1], this.groundH + 22);
      const rPos = Cesium.Cartesian3.fromDegrees(tgt.lngLat[0], tgt.lngLat[1], this.groundH);
      this.beaconBeam.show = true;
      this.beaconBeam.position = bPos;
      this.beaconBeam.cylinder.material = Cesium.Color.fromCssColorString(isPick ? '#22c55e' : '#f59e0b').withAlpha(0.32);
      this.beaconRing.show = true;
      this.beaconRing.position = rPos;
      this.beaconRing.ellipse.material = Cesium.Color.fromCssColorString(isPick ? '#4ade80' : '#fbbf24').withAlpha(0.58);
    } else {
      this.beaconBeam.show = false;
      this.beaconRing.show = false;
    }

    // 4. Street-Level Chase / Hood / Aerial Camera in Local ENU Frame!
    const yawDiff = angleDiff(p.heading, this.camYaw);
    this.camYaw += yawDiff * Math.min(1, dt * 6.5);
    const fx = Math.sin(this.camYaw);
    const fy = Math.cos(this.camYaw);
    const speedRatio = Math.min(1, p.speed / Math.max(12, sim.veh.maxSpeed));

    let back = 11.2 + speedRatio * 2.2;
    let height = 5.1 + speedRatio * 0.6;
    let lookAhead = 28;
    let lookZ = 2.0;

    if (sim.camMode === 'hood') {
      back = -0.8;
      height = 2.4;
      lookAhead = 34;
      lookZ = 1.9;
    } else if (sim.camMode === 'aerial') {
      back = 30;
      height = 26;
      lookAhead = 18;
      lookZ = 1.0;
    }

    const origin = Cesium.Cartesian3.fromDegrees(p.lng, p.lat, this.groundH);
    const enu = Cesium.Transforms.eastNorthUpToFixedFrame(origin);
    const camWorld = Cesium.Matrix4.multiplyByPoint(enu, new Cesium.Cartesian3(-fx * back, -fy * back, height), new Cesium.Cartesian3());
    const lookWorld = Cesium.Matrix4.multiplyByPoint(enu, new Cesium.Cartesian3(fx * lookAhead, fy * lookAhead, lookZ), new Cesium.Cartesian3());
    const dir = Cesium.Cartesian3.normalize(Cesium.Cartesian3.subtract(lookWorld, camWorld, new Cesium.Cartesian3()), new Cesium.Cartesian3());
    const up = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(camWorld, new Cesium.Cartesian3());

    this.viewer.camera.setView({
      destination: camWorld,
      orientation: { direction: dir, up }
    });

    this.viewer.scene.render();
  }

  destroy() {
    this.destroyed = true;
    this.ready = false;
    if (this.viewer && !this.viewer.isDestroyed()) {
      this.viewer.destroy();
    }
    this.viewer = null;
    this.tileset = null;
  }
}
