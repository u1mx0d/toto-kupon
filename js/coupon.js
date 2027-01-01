// Exact coupon arithmetic; mirrors market.power, optimize/exact.py, p15.py and ptier.py.
export const SYMBOLS = "1X2";

/** Remove the bookmaker margin: p = (1/odds)^k with k chosen so that the sum is 1. */
export function power(odds) {
  const raw = odds.map((o) => 1 / o);
  let low = 0.01, high = 100;
  for (let i = 0; i < 100; i++) {
    const k = (low + high) / 2;
    if (raw.reduce((sum, r) => sum + r ** k, 0) > 1) low = k;
    else high = k;
  }
  const k = (low + high) / 2;
  return raw.map((r) => r ** k);
}

export const columns = (marks) => marks.reduce((n, m) => n * m.length, 1);

export const coverage = (marks, probs) =>
  marks.map((m, i) => [...m].reduce((sum, s) => sum + probs[i][SYMBOLS.indexOf(s)], 0));

/** Entry k is the chance that the coupon's best column has exactly k right. */
export function hitDistribution(cover) {
  let dist = [1];
  for (const c of cover) {
    const next = new Array(dist.length + 1).fill(0);
    dist.forEach((p, k) => {
      next[k] += p * (1 - c);
      next[k + 1] += p * c;
    });
    dist = next;
  }
  return dist;
}

/** The `size` most likely symbols, written in 1X2 order. */
function likeliest(p, size) {
  return [0, 1, 2].sort((a, b) => p[b] - p[a]).slice(0, size).sort().map((s) => SYMBOLS[s]).join("");
}

/** Highest chance of 15 right. The cost is 2^doubles * 3^triples, so that pair is the state. */
function best15(probs, maxColumns) {
  let states = new Map([["0,0", { d: 0, t: 0, value: 1, marks: [] }]]);
  for (const p of probs) {
    const options = [1, 2, 3].map((size) => {
      const marks = likeliest(p, size);
      return { size, marks, cover: coverage([marks], [p])[0] };
    });
    const next = new Map();
    for (const s of states.values()) {
      for (const o of options) {
        const d = s.d + (o.size === 2), t = s.t + (o.size === 3);
        if (2 ** d * 3 ** t > maxColumns) continue;
        const value = s.value * o.cover, known = next.get(`${d},${t}`);
        if (!known || value > known.value) {
          next.set(`${d},${t}`, { d, t, value, marks: [...s.marks, o.marks] });
        }
      }
    }
    states = next;
  }
  const cost = (s) => 2 ** s.d * 3 ** s.t;
  let best = null;
  for (const s of [...states.values()].sort((a, b) => cost(a) - cost(b) || b.value - a.value)) {
    if (!best || s.value > best.value * (1 + 1e-12)) best = s;
  }
  return best.marks;
}

/** Chance that at most `misses` matches fall outside the marks. */
function atLeast(cover, misses) {
  const chances = new Float64Array(misses + 1);
  chances[0] = 1;
  for (const c of cover) {
    for (let k = misses; k > 0; k--) chances[k] = chances[k] * c + chances[k - 1] * (1 - c);
    chances[0] *= c;
  }
  return chances.reduce((a, b) => a + b, 0);
}

/** (doubles, triples) pairs that leave no room for one more mark. */
function budgets(matches, maxColumns) {
  const fits = (d, t) => d >= 0 && d + t <= matches && 2 ** d * 3 ** t <= maxColumns;
  const out = [];
  for (let t = 0; t <= matches; t++) {
    for (let d = 0; d <= matches - t; d++) {
      if (fits(d, t) && !fits(d + 1, t) && !(d > 0 && fits(d - 1, t + 1))) out.push([d, t]);
    }
  }
  return out;
}

/** Best chance of at least `target` right, by swapping marks between matches from many starts. */
function bestTier(probs, maxColumns, target, orders) {
  const n = probs.length, misses = n - target;
  const sorted = probs.map((p) => [...p].sort((a, b) => b - a));
  const cover = sorted.map(([a, b, c]) => [a, a + b, a + b + c]);
  const ascending = (key) => [...probs.keys()].sort((a, b) => key(a) - key(b));
  const score = (sizes) => atLeast(sizes.map((s, i) => cover[i][s]), misses);
  let best = null, bestValue = -1, used = 0;
  for (const [doubles, triples] of budgets(n, maxColumns)) {
    const sizes = [...probs.keys()].map((i) => (i < triples ? 2 : i < triples + doubles ? 1 : 0));
    const starts = [
      ascending((i) => sorted[i][0]),
      ascending((i) => -sorted[i][1]),
      ascending((i) => -sorted[i][2]),
      ...orders.slice(used, (used += 5)),
    ];
    for (const order of starts) {
      let current = new Array(n);
      order.forEach((match, i) => (current[match] = sizes[i]));
      let value = score(current);
      for (;;) {
        let top = -1, topSizes = null;
        for (let a = 0; a < n; a++) {
          for (let b = a + 1; b < n; b++) {
            const swapped = [...current];
            [swapped[a], swapped[b]] = [current[b], current[a]];
            const v = score(swapped);
            if (v > top) [top, topSizes] = [v, swapped];
          }
        }
        if (top <= value * (1 + 1e-12)) break;
        [current, value] = [topSizes, top];
      }
      if (value > bestValue) [best, bestValue] = [current, value];
    }
  }
  return probs.map((p, i) => likeliest(p, best[i] + 1));
}

/** `target` 15 chases the top prize; 12, 13 and 14 mean "at least that many right". */
export function bestCoupon(probs, maxColumns, target, orders) {
  return target === 15 ? best15(probs, maxColumns) : bestTier(probs, maxColumns, target, orders);
}
