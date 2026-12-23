# StreetWise Live

A moddable, zero-build, zero-API-key **ground-level 3D real-world city driving simulator** inspired by Bike Around NYC — built with **Three.js + OpenStreetMap**, starting in **Port Moody & the Tri-Cities (BC, Canada)** and streaming real OSM roads and 3D buildings for any location on Earth.

**Play Live:** https://reidoutloud.github.io/streetwise-live/

## Highlights
- **True Ground-Level 3D Street World**: Built with Three.js right down at eye level — textured brick, West Coast cedar, industrial brewery, and glass storefronts, colorful awnings, real Port Moody storefront & street signs, raised concrete sidewalks & curbs, crosswalks, double-yellow / one-way / bike lane asphalt markings, Pacific Northwest conifers & maples, streetlamps, traffic signals, Burrard Inlet waterfront, and Coast Mountains skyline.
- **Sculpted 3D Vehicles & Lighting**: Yellow Cab (with checkered trim, `TAXI` topper, spinning wheels, brake lights, and blinking amber turn signals), City Commuter, Urban E-Bike, and TransLink Shuttle across 4 lighting themes (`Pacific Daylight`, `Golden Hour Sunset`, `Rainy PNW Dusk`, `Midnight Neon`) and 3 camera angles (`Chase`, `Hood`, `Aerial`).
- **Live OpenStreetMap Streaming & Drive Anywhere**: Streams real curved OSM road centerlines, real OSM building footprints & heights, one-way rules, parks, water, and neighborhood POIs via Overpass API with multi-mirror failover and `localStorage` caching — plus free Nominatim search to drive anywhere on Earth.
- **Mobile-First Controls**:
  - **Auto-Cruise** & **2-Lane Guard Rails** (follows curved streets automatically)
  - **Swipe Left / Right**: Switch lanes mid-block, or queue an automatic turn at the next intersection (with one-way Do-Not-Enter protection)
  - **Pull Back**: Stop & hold; pull further to reverse
  - **GPS Minimap**: Heading-Up street map with glowing A* route — tap (`⤢ MAP` / `✕ GPS`) to expand/collapse
- **Moddable Core Architecture**: Minimal Core Kernel (`src/core/`) with pluggable vehicles, cities, lighting themes, modes, stackable behavior mods, and a live in-app JSON Mod Injector (`Mods` sheet).

## Run Locally
No build step or API keys required — serve the repository root with any static HTTP server:

```bash
python3 -m http.server 8080
```
