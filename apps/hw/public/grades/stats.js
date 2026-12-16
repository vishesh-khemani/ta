// Summary statistics for the grades table. Blank values (null) are left out:
// a student with no graded work in a group doesn't count toward its stats.

export function summarize(values) {
  const xs = values.filter(v => v != null && Number.isFinite(v)).sort((a, b) => a - b);
  const n = xs.length;
  if (n === 0) return { n: 0, mean: null, median: null, sd: null, min: null, max: null };
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const median = n % 2 ? xs[(n - 1) / 2] : (xs[n / 2 - 1] + xs[n / 2]) / 2;
  // The class is the whole population, not a sample of one.
  const sd = Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / n);
  return { n, mean, median, sd, min: xs[0], max: xs[n - 1] };
}

// GPA bands for the distribution chart. 0.0 and 4.0 stand alone; the bands
// between follow the GPA scale's 0.7 floor and then each half point.
export const GPA_BINS = [
  { label: '0.0', lo: 0, hi: 0 },
  { label: '0.7–0.9', lo: 0.7, hi: 0.9 },
  { label: '1.0–1.4', lo: 1.0, hi: 1.4 },
  { label: '1.5–1.9', lo: 1.5, hi: 1.9 },
  { label: '2.0–2.4', lo: 2.0, hi: 2.4 },
  { label: '2.5–2.9', lo: 2.5, hi: 2.9 },
  { label: '3.0–3.4', lo: 3.0, hi: 3.4 },
  { label: '3.5–3.9', lo: 3.5, hi: 3.9 },
  { label: '4.0', lo: 4.0, hi: 4.0 },
];

// gpas are already rounded to 0.1. Returns [{ ...bin, count }].
export function binGpas(gpas) {
  const bins = GPA_BINS.map(b => ({ ...b, count: 0 }));
  for (const g of gpas) {
    if (g == null) continue;
    // Compare in tenths so 1.4 + floating point noise lands in 1.0–1.4.
    const tenths = Math.round(g * 10);
    const bin = bins.find(b => tenths >= Math.round(b.lo * 10) && tenths <= Math.round(b.hi * 10));
    if (bin) bin.count++;
  }
  return bins;
}

// A round axis maximum at or above `max`, with up to 4 steps of 1, 2 or 5 × 10^k.
export function niceAxis(max) {
  if (!(max > 0)) return { max: 1, step: 1 };
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map(m => m * pow).find(s => s >= raw);
  const niceStep = Math.max(1, step); // counts are whole numbers
  return { max: Math.ceil(max / niceStep) * niceStep, step: niceStep };
}

// The value below which a share p of the values fall, interpolating between
// neighbours (the usual "type 7" quantile). xs must be sorted.
function quantile(xs, p) {
  const at = (xs.length - 1) * p;
  const lo = Math.floor(at);
  return xs[lo] + (xs[Math.ceil(at)] - xs[lo]) * (at - lo);
}

// Stats a student may see about their class: no lowest or highest (each is
// one student's score), and nothing at all when so few are graded that the
// numbers would point at individuals.
export const MIN_CLASS_SIZE = 5;

export function classStats(values, minSize = MIN_CLASS_SIZE) {
  const xs = values.filter(v => v != null && Number.isFinite(v)).sort((a, b) => a - b);
  if (xs.length < minSize) return { n: xs.length, hidden: true };
  const { mean, median } = summarize(xs);
  return { n: xs.length, hidden: false, mean, median, q1: quantile(xs, 0.25), q3: quantile(xs, 0.75) };
}

// Share of the class (0-100) scoring below `value`, counting ties as half.
export function percentileOf(value, values) {
  const xs = values.filter(v => v != null && Number.isFinite(v));
  if (value == null || !xs.length) return null;
  const below = xs.filter(x => x < value).length;
  const ties = xs.filter(x => x === value).length;
  return (100 * (below + ties / 2)) / xs.length;
}
