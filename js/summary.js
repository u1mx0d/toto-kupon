// One call that turns a week, a budget and a goal into everything the result screen shows.
import { bestCoupon, columns, coverage, hitDistribution } from "./coupon.js";
import { bestPack, chanceOf15 } from "./pack.js";
import { evaluate, marketFor, outcomes, rule } from "./prizes.js";
import { predict } from "./teams.js";

const from = (hits, k) => hits.slice(k).reduce((a, b) => a + b, 0);

/** Like hitDistribution, but for several coupons only 12-15 are told apart; the rest is in [0]. */
function packHits(tiers) {
  const hits = new Array(16).fill(0);
  tiers.forEach((p, misses) => (hits[15 - misses] = p));
  hits[0] = 1 - tiers.reduce((a, b) => a + b, 0);
  return hits;
}

/** `target` is 15, or 12-14 for "at least that many right". `day` is today in Istanbul.
 *  `most` is how many coupons may be filled; only target 15 uses more than one. */
export function summarise(data, week, budget, target, results, day, most = 1) {
  if (target !== 15) most = 1;
  const price = rule(data, "column_price_tl", day), cap = rule(data, "max_columns_per_ticket", day);
  const affordable = Math.floor(budget / price + 1e-9), limit = Math.min(affordable, cap * most);
  if (!(limit >= 1)) throw new Error(`Bütçe yetmiyor: bir kolon ${price} TL`);
  const found = week.rows.map((row) => predict(data, row)), probs = found.map((f) => f.probs);
  const pick = (size) =>
    most > 1 ? bestPack(probs, size, most, cap) : [bestCoupon(probs, size, target, data.orders)];
  const count = (coupons) => coupons.reduce((n, c) => n + columns(c), 0);
  const chance = (coupons) =>
    target === 15
      ? coupons.reduce((sum, c) => sum + chanceOf15(c, probs), 0)
      : from(hitDistribution(coverage(coupons[0], probs)), target);
  const coupons = pick(limit), tree = outcomes(coupons, probs);
  const hits = coupons.length > 1 ? packHits(tree.chances) : hitDistribution(coverage(coupons[0], probs));
  const single = target === 15 ? chanceOf15(bestCoupon(probs, Math.min(limit, cap), 15), probs) : null;
  const curve = [0.25, 0.5, 1, 2]
    .map((f) => Math.floor(limit * f))
    .filter((n) => n >= 1 && n <= cap * most)
    .map((n) => {
      const other = n === limit ? coupons : pick(n);
      return { cost: count(other) * price, chance: chance(other) };
    });
  const market = marketFor(data, week, results);
  const reason = typeof market === "string" ? market : null;
  return {
    target, price, coupons, hits, single, curve, probs,
    cost: count(coupons) * price,
    columns: count(coupons),
    capped: affordable > cap * most,
    rows: week.rows.map(({ no, home, away, kickoff, odds }) => ({ no, home, away, kickoff, odds })),
    withoutOdds: week.rows.filter((_, i) => found[i].model !== "M1").map((r) => r.no),
    returns: reason ? null : evaluate(coupons, tree, market, data),
    noReturns: reason,
  };
}
