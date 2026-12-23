import * as THREE from 'three';
import { angleDiff, headingToBearingDeg } from '../core/geo.js';

const TERRARIUM_TILES = ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'];
const ESRI_SATELLITE_TILES = ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'];

/**
 * Builds a contoured 3D vehicle mesh facing -Z (North = heading 0), centered on ground Y=0.
 * Includes headlights, brake taillights, blinking amber turn signals, cabin glass, and wheels.
 */
function buildVehicleMesh(style, colorHex) {
  const root = new THREE.Group();
  const bodyCol = new THREE.Color(colorHex || '#facc15');
  const bodyMat = new THREE.MeshStandardMaterial({ color: bodyCol, roughness: 0.35, metalness: 0.25 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.15, metalness: 0.65 });
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xdbeafe, roughness: 0.2, metalness: 0.8 });

  if (style === 'bike') {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.7, 1.9), bodyMat);
    frame.position.set(0, 0.65, 0);
    root.add(frame);
    const rider = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.9, 0.55), glassMat);
    rider.position.set(0, 1.4, 0.1);
    root.add(rider);
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 10), chromeMat);
    helmet.position.set(0, 2.02, 0.05);
    root.add(helmet);
    root.userData = { bodyMat, leftSigMat: null, rightSigMat: null, brakeMat: null };
    return root;
  }

  const isBus = style === 'bus';
  const w = isBus ? 2.5 : 2.05;
  const l = isBus ? 8.2 : 4.7;
  const h = isBus ? 2.6 : 0.86;

  // Lower chassis
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), bodyMat);
  body.position.set(0, 0.32 + h * 0.5, 0);
  root.add(body);

  // Wheels
  const wheelGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.32, 12);
  wheelGeo.rotateZ(Math.PI / 2);
  const wzs = isBus ? [-2.7, 2.7] : [-1.45, 1.45];
  for (const wz of wzs) {
    for (const wx of [-w * 0.48, w * 0.48]) {
      const wh = new THREE.Mesh(wheelGeo, wheelMat);
      wh.position.set(wx, 0.38, wz);
      root.add(wh);
    }
  }

  // Greenhouse cabin (sedan / taxi) or panoramic windows (bus)
  if (!isBus) {
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(w * 0.82, 0.68, l * 0.48), glassMat);
    cabin.position.set(0, 0.32 + h + 0.32, 0.25);
    root.add(cabin);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(w * 0.78, 0.1, l * 0.44), bodyMat);
    roof.position.set(0, 0.32 + h + 0.66, 0.25);
    root.add(roof);

    if (style === 'taxi') {
      const domeMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
      const dome = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.28, 0.36), domeMat);
      dome.position.set(0, 0.32 + h + 0.84, 0.2);
      root.add(dome);
    }
  } else {
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(w + 0.06, 0.95, l * 0.88), glassMat);
    stripe.position.set(0, 1.9, 0);
    root.add(stripe);
  }

  // Headlights (-Z = front!)
  const hlMat = new THREE.MeshBasicMaterial({ color: 0xfef9c3 });
  for (const hx of [-w * 0.34, w * 0.34]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.12), hlMat);
    hl.position.set(hx, 0.72, -l * 0.5 - 0.02);
    root.add(hl);
  }

  // Rear bumper + brake lights + independent left/right turn signal lamps (+Z = rear!)
  const bumper = new THREE.Mesh(new THREE.BoxGeometry(w * 0.96, 0.22, 0.18), chromeMat);
  bumper.position.set(0, 0.42, l * 0.5 + 0.04);
  root.add(bumper);

  const brakeMat = new THREE.MeshBasicMaterial({ color: 0xdc2626 });
  const leftSigMat = new THREE.MeshBasicMaterial({ color: 0xdc2626 });
  const rightSigMat = new THREE.MeshBasicMaterial({ color: 0xdc2626 });

  const leftLamp = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.1), leftSigMat);
  leftLamp.position.set(-w * 0.35, 0.78, l * 0.5 + 0.04);
  root.add(leftLamp);

  const rightLamp = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.1), rightSigMat);
  rightLamp.position.set(w * 0.35, 0.78, l * 0.5 + 0.04);
  root.add(rightLamp);

  const centerBrake = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.12, 0.08), brakeMat);
  centerBrake.position.set(0, isBus ? 2.75 : 1.24, l * 0.5 + 0.03);
  root.add(centerBrake);

  root.userData = { bodyMat, leftSigMat, rightSigMat, brakeMat };
  return root;
}

/**
 * Real WebGL MapLibre GL + Three.js 3D Scene Controller
 */
export class MapLibre3DScene {
  constructor(containerId, sim) {
    this.containerId = containerId;
    this.sim = sim;
    this.map = null;
    this.ready = false;
    this.styleLoaded = false;

    this.originMerc = null;
    this.meterScale = 1;
    this.threeScene = null;
    this.threeCamera = null;
    this.threeRenderer = null;

    this.playerMesh = null;
    this.playerStyleKey = '';
    this.npcMeshes = [];
    this.beaconGroup = null;
    this.beaconMat = null;
    this.beaconRingMat = null;

    this.smoothBearing = sim.city.spawnHeadingDeg || 0;
    this.lastRouteJson = '';
    this.lastOneWayId = '';

    this._initMap();
  }

  _initMap() {
    if (typeof window.maplibregl === 'undefined') {
      console.error('MapLibre GL JS failed to load.');
      return;
    }

    const c = this.sim.city;
    this.map = new window.maplibregl.Map({
      container: this.containerId,
      style: this.sim.theme.styleUrl,
      center: [c.spawnLon, c.spawnLat],
      zoom: 17.8,
      pitch: 66,
      bearing: c.spawnHeadingDeg || 0,
      maxPitch: 82,
      antialias: true,
      interactive: false, // Driven directly by StreetWise driving camera!
      attributionControl: false
    });

    this.map.on('style.load', () => {
      this.styleLoaded = true;
      this._setupWorldLayers();
      this.ready = true;
    });

    this.map.on('error', (e) => {
      // Non-fatal tile errors shouldn't crash driving
      if (e && e.error) console.warn('[MapLibre]', e.error.message || e.error);
    });
  }

  setTheme(theme) {
    const prevUrl = this.sim.theme ? this.sim.theme.styleUrl : '';
    this.sim.theme = theme;
    if (!this.map) return;
    if (this.styleLoaded && prevUrl === theme.styleUrl) {
      // Fast in-place theme update (< 2ms, zero WebGL teardown or tile reload!)
      this._applyThemeVisuals(theme);
      return;
    }
    this.styleLoaded = false;
    this.lastRouteJson = '';
    this.lastOneWayId = '';
    this.map.setStyle(theme.styleUrl);
  }

  _applyThemeVisuals(theme) {
    const map = this.map;
    if (!map || !this.styleLoaded) return;
    try { if (map.setSky && theme.sky) map.setSky(theme.sky); } catch (_) {}
    try {
      if (map.getLayer('sw-satellite-layer')) {
        map.setLayoutProperty('sw-satellite-layer', 'visibility', theme.satellite ? 'visible' : 'none');
      }
      const layers = map.getStyle().layers || [];
      for (const l of layers) {
        if (l.type === 'fill-extrusion') {
          map.setPaintProperty(l.id, 'fill-extrusion-color', theme.buildingColor);
          map.setPaintProperty(l.id, 'fill-extrusion-opacity', theme.buildingOpacity);
        }
      }
    } catch (_) {}
    map.triggerRepaint();
  }

  _registerArrowSprite(map, id, fillColor) {
    if (map.hasImage(id)) return;
    const size = 24;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const g = c.getContext('2d');
    g.fillStyle = fillColor;
    g.strokeStyle = 'rgba(15, 23, 42, 0.85)';
    g.lineWidth = 2.2;
    g.beginPath();
    g.moveTo(4, 5);
    g.lineTo(20, 12);
    g.lineTo(4, 19);
    g.lineTo(8, 12);
    g.closePath();
    g.fill();
    g.stroke();
    const imgData = g.getImageData(0, 0, size, size);
    map.addImage(id, { width: size, height: size, data: imgData.data }, { pixelRatio: 2 });
  }

  setTerrainEnabled(enabled) {
    this.sim.terrainOn = enabled;
    if (!this.map || !this.styleLoaded) return;
    try {
      if (enabled && this.map.getSource('sw-dem')) {
        this.map.setTerrain({ source: 'sw-dem', exaggeration: 1.15 });
      } else {
        this.map.setTerrain(null);
      }
    } catch (_) {}
  }

  resetOrigin() {
    if (!this.sim.graph || typeof window.maplibregl === 'undefined') return;
    this.originMerc = window.maplibregl.MercatorCoordinate.fromLngLat(
      [this.sim.graph.geo.originLon, this.sim.graph.geo.originLat],
      0
    );
    this.meterScale = this.originMerc.meterInMercatorCoordinateUnits();
    this.smoothBearing = headingToBearingDeg(this.sim.player.heading);
    this.lastRouteJson = '';
    this.lastOneWayId = '';
  }

  _setupWorldLayers() {
    const map = this.map;
    const theme = this.sim.theme;
    this.resetOrigin();

    this._registerArrowSprite(map, 'sw-arrow-white', '#ffffff');
    this._registerArrowSprite(map, 'sw-arrow-sky', '#7dd3fc');

    // 1. Atmospheric Sky & Horizon Fog
    try {
      if (map.setSky && theme.sky) map.setSky(theme.sky);
    } catch (_) {}

    // 2. Real 3D Terrain / Hills source (enabled on demand via Mods -> 3D Hills)
    try {
      if (!map.getSource('sw-dem')) {
        map.addSource('sw-dem', {
          type: 'raster-dem',
          tiles: TERRARIUM_TILES,
          tileSize: 256,
          encoding: 'terrarium',
          maxzoom: 14
        });
      }
      if (this.sim.terrainOn) {
        map.setTerrain({ source: 'sw-dem', exaggeration: 1.15 });
      }
    } catch (_) {}

    // 3. Satellite 3D Hybrid Layer (Esri World Imagery — toggled cleanly in-place!)
    try {
      if (!map.getSource('sw-satellite')) {
        map.addSource('sw-satellite', {
          type: 'raster',
          tiles: ESRI_SATELLITE_TILES,
          tileSize: 256,
          maxzoom: 19
        });
      }
      if (!map.getLayer('sw-satellite-layer')) {
        const layers = map.getStyle().layers || [];
        const firstLabelOr3D = layers.find((l) => l.type === 'symbol' || l.type === 'fill-extrusion' || (l.id && l.id.includes('road')));
        map.addLayer(
          {
            id: 'sw-satellite-layer',
            type: 'raster',
            source: 'sw-satellite',
            layout: { visibility: theme.satellite ? 'visible' : 'none' },
            paint: { 'raster-opacity': 0.92 }
          },
          firstLabelOr3D ? firstLabelOr3D.id : undefined
        );
      }
    } catch (_) {}

    // 4. Enhance / Ensure Real 3D Extruded OSM Buildings
    try {
      const layers = map.getStyle().layers || [];
      let has3D = false;
      for (const l of layers) {
        if (l.type === 'fill-extrusion') {
          has3D = true;
          map.setPaintProperty(l.id, 'fill-extrusion-color', theme.buildingColor);
          map.setPaintProperty(l.id, 'fill-extrusion-opacity', theme.buildingOpacity);
        }
      }
      if (!has3D && map.getSource('openmaptiles')) {
        const labelLayer = layers.find((l) => l.type === 'symbol' && l.layout && l.layout['text-field']);
        map.addLayer(
          {
            id: 'sw-buildings-3d',
            source: 'openmaptiles',
            'source-layer': 'building',
            type: 'fill-extrusion',
            minzoom: 14,
            paint: {
              'fill-extrusion-color': theme.buildingColor,
              'fill-extrusion-height': ['coalesce', ['get', 'render_height'], ['get', 'height'], 9],
              'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
              'fill-extrusion-opacity': theme.buildingOpacity
            }
          },
          labelLayer ? labelLayer.id : undefined
        );
      }
    } catch (_) {}

    // 5. Real OSM One-Way Pavement Arrows GeoJSON Layer (uses canvas sprite — zero font 404s!)
    if (!map.getSource('sw-oneways')) {
      map.addSource('sw-oneways', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'sw-oneway-arrows',
        type: 'symbol',
        source: 'sw-oneways',
        minzoom: 15,
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 48,
          'icon-image': theme.night ? 'sw-arrow-sky' : 'sw-arrow-white',
          'icon-size': 0.95,
          'icon-rotation-alignment': 'map',
          'icon-keep-upright': false,
          'icon-allow-overlap': true
        }
      });
    }

    // 6. Glowing Live Best A* Route Ribbon on Real Streets!
    if (!map.getSource('sw-route')) {
      map.addSource('sw-route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'sw-route-glow',
        type: 'line',
        source: 'sw-route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#22c55e', 'line-width': 18, 'line-opacity': 0.34, 'line-blur': 6 }
      });
      map.addLayer({
        id: 'sw-route-core',
        type: 'line',
        source: 'sw-route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#4ade80', 'line-width': 7.5, 'line-opacity': 0.94 }
      });
      map.addLayer({
        id: 'sw-route-arrows',
        type: 'symbol',
        source: 'sw-route',
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 42,
          'icon-image': 'sw-arrow-white',
          'icon-size': 0.85,
          'icon-rotation-alignment': 'map',
          'icon-keep-upright': false,
          'icon-allow-overlap': true
        }
      });
    }

    // 7. Custom Three.js 3D Layer (Player Vehicle, NPC Traffic, Pickup/Dropoff Beacon!)
    if (!map.getLayer('sw-3d-entities')) {
      map.addLayer(this._createThreeLayer());
    }
  }

  _createThreeLayer() {
    const self = this;
    return {
      id: 'sw-3d-entities',
      type: 'custom',
      renderingMode: '3d',
      onAdd(map, gl) {
        self.threeScene = new THREE.Scene();
        self.threeCamera = new THREE.Camera();

        const hemi = new THREE.HemisphereLight(0xffffff, 0x334155, 1.35);
        self.threeScene.add(hemi);
        const sun = new THREE.DirectionalLight(0xfff7ed, 1.45);
        sun.position.set(120, 220, 90);
        self.threeScene.add(sun);

        // Glowing 3D Pickup / Dropoff Beacon Column + Ground Ring
        self.beaconGroup = new THREE.Group();
        self.beaconMat = new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.34, depthWrite: false, side: THREE.DoubleSide });
        const colMesh = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 4.6, 46, 18, 1, true), self.beaconMat);
        colMesh.position.y = 23;
        self.beaconGroup.add(colMesh);

        self.beaconRingMat = new THREE.MeshBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.85, side: THREE.DoubleSide });
        const ringMesh = new THREE.Mesh(new THREE.RingGeometry(4.2, 6.2, 24), self.beaconRingMat);
        ringMesh.rotation.x = -Math.PI / 2;
        ringMesh.position.y = 0.45;
        self.beaconGroup.add(ringMesh);
        self.threeScene.add(self.beaconGroup);

        self.playerMesh = null;
        self.playerStyleKey = '';
        self.npcMeshes = [];

        self.threeRenderer = new THREE.WebGLRenderer({
          canvas: map.getCanvas(),
          context: gl,
          antialias: true
        });
        self.threeRenderer.autoClear = false;
      },
      render(gl, args) {
        if (!self.threeRenderer || !self.originMerc || !self.sim.graph) return;
        const matrix = args && args.defaultProjectionData ? args.defaultProjectionData.mainMatrix : args;
        if (!matrix) return;

        self._syncThreeEntities();

        const rotX = new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(1, 0, 0), Math.PI / 2);
        const l = new THREE.Matrix4()
          .makeTranslation(self.originMerc.x, self.originMerc.y, self.originMerc.z)
          .scale(new THREE.Vector3(self.meterScale, -self.meterScale, self.meterScale))
          .multiply(rotX);

        self.threeCamera.projectionMatrix = new THREE.Matrix4().fromArray(matrix).multiply(l);
        self.threeRenderer.resetState();
        self.threeRenderer.render(self.threeScene, self.threeCamera);
      }
    };
  }

  _getElev(lng, lat) {
    if (!this.sim.terrainOn || !this.map || !this.map.queryTerrainElevation) return 0;
    try {
      const e = this.map.queryTerrainElevation([lng, lat], { exaggerated: true });
      return Number.isFinite(e) ? e : 0;
    } catch (_) {
      return 0;
    }
  }

  _syncThreeEntities() {
    const sim = this.sim;
    const mods = sim.getModsSummary();
    const pColor = mods.color || sim.veh.col;
    const styleKey = `${sim.veh.style}|${pColor}`;

    if (this.playerStyleKey !== styleKey) {
      if (this.playerMesh) this.threeScene.remove(this.playerMesh);
      this.playerMesh = buildVehicleMesh(sim.veh.style, pColor);
      this.threeScene.add(this.playerMesh);
      this.playerStyleKey = styleKey;
    }

    if (this.playerMesh) {
      this.playerMesh.visible = sim.camMode !== 'hood';
      const pElev = this._getElev(sim.player.lng, sim.player.lat);
      this.playerMesh.position.set(sim.player.x, pElev + 0.12, -sim.player.y);
      this.playerMesh.rotation.set(0, -sim.player.heading, -sim.player.lean);
      this.playerMesh.scale.setScalar(1.22);

      const ud = this.playerMesh.userData;
      if (ud && ud.leftSigMat && ud.rightSigMat && ud.brakeMat) {
        const blinkOn = Boolean(sim.player.pendingTurn || sim.player.activeTurn) && Math.floor(sim.simTime * 6) % 2 === 0;
        const sigDir = sim.player.pendingTurn || (sim.player.activeTurn ? sim.player.activeTurn.dir : null);
        const brakeCol = sim.player.braking || sim.player.drifting ? 0xff2222 : 0x991b1b;
        ud.brakeMat.color.setHex(brakeCol);
        ud.leftSigMat.color.setHex(blinkOn && sigDir === 'left' ? 0xfbbf24 : brakeCol);
        ud.rightSigMat.color.setHex(blinkOn && sigDir === 'right' ? 0xfbbf24 : brakeCol);
      }
    }

    while (this.npcMeshes.length < sim.traffic.length) {
      const cObj = sim.traffic[this.npcMeshes.length];
      const mesh = buildVehicleMesh('sedan', cObj.col);
      mesh.scale.setScalar(1.12);
      this.threeScene.add(mesh);
      this.npcMeshes.push(mesh);
    }
    for (let i = 0; i < this.npcMeshes.length; i++) {
      const mesh = this.npcMeshes[i];
      if (i >= sim.traffic.length) {
        mesh.visible = false;
        continue;
      }
      const car = sim.traffic[i];
      const dist = Math.hypot(car.x - sim.player.x, car.y - sim.player.y);
      mesh.visible = dist < 320;
      if (mesh.visible) {
        const cElev = this._getElev(car.lng, car.lat);
        mesh.position.set(car.x, cElev + 0.12, -car.y);
        mesh.rotation.set(0, -car.h, 0);
      }
    }

    if (this.beaconGroup) {
      const tgt = sim.session.target;
      this.beaconGroup.visible = Boolean(tgt);
      if (tgt) {
        const tElev = this._getElev(tgt.lngLat[0], tgt.lngLat[1]);
        this.beaconGroup.position.set(tgt.x, tElev + 0.1, -tgt.y);
        const pulse = 1 + Math.sin(sim.simTime * 5) * 0.15;
        this.beaconGroup.scale.set(pulse, 1, pulse);
        const isPick = tgt.type === 'pickup';
        const isDrop = tgt.type === 'dropoff';
        this.beaconMat.color.setHex(isPick ? 0x22c55e : isDrop ? 0xf59e0b : 0x38bdf8);
        this.beaconRingMat.color.setHex(isPick ? 0x4ade80 : isDrop ? 0xfbbf24 : 0x7dd3fc);
      }
    }
  }

  /** Syncs MapLibre camera + live GeoJSON route + one-way arrows */
  syncFrame(dt) {
    if (!this.map || !this.sim.graph) return;
    const sim = this.sim;
    // Pause heavy WebGL camera updates while Mods sheet is open so UI taps respond instantaneously!
    if (sim.sheetOpen) return;

    const targetBearing = headingToBearingDeg(sim.player.heading);
    const diffDeg = ((targetBearing - this.smoothBearing + 540) % 360) - 180;
    this.smoothBearing = (this.smoothBearing + diffDeg * Math.min(1, dt * 8.5) + 360) % 360;

    const fx = Math.sin(sim.player.heading);
    const fy = Math.cos(sim.player.heading);
    const sf = Math.min(1, sim.player.speed / 30);

    let lookAheadM = 28 + sf * 18;
    let zoom = 18.0 - sf * 0.45;
    let pitch = 68;
    if (sim.camMode === 'hood') {
      lookAheadM = 40;
      zoom = 18.6 - sf * 0.3;
      pitch = 78;
    } else if (sim.camMode === 'aerial') {
      lookAheadM = 16;
      zoom = 16.4;
      pitch = 30;
    }

    const [camLng, camLat] = sim.graph.geo.toLngLat(sim.player.x + fx * lookAheadM, sim.player.y + fy * lookAheadM);

    try {
      this.map.jumpTo({
        center: [camLng, camLat],
        zoom,
        bearing: this.smoothBearing,
        pitch
      });
    } catch (_) {}

    if (!this.styleLoaded) return;

    const owId = `${sim.graph.id}|${sim.graph.source}`;
    if (this.lastOneWayId !== owId && this.map.getSource('sw-oneways')) {
      this.lastOneWayId = owId;
      this.map.getSource('sw-oneways').setData(sim.graph.toOneWayGeoJSON());
    }

    if (this.map.getSource('sw-route')) {
      const route = sim.getNavRoute();
      const coords = route.length >= 2 ? route.map((p) => p.lngLat) : [];
      const routeKey = coords.length ? `${coords.length}|${coords[0][0].toFixed(4)},${coords[0][1].toFixed(4)}|${coords[coords.length - 1][0].toFixed(4)}` : 'empty';
      if (this.lastRouteJson !== routeKey) {
        this.lastRouteJson = routeKey;
        const fc = coords.length >= 2
          ? { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'LineString', coordinates: coords } }] }
          : { type: 'FeatureCollection', features: [] };
        this.map.getSource('sw-route').setData(fc);

        const isPick = sim.session.target && sim.session.target.type === 'pickup';
        const isDrop = sim.session.target && sim.session.target.type === 'dropoff';
        this.map.setPaintProperty('sw-route-glow', 'line-color', isPick ? '#22c55e' : isDrop ? '#f59e0b' : '#38bdf8');
        this.map.setPaintProperty('sw-route-core', 'line-color', isPick ? '#4ade80' : isDrop ? '#fbbf24' : '#7dd3fc');
      }
    }
  }
}
