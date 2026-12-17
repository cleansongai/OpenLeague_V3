/**
 * Car-vs-car interaction — bumps + demolitions (original implementation).
 *
 * Measured from captures (tools/analyze_carcar.py, 4152 contact events):
 *  - most car-car contacts are SOFT sustained touches (dv ≈ 0) — cars
 *    shadowing/nudging each other; treat as a separation constraint
 *  - hard hits bounce with restitution
 *  - demolition: a supersonic-flagged car touching another demolishes it
 *    (measured victims: 2052-2182 uu/s, all supersonic-flagged)
 */

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (a) => Math.hypot(a[0], a[1], a[2]);

const CONTACT_DIST = 130;  // approx OBB-OBB contact (sphere approximation)

/**
 * Resolve one interaction step between two cars.
 * Returns "demo" | true (bump impulse) | false (nothing happened).
 * pairState: {inTouch: bool} per pair, managed by the caller.
 * demolished cars get {demolished: true, respawnTimer: 3} set by the caller.
 */
export function stepCarPair(a, b, pairState, C) {
  const CC = C.car;
  const dvec = sub(b.pos, a.pos);
  const dist = norm(dvec);
  if (dist > CONTACT_DIST + 10) {
    pairState.inTouch = false;
    return false;
  }
  if (dist < 1e-6) return false;
  const n = [dvec[0] / dist, dvec[1] / dist, dvec[2] / dist]; // a -> b

  // ---- demolition: supersonic car touching the other ----
  const aSS = Math.hypot(...a.vel) >= CC.supersonic_min_speed;
  const bSS = Math.hypot(...b.vel) >= CC.supersonic_min_speed;
  if (aSS || bSS) {
    const vrelN = dot(sub(b.vel, a.vel), n);
    if (Math.abs(vrelN) > 60 || aSS !== bSS) {
      // demolish the non-supersonic car (or both if both supersonic)
      const victims = [];
      if (aSS && bSS) { victims.push(a, b); }
      else if (aSS) victims.push(b);
      else victims.push(a);
      for (const v of victims) {
        v.demolished = true;
        v.respawnTimer = 3; // documented 3 s respawn
        v.vel = [0, 0, 0];
        v.angVel = [0, 0, 0];
      }
      return "demo";
    }
  }

  // ---- bump: momentum exchange along the centre line ----
  const vrelN = dot(sub(b.vel, a.vel), n);
  if (vrelN >= 0) return false;

  // hard hits bounce, gentle nudges just separate (no restitution)
  const e = vrelN < -300 ? (CC.bump_restitution ?? 0.4) : 0;
  const j = -(1 + e) * vrelN / 2; // equal masses: split the correction
  a.vel[0] -= n[0] * j; a.vel[1] -= n[1] * j; a.vel[2] -= n[2] * j;
  b.vel[0] += n[0] * j; b.vel[1] += n[1] * j; b.vel[2] += n[2] * j;
  pairState.inTouch = true;
  return true;
}

/** call every tick for a demolished car; returns true when it respawns */
export function respawnCar(car, dt, spawnPos, spawnYaw) {
  if (!car.demolished) return false;
  car.respawnTimer -= dt;
  if (car.respawnTimer <= 0) {
    car.demolished = false;
    car.pos = [...spawnPos];
    car.vel = [0, 0, 0];
    car.angVel = [0, 0, 0];
    car.rot = [spawnYaw ?? 0, 0, 0];
    car.boost = 33; // RL respawn boost amount (33)
    car.airTime = 0;
    car.dodged = false;
    car.flipTimer = 0;
    car.jumpHold = 0;
    car.surfaceN = [0, 0, 1];
    return true;
  }
  return false;
}
