/** Monotone cubic (Fritsch–Carlson): smooth, but never overshoots the observed values. */
export function monotonePath(px: number[], py: number[]): string {
  const n = px.length;
  if (n === 0) return "";
  if (n === 1) return `M${px[0]},${py[0]}`;
  const dx: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) { dx[i] = px[i + 1] - px[i]; m[i] = (py[i + 1] - py[i]) / dx[i]; }
  const t: number[] = [m[0]];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  t[n - 1] = m[n - 2];
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
    const a = t[i] / m[i], b = t[i + 1] / m[i], s = a * a + b * b;
    if (s > 9) { const k = 3 / Math.sqrt(s); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
  }
  let d = `M${px[0].toFixed(1)},${py[0].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += `C${(px[i] + h).toFixed(1)},${(py[i] + h * t[i]).toFixed(1)} ${(px[i + 1] - h).toFixed(1)},${(py[i + 1] - h * t[i + 1]).toFixed(1)} ${px[i + 1].toFixed(1)},${py[i + 1].toFixed(1)}`;
  }
  return d;
}
