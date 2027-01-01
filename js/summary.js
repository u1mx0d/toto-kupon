// One call that turns a week, a budget and a goal into everything the result screen shows.
import { bestCoupon, columns, coverage, hitDistribution } from "./coupon.js";
import { evaluate, marketFor, rule } from "./prizes.js";
import { predict } from "./teams.js";

const from = (hits, k) => hits.slice(k).reduce((a, b) => a + b, 0);

/** `target` is 15, or 12-14 for "at least that many right". `day` is today in Istanbul. */
export function summarise(data, week, budget, target, results, day) {
  const price = rule(data, "column_price_tl", day), cap = rule(data, "max_columns_per_ticket", day);
  const affordable = Math.floor(budget / price + 1e-9), limit = Math.min(affordable, cap);
  if (!(limit >= 1)) throw new Error(`Bütçe yetmiyor: bir kolon ${price} TL`);
  const found = week.rows.map((row) => predict(data, row)), probs = found.map((f) => f.probs);
  const pick = (size) => bestCoupon(probs, size, target, data.orders);
  const marks = pick(limit), hits = hitDistribution(coverage(marks, probs));
  const curve = [0.25, 0.5, 1, 2]
    .map((f) => Math.floor(limit * f))
    .filter((n) => n >= 1 && n <= cap)
    .map((n) => {
      const other = n === limit ? marks : pick(n);
      return {
        cost: columns(other) * price,
        chance: from(hitDistribution(coverage(other, probs)), target),
      };
    });
  const market = marketFor(data, week, results);
  const reason = typeof market === "string" ? market : null;
  return {
    target, price, marks, hits, curve, probs,
    cost: columns(marks) * price,
    columns: columns(marks),
    capped: affordable > cap,
    rows: week.rows.map(({ no, home, away, kickoff, odds }) => ({ no, home, away, kickoff, odds })),
    withoutOdds: week.rows.filter((_, i) => found[i].model !== "M1").map((r) => r.no),
    returns: reason ? null : evaluate(marks, probs, market, data),
    noReturns: reason,
  };
}
