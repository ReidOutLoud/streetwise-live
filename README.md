# StreetWise Live

A moddable, zero-build, zero-API-key **3D real-world city driving simulator** designed to help you learn real streets, landmarks, and turns — starting in **Port Moody & the Tri-Cities (BC, Canada)** and streaming real OpenStreetMap roads for any location on Earth.

**Play Live:** https://reidoutloud.github.io/streetwise-live/

## Highlights
- **Real 3D Maps & Aerial Satellite Hybrid**: Powered by [MapLibre GL JS](https://maplibre.org/), [OpenFreeMap](https://openfreemap.org/) 3D buildings, Esri World Imagery (`Satellite 3D Hybrid`), and toggleable AWS Terrarium 3D terrain.
- **Custom Three.js 3D Entities**: Real-world WGS-84 synchronized 3D vehicles (Yellow Cab, City Commuter, Urban E-Bike, TransLink Shuttle), NPC traffic, headlights/turn signals, glowing A* best-route ribbon, and 3D pickup/drop-off beacons.
- **Live OpenStreetMap Streaming & Drive Anywhere**: Streams real curved OSM road centerlines, authentic one-way rules, bike lanes, and neighborhood POIs via Overpass API with multi-mirror failover and `localStorage` caching, plus free Nominatim search to drive anywhere on Earth.
- **Mobile-First Controls**:
  - **Auto-Cruise** & **2-Lane Guard Rails** (follows curved streets automatically)
  - **Swipe Left / Right**: Switch lanes mid-block, or queue an automatic turn at the next intersection (with one-way Do-Not-Enter protection)
  - **Pull Back**: Stop & hold; pull further to reverse
  - **GPS Minimap**: Heading-Up street map with glowing route — tap (`⤢ MAP` / `✕ GPS`) to expand/collapse
- **Moddable Core Architecture**: Minimal Core Kernel (`src/core/`) with pluggable vehicles, cities, themes, modes, stackable behavior mods, and a live in-app JSON Mod Injector (`Mods` sheet).

## Run Locally
No build step or API keys required — serve the repository root with any static HTTP server:

```bash
python3 -m http.server 8080
```
