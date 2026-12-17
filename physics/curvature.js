/**
 * Steering curvature k(v) — full-lock turning curvature by speed.
 * Table from the public RLBot documentation; scale calibrated from captures.
 */
export function curvature(speed, C) {
  const table = C.car.curvature_table;
  const scale = C.car.curvature_scale ?? 1;
  const v = Math.abs(speed);
  if (v <= table[0][0]) return table[0][1] * scale;
  for (let i = 1; i < table.length; i++) {
    if (v <= table[i][0]) {
      const [v0, k0] = table[i - 1];
      const [v1, k1] = table[i];
      const f = (v - v0) / (v1 - v0);
      return (k0 + f * (k1 - k0)) * scale;
    }
  }
  return table[table.length - 1][1] * scale;
}
