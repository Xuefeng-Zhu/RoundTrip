// Deterministic CSV corpus for the round-trip experiment: unique 18-digit
// order IDs (BigInt), leading-zero ZIPs, numeric money including zero, and
// messy notes (commas, quotes, unicode, emoji, newlines, text dates).

const HEADER = "order_id,zip,amount,note";
const ID_BASE = 123456789012345678n;

const ZIPS = [
  "00501",
  "06418",
  "02134",
  "10001",
  "73301",
  "90210",
  "07001",
  "94016",
  "55101",
  "80202",
  "01104",
  "30301",
];
const AMOUNTS = [
  12.5, 1234.56, 0.01, 99.99, 7, 500, 3.5, 2500, 0.1, 88.88, 42, 19.95,
];
const NOTES = [
  "paid on pickup",
  'he said "charge it", then left',
  "lunch, chips, and a drink",
  "café order — attaché slip",
  "🎉 party pack 🎂 for the night shift",
  "note line one\nnote line two",
  "due 3/4/2026, before noon",
  "shipped 2026-12-21, signed by Jó",
  'coupon "25% off" applied',
  "много спасибо, действительно",
  "💡 bulbs + ümlauts, spare parts",
  "recurring 1st, monthly",
];

const esc = (value) => {
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// Boundary-sweep values for seeds >= 1000: leading-zero ZIP extremes, amount
// strings from negative refunds to the 12-integer-digit maximum (no negative
// zero), and notes covering whitespace, quotes, unicode, dates, and empty.
const SWEEP_ZIPS = [
  "00001",
  "00050",
  "00501",
  "01000",
  "01234",
  "07001",
  "09999",
  "10001",
];
const SWEEP_AMOUNTS = [
  "-999999999999.99",
  "-12.50",
  "-0.01",
  "0",
  "0.00",
  "0.99",
  "1",
  "12.50",
  "500.00",
  "1.99",
  "999999999998.99",
  "999999999999.99",
];
const SWEEP_NOTES = [
  "  double  spaced  ",
  "   ",
  " padded left",
  "right padded ",
  "café — 東京 🎉 order",
  "due 1/2/2027, before 09:00",
  "2026-12-31T23:59:59Z",
  'he said "stop", then paid',
  "много спасибо",
  "sweep line one\nsweep line two",
  "",
  "🎉 night shift 🎂",
];

// Sweep notes also quote leading/trailing/only whitespace so it round-trips.
const escSweep = (value) => {
  const s = String(value);
  return /[",\r\n]/.test(s) || s !== s.trim()
    ? `"${s.replace(/"/g, '""')}"`
    : s;
};

// Deterministic boundary sweep: IDs of 16-20 digits, adjacent per row and
// unique across rows, seeds, and 512-seed batches (u = batch/seed/row slots).
function sweep(seed, n) {
  const s = seed - 1000;
  const batch = Math.floor(s / 512);
  const slot = s % 512;
  const baseU = (BigInt(batch) * 512n + BigInt(slot)) * 1000000n;
  const lines = [HEADER];
  for (let i = 0; i < n; i++) {
    const digits = 16 + ((i + s) % 5);
    const orderId = "1" + String(baseU + BigInt(i)).padStart(digits - 1, "0");
    const zip = SWEEP_ZIPS[(i + s) % SWEEP_ZIPS.length];
    const amount = SWEEP_AMOUNTS[(i + s) % SWEEP_AMOUNTS.length];
    const note = SWEEP_NOTES[(i + s) % SWEEP_NOTES.length];
    lines.push([orderId, zip, amount, escSweep(note)].join(","));
  }
  return lines.join("\n");
}

export function corpus(seed = 0, rows = 12) {
  const n = Math.max(0, Math.trunc(rows));
  if (n === 0) return HEADER;
  if (seed >= 1000) return sweep(seed, n);
  const base = ID_BASE + BigInt(seed) * 100000n;
  const lines = [HEADER];
  for (let i = 0; i < n; i++) {
    const orderId = base + BigInt(i); // unique, still 18 digits
    const zip = ZIPS[(i + seed) % ZIPS.length];
    const amount =
      (i + seed) % n === 0 ? 0 : AMOUNTS[(i + seed) % AMOUNTS.length];
    const edge = [
      "2026-12-21",
      '🎉, "quoted"\n2026',
      "000001",
      "FALSE",
      "1e8",
      "上海",
      "",
    ];
    const note =
      i === 0
        ? edge[seed % edge.length]
        : i === 1
          ? edge[1]
          : NOTES[(i + seed) % NOTES.length];
    lines.push([orderId, zip, amount, esc(note)].join(","));
  }
  return lines.join("\n");
}
