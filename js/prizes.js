// What a coupon is likely to pay; mirrors models/crowd.py, simulate/prizes.py, report/returns.py.
import { SYMBOLS, columns, coverage, hitDistribution } from "./coupon.js";
import { TIERS, instant, istanbulDay } from "./iddaa.js";

/** Value of a rule on an ISO day, or null when no value is known for that day. */
export function rule(data, name, day) {
  const entry = data.rules[name].find((e) => (!e.from || e.from <= day) && (!e.until || day <= e.until));
  return entry ? entry.value : null;
}

// --- Rastgele sayılar: aynı kupon her zaman aynı sonucu versin diye tohumlu
export function generator(seed) {
  let state = seed >>> 0, spare = null;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => {
    if (spare !== null) {
      const value = spare;
      spare = null;
      return value;
    }
    const r = Math.sqrt(-2 * Math.log(1 - next())), angle = 2 * Math.PI * next();
    spare = r * Math.sin(angle);
    return r * Math.cos(angle);
  };
  return { next, normal, poisson: (mean) => poisson(mean, next) };
}

const LOG_FACTORIAL = [0];
for (let k = 1; k < 128; k++) LOG_FACTORIAL.push(LOG_FACTORIAL[k - 1] + Math.log(k));
const logFactorial = (k) =>
  k < 128
    ? LOG_FACTORIAL[k]
    : (k + 0.5) * Math.log(k) - k + 0.5 * Math.log(2 * Math.PI) + 1 / (12 * k) - 1 / (360 * k ** 3);

function poisson(mean, next) {
  if (mean <= 0) return 0;
  if (mean < 10) {
    const limit = Math.exp(-mean);
    let k = 0;
    for (let p = next(); p > limit; p *= next()) k++;
    return k;
  }
  // Hörmann'ın PTRS yöntemi: büyük ortalamada da hızlı ve kesin
  const b = 0.931 + 2.53 * Math.sqrt(mean), a = -0.059 + 0.02483 * b;
  const inverse = 1.1239 + 1.1328 / (b - 3.4), edge = 0.9277 - 3.6224 / (b - 2);
  for (;;) {
    const u = next() - 0.5, v = 1 - next(), us = 0.5 - Math.abs(u);
    const k = Math.floor(((2 * a) / us + b) * u + mean + 0.43);
    if (us >= 0.07 && v <= edge) return k;
    if (k < 0 || (us < 0.013 && v > us)) continue;
    const accept = Math.log(v) + Math.log(inverse) - Math.log(a / (us * us) + b);
    if (accept <= k * Math.log(mean) - mean - logFactorial(k)) return k;
  }
}

// --- Kalabalık: rakip kolonlar oynanma yüzdelerinden çekilmiş sayılır
export function sharpen(play, gamma) {
  return play.map((row) => {
    const powered = row.map((p) => Math.max(p, 0.5) ** gamma);
    const total = powered[0] + powered[1] + powered[2];
    return powered.map((p) => p / total);
  });
}

/** Chance that a random crowd column has 15, 14, 13, 12 right. */
export function tierChances(column, result) {
  let a = 1, b = 0, c = 0, d = 0;
  for (let i = 0; i < result.length; i++) {
    const right = column[i][result[i]], wrong = 1 - right;
    d = d * right + c * wrong;
    c = c * right + b * wrong;
    b = b * right + a * wrong;
    a *= right;
  }
  return [a, b, c, d];
}

/** How many of our columns have 15, 14, 13, 12 right. `marked[i][s]` is 1 or 0. */
export function ownWinners(marked, sizes, result) {
  let a = 1, b = 0, c = 0, d = 0;
  for (let i = 0; i < result.length; i++) {
    const right = marked[i][result[i]], wrong = sizes[i] - right;
    d = d * right + c * wrong;
    c = c * right + b * wrong;
    b = b * right + a * wrong;
    a *= right;
  }
  return [a, b, c, d];
}

/** Net payout: each tier's fund is shared by all its winning columns, ours included. */
export function pay(own, rivals, funds, taxRate, exemption) {
  let total = 0;
  for (let t = 0; t < 4; t++) {
    const prize = funds[t] / Math.max(own[t] + rivals[t], 1);
    total += own[t] * (prize - taxRate * Math.max(prize - exemption, 0));
  }
  return total;
}

// --- Geçmiş haftalar
const dayOf = (week) => week.closes.slice(0, 10);
const earlierThan = (weeks, day) =>
  weeks.filter((w) => dayOf(w) < day).sort((a, b) => instant(a.closes) - instant(b.closes));
const poolOf = (week, shares) => (week.winners[12] * week.prizes[12]) / shares[12];

export function recentPools(data, weeks, day) {
  return earlierThan(weeks, day)
    .filter((w) => w.final)
    .slice(-data.prizes.recent_pools)
    .map((w) => poolOf(w, rule(data, "prize_shares", dayOf(w))));
}

/** Money carried into week `cycle`; null when it cannot be known (unsettled or missing week). */
export function rolloverBefore(data, weeks, day, cycle) {
  const earlier = earlierThan(weeks, day).reverse(), last = earlier[0];
  const gap = last ? (Date.parse(day) - Date.parse(dayOf(last))) / 86_400_000 : Infinity;
  if (!last || !last.final || gap > 10 || last.cycle !== cycle - 1) return null;
  const carried = { 15: 0, 14: 0, 13: 0, 12: 0 };
  let open = TIERS, expected = cycle - 1;
  for (const week of earlier) {
    if (week.cycle !== expected--) return null; // aradaki hafta inmemiş, devir bilinemez
    open = open.filter((t) => week.final && !week.winners[t]);
    if (!open.length) break;
    const shares = rule(data, "prize_shares", dayOf(week));
    for (const t of open) carried[t] += shares[t] * poolOf(week, shares);
  }
  return carried;
}

/** Which weeks still have to be fetched, newest first, given what is stored. */
export function nextNeeded(data, listed, weeks) {
  const byCycle = new Map(weeks.map((w) => [w.cycle, w]));
  let finals = 0, open = TIERS;
  for (const cycle of [...listed].sort((a, b) => b - a)) {
    const week = byCycle.get(cycle);
    if (!week) return cycle;
    if (!week.final) continue;
    finals++;
    open = open.filter((t) => !week.winners[t]);
    if (finals >= data.prizes.recent_pools && !open.length) return null;
  }
  return null;
}

/** Everything about a week's prizes that does not depend on the coupon, or a reason (text). */
export function marketFor(data, week, results) {
  const day = week.closes.slice(0, 10);
  const pools = recentPools(data, results, day);
  if (!pools.length) {
    return "Geçmiş ikramiyeler indirilemediği için kazanç hesaplanamadı. İnternet varken maçları yeniden getir.";
  }
  const missing = week.rows.filter((r) => !r.play).map((r) => r.no);
  if (missing.length) {
    return `Kazanç hesaplanamadı: oynanma yüzdesi eksik (maç ${missing.join(", ")}).`;
  }
  const [shares, price, taxRate, exemption] = [
    "prize_shares", "column_price_tl", "prize_tax_rate", "prize_tax_exemption_tl",
  ].map((name) => rule(data, name, day));
  if ([shares, price, taxRate, exemption].includes(null)) {
    return `Kazanç hesaplanamadı: ${day.slice(0, 4)} yılının vergi kuralı uygulamada yok, güncellenmesi gerekiyor.`;
  }
  const rollover = rolloverBefore(data, results, day, week.cycle);
  return {
    play: week.rows.map((r) => r.play),
    shares, price, taxRate, exemption, pools, rollover,
    carried: rollover ?? { 15: 0, 14: 0, 13: 0, 12: 0 },
  };
}

// --- Çekiliş: 15, 14, 13 ve 12 bilme ayrı ayrı çekilir, kesin ihtimaliyle ağırlıklanır
function missSets(n, size, from = 0) {
  if (!size) return [[]];
  const out = [];
  for (let i = from; i <= n - size; i++) {
    for (const rest of missSets(n, size - 1, i + 1)) out.push([i, ...rest]);
  }
  return out;
}

const pickIndex = (edges, point) => {
  let low = 0, high = edges.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (edges[middle] > point) high = middle;
    else low = middle + 1;
  }
  return low;
};

const cumulative = (weights) => {
  let total = 0;
  return weights.map((w) => (total += w));
};

/** Payouts per tier (4 arrays of `samples` net amounts) and the exact chance of each tier. */
export function simulate(marks, probs, market, samples, seed, crowd) {
  const n = probs.length, random = generator(seed);
  const marked = marks.map((m) => [...SYMBOLS].map((s) => (m.includes(s) ? 1 : 0)));
  const sizes = marks.map((m) => m.length);
  const cover = coverage(marks, probs).map((c) => Math.min(c, 1));
  const hits = hitDistribution(coverage(marks, probs));
  const column = sharpen(market.play, crowd.gamma);
  const values = [];
  for (let misses = 0; misses < 4; misses++) {
    const paid = new Float64Array(samples);
    values.push(paid);
    const sets = missSets(n, misses);
    const edges = cumulative(
      sets.map((set) => cover.reduce((p, c, i) => p * (set.includes(i) ? 1 - c : c), 1)),
    );
    const total = edges[edges.length - 1];
    if (!(total > 0)) continue; // üçlü işaretler yüzünden bu kadar yanlış olamaz
    const result = new Uint8Array(n), missed = new Uint8Array(n);
    for (let i = 0; i < samples; i++) {
      missed.fill(0);
      for (const m of sets[pickIndex(edges, random.next() * total)]) missed[m] = 1;
      for (let m = 0; m < n; m++) {
        const p = probs[m], on = marked[m], want = missed[m] ? 0 : 1;
        const first = on[0] === want ? p[0] : 0;
        const second = first + (on[1] === want ? p[1] : 0);
        const point = random.next() * (second + (on[2] === want ? p[2] : 0));
        result[m] = point < first ? 0 : point < second ? 1 : 2;
      }
      const pool = market.pools[Math.floor(random.next() * market.pools.length)];
      const scale = (pool / crowd.pool_per_column) * Math.exp(crowd.sigma * random.normal());
      const chances = tierChances(column, result);
      paid[i] = pay(
        ownWinners(marked, sizes, result),
        chances.map((c) => random.poisson(c * scale)),
        TIERS.map((t) => market.shares[t] * pool + market.carried[t]),
        market.taxRate,
        market.exemption,
      );
    }
  }
  return { cost: columns(marks) * market.price, values, chances: TIERS.map((t) => hits[t]) };
}

const sum = (list) => list.reduce((a, b) => a + b, 0);
const mean = (pays) => sum(pays.values.map((v, t) => (pays.chances[t] * sum(v)) / v.length));

/** Linear interpolation, like numpy's default percentile. */
function percentile(list, q) {
  const sorted = Float64Array.from(list).sort(), at = (q / 100) * (sorted.length - 1);
  const low = Math.floor(at), high = Math.ceil(at);
  return sorted[low] + (sorted[high] - sorted[low]) * (at - low);
}

/** Quantiles of the week's payout, counting the weeks without any prize. */
function quantiles(pays, wanted) {
  const samples = pays.values[0].length, zero = 1 - sum(pays.chances);
  const all = pays.values.flatMap((v, t) => Array.from(v, (value) => [value, pays.chances[t] / samples]));
  all.sort((a, b) => a[0] - b[0]);
  return wanted.map((q) => {
    if (q <= zero) return 0;
    let total = zero;
    for (const [value, weight] of all) if ((total += weight) >= q) return value;
    return all[all.length - 1][0];
  });
}

/** Balance after playing a coupon like this one every week. */
function season(pays, weeks, repeats, seed) {
  const random = generator(seed), any = sum(pays.chances), samples = pays.values[0].length;
  const tiers = cumulative(pays.chances);
  // Kaç hafta ikramiye çıktığı binom dağılır
  const wins = [];
  let p = (1 - any) ** weeks;
  if (p > 0) {
    for (let k = 0; k <= weeks; k++) {
      wins.push(p);
      p *= ((weeks - k) / (k + 1)) * (any / (1 - any));
    }
  } else wins.push(...new Array(weeks).fill(0), 1);
  const edges = cumulative(wins), cost = weeks * pays.cost;
  const balance = new Float64Array(repeats);
  let lost = 0;
  for (let i = 0; i < repeats; i++) {
    let total = -cost;
    for (let k = pickIndex(edges, random.next() * edges[weeks]); k > 0; k--) {
      const tier = pickIndex(tiers, random.next() * any);
      total += pays.values[tier][Math.floor(random.next() * samples)];
    }
    balance[i] = total;
    if (total < 0) lost++;
  }
  return { weeks, cost, median: percentile(balance, 50), lossChance: lost / repeats };
}

/** All payout numbers the screen shows. */
export function evaluate(marks, probs, market, data) {
  const { samples, seed, rival_stress: stress, season_weeks: weeks, seasons } = data.prizes;
  const crowd = data.crowd;
  const pays = simulate(marks, probs, market, samples, seed, crowd);
  const spread = crowd.bootstrap.map(([cost, gamma]) =>
    mean(simulate(marks, probs, market, samples / 10, seed, { ...crowd, pool_per_column: cost, gamma })),
  );
  const crowded = { ...crowd, pool_per_column: crowd.pool_per_column / stress };
  const stressed = mean(simulate(marks, probs, market, samples, seed, crowded));
  const any = sum(pays.chances);
  const lostShare = pays.values.map((v) => v.reduce((n, x) => n + (x < pays.cost), 0) / v.length);
  const parts = pays.values.map((v, t) => pays.chances[t] * (sum(v) / v.length));
  const [median, typicalWin] = quantiles(pays, [0.5, 1 - any / 2]);
  return {
    cost: pays.cost,
    lossChance: 1 - any + sum(pays.chances.map((c, t) => c * lostShare[t])),
    median, typicalWin,
    mean: mean(pays),
    low: Math.min(percentile(spread, 5), stressed),
    high: percentile(spread, 95),
    bigShare: (parts[0] + parts[1]) / sum(parts),
    season: season(pays, weeks, seasons, seed),
    rollover: market.rollover,
  };
}

export const today = (now = Date.now()) => istanbulDay(now);
