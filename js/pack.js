// Several coupons that share no column, chosen together for the highest chance of 15 right.
import { SYMBOLS, bestCoupon, columns, coverage } from "./coupon.js";

const product = (list) => list.reduce((a, b) => a * b, 1);
export const chanceOf15 = (marks, probs) => product(coverage(marks, probs));

/** Best coupon inside a region (allowed symbols per match) when every column costs `price`. */
function bestInside(region, probs, price, maxColumns) {
  let states = new Map([[0, { columns: 1, value: 1, last: null }]]);
  region.forEach((allowed, m) => {
    const order = [...allowed].sort((a, b) => probs[m][b] - probs[m][a]);
    const next = new Map();
    for (const [key, s] of states) {
      let cover = 0;
      for (let size = 1; size <= order.length; size++) {
        cover += probs[m][order[size - 1]];
        const count = s.columns * size;
        if (count > maxColumns) break;
        const id = key + (size === 2 ? 1 : size === 3 ? 16 : 0), value = s.value * cover;
        if (!(next.get(id)?.value >= value)) {
          next.set(id, { columns: count, value, last: { before: s.last, picks: order.slice(0, size) } });
        }
      }
    }
    states = next;
  });
  let best = null;
  for (const s of states.values()) {
    const gain = s.value - price * s.columns;
    if (!best || gain > best.gain) best = { ...s, gain };
  }
  const picks = [];
  for (let step = best.last; step; step = step.before) picks.unshift([...step.picks].sort());
  return { gain: best.gain, value: best.value, columns: best.columns, picks };
}

/** Take the best coupon, split what it leaves out into separate regions, repeat. */
function collect(probs, maxColumns, maxCoupons, cap, price) {
  const waiting = [], taken = [];
  let left = maxColumns, value = 0;
  const add = (region) => {
    const box = bestInside(region, probs, price, Math.min(left, cap));
    if (box.gain > 0) waiting.push({ region, box });
  };
  add(probs.map(() => [0, 1, 2]));
  while (waiting.length && taken.length < maxCoupons && left > 0) {
    let top = 0;
    waiting.forEach((w, i) => { if (w.box.gain > waiting[top].box.gain) top = i; });
    const [{ region, box }] = waiting.splice(top, 1);
    if (box.columns > left) {
      add(region); // kalan paraya sığan en iyisi
      continue;
    }
    taken.push(box.picks);
    left -= box.columns;
    value += box.value;
    if (!left) break;
    region.forEach((allowed, m) => {
      const rest = allowed.filter((s) => !box.picks[m].includes(s));
      if (rest.length) add(region.map((r, i) => (i < m ? box.picks[i] : i === m ? rest : r)));
    });
  }
  return { value, taken };
}

/** Up to `maxCoupons` coupons, biggest first; never worse than the best single coupon. */
export function bestPack(probs, maxColumns, maxCoupons, cap) {
  const single = bestCoupon(probs, Math.min(maxColumns, cap), 15);
  let best = { value: chanceOf15(single, probs), coupons: [single] };
  if (maxCoupons > 1) {
    const top = product(probs.map((p) => Math.max(...p)));
    for (let price = top; price > top * 1e-5; price *= 0.75) {
      const { value, taken } = collect(probs, maxColumns, maxCoupons, cap, price);
      if (value > best.value * (1 + 1e-9)) {
        best = { value, coupons: taken.map((c) => c.map((m) => m.map((s) => SYMBOLS[s]).join(""))) };
      }
    }
  }
  return best.coupons.sort((a, b) => columns(b) - columns(a) || chanceOf15(b, probs) - chanceOf15(a, probs));
}
