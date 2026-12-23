/**
 * WGS-84 Geodetic <-> Local Tangent Plane (meters) Projection Utilities
 *
 * Local coordinate convention (matches MapLibre bearing & right-handed driving math):
 *  - +X = East (meters)
 *  - +Y = North (meters)
 *  - headingRad = clockwise radians from North (0 = North, +PI/2 = East, PI = South, -PI/2 = West)
 *  - forward vector in (X, Y): (sin(headingRad), cos(headingRad))
 *  - right-hand vector in (X, Y): (cos(headingRad), -sin(headingRad))
 */
export const METERS_PER_DEG_LAT = 111320;

export function createGeoFrame(originLat, originLon) {
  const cosLat = Math.cos((originLat * Math.PI) / 180);
  const mPerDegLon = METERS_PER_DEG_LAT * cosLat;
  return {
    originLat,
    originLon,
    cosLat,
    toLocal(lat, lon) {
      return {
        x: (lon - originLon) * mPerDegLon,
        y: (lat - originLat) * METERS_PER_DEG_LAT
      };
    },
    toLngLat(x, y) {
      return [
        originLon + x / mPerDegLon,
        originLat + y / METERS_PER_DEG_LAT
      ];
    }
  };
}

export function angleDiff(target, current) {
  let d = target - current;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function headingToBearingDeg(headingRad) {
  const deg = (headingRad * 180) / Math.PI;
  return ((deg % 360) + 360) % 360;
}

export function headingToCardinal(headingRad) {
  const deg = headingToBearingDeg(headingRad);
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(deg / 45) % 8];
}
