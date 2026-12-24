export const fmtInt = (n) => Math.round(n).toLocaleString("en-US");

export function fmtShort(n) {
  const units = [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]];
  for (const [v, s] of units) {
    if (n >= v) {
      const x = n / v;
      return (x >= 100 ? x.toFixed(0) : x.toFixed(1)).replace(/\.0$/, "") + s;
    }
  }
  return String(Math.round(n));
}

export function fmtHour(h) {
  if (h === 0) return "12 AM";
  if (h === 12) return "12 PM";
  return h < 12 ? `${h} AM` : `${h - 12} PM`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function fmtDate(iso) {
  const [, m, d] = iso.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}`;
}

export const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function censor(word) {
  if (word.length <= 2) return word[0] + "*";
  return word[0] + "*".repeat(word.length - 1);
}

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
export const easeOutExpo = (x) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * clamp(x)));
export const easeOutCubic = (x) => 1 - Math.pow(1 - clamp(x), 3);
export const easeInOutCubic = (x) => { x = clamp(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
export const easeOutBack = (x) => { x = clamp(x); const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
export const lerp = (a, b, t) => a + (b - a) * t;

export function seeded(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let r = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// All seven books together run about 1.08M words; ~0.75 English words per token.
const HARRY_POTTER_SERIES_WORDS = 1084170;
export const harryPotterReads = (tokens) => (tokens * 0.75) / HARRY_POTTER_SERIES_WORDS;

export const plural = (n, one, many = `${one}s`) => `${fmtInt(n)} ${n === 1 ? one : many}`;

// Light users can have too few tokens for a whole re-read, and "read 0 times" reads like a bug.
export function harryPotterLine(tokens, mark = (s) => s, br = " ") {
  const reads = harryPotterReads(tokens), books = reads * 7;
  if (reads >= 1.5) return `That's every Harry Potter book,${br}read ${mark(fmtInt(reads))} times.`;
  if (books >= 1.5) return `That's ${mark(fmtInt(books))} Harry Potter books'${br}worth of words.`;
  return `That's ${mark(`${Math.max(1, Math.round(books * 100))}%`)} of a${br}Harry Potter book.`;
}
