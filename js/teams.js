// Chances for a match without odds: Elo + Dixon-Coles, else league average (models/predict.py).
import { power } from "./coupon.js";
import { normalise } from "./iddaa.js";

const logistic = (x) => 1 / (1 + Math.exp(-x));

function eloChances(data, fitted, league, home, away) {
  const country = league.slice(0, 3), start = 1500 - 100 * (Number(league[3]) - 1);
  const rating = (team) => data.ratings.find((r) => r[0] === country && r[1] === team)?.[2] ?? start;
  const difference = (rating(home) + data.elo.home - rating(away)) / 400;
  const [slope, cut, gap] = fitted.elo;
  const lose = logistic(cut - slope * difference);
  const notWin = logistic(cut + Math.exp(gap) - slope * difference);
  return [1 - notWin, notWin - lose, lose].map((p) => Math.min(Math.max(p, 1e-9), 1));
}

function goalChances(fitted, home, away) {
  const n = fitted.teams.length, h = fitted.teams.indexOf(home), a = fitted.teams.indexOf(away);
  const [base, advantage] = fitted.dc;
  const attack = (i) => fitted.dc[2 + i], defence = (i) => fitted.dc[2 + n + i];
  const x = Math.exp(base + advantage + attack(h) - defence(a));
  const y = Math.exp(base + attack(a) - defence(h));
  const poisson = (rate) => {
    const out = [Math.exp(-rate)];
    for (let g = 1; g <= 10; g++) out.push((out[g - 1] * rate) / g);
    return out;
  };
  const px = poisson(x), py = poisson(y), rho = fitted.rho;
  const fix = { "0,0": 1 - x * y * rho, "0,1": 1 + x * rho, "1,0": 1 + y * rho, "1,1": 1 - rho };
  const sums = [0, 0, 0];
  px.forEach((p, i) =>
    py.forEach((q, j) => {
      sums[i > j ? 0 : i === j ? 1 : 2] += Math.max(p * q * (fix[`${i},${j}`] ?? 1), 0);
    }),
  );
  const total = sums[0] + sums[1] + sums[2];
  return sums.map((s) => s / total);
}

function clubName(data, fitted, raw) {
  const known = Object.hasOwn(data.aliases, raw) ? data.aliases[raw] : null;
  if (fitted.teams.includes(known)) return known;
  const same = fitted.teams.filter((t) => normalise(t) === normalise(raw));
  return same.length === 1 ? same[0] : null;
}

/** {probs, model}; model is M1 with odds, otherwise M23, M0 or M0* (much weaker). */
export function predict(data, row) {
  if (row.odds) return { probs: power(row.odds), model: "M1" };
  const fitted = data.leagues[row.league];
  if (!fitted) return { probs: data.averages.ALL, model: "M0*" };
  const home = clubName(data, fitted, row.home), away = clubName(data, fitted, row.away);
  if (!home || !away) return { probs: data.averages[row.league], model: "M0" };
  const inputs = [eloChances(data, fitted, row.league, home, away), goalChances(fitted, home, away)];
  const shift = [...data.blend.slice(-2), 0];
  const weights = [0, 1, 2].map((s) =>
    Math.exp(shift[s] + inputs.reduce((sum, p, i) => sum + data.blend[i] * Math.log(p[s]), 0)),
  );
  const total = weights[0] + weights[1] + weights[2];
  return { probs: weights.map((w) => w / total), model: "M23" };
}
