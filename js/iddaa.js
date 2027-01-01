// Reading iddaa.com's answers; mirrors ingest/iddaa.py, iddaa_results.py and validate.py.
export const LIST_URL = "https://sportotov2.iddaa.com/SporToto";
export const ODDS_URL = "https://sportsbookv2.iddaa.com/sportsbook/events?st=1&type=0&version=0";
export const TIERS = [15, 14, 13, 12];

const LEAGUES = {
  "SÜPL": "TUR1", "İNP": "ENG1", "İNCH": "ENG2", "İSPL1": "ESP1",
  "İTSA": "ITA1", "ALBU": "GER1", "FR1": "FRA1", "PORP": "POR1",
};
const OTHER_SQUADS = ["b", "ii", "u17", "u18", "u19", "u20", "u21", "u23", "k", "kadin", "women"];
const NOISE = new Set(
  ("fc afc sk cf ac as ssc acf us sc ssd bc rcd ud cd " +
    "atiker tumosan aytemiz corendon caykur").split(" "),
);
const DAY = 86_400_000;

// --- Saat: sitedeki tarihlerde dilim yazmaz, hepsi İstanbul saatidir (yıl boyu +03:00)
export const instant = (local) => Date.parse(local.slice(0, 19) + "+03:00");
export const istanbulDay = (ms) => new Date(ms + 3 * 3_600_000).toISOString().slice(0, 10);

export function checkOdds(odds) {
  const low = odds.filter((o) => !(o > 1));
  if (low.length) return "oran 1'den büyük olmalı";
  const total = odds.reduce((sum, o) => sum + 1 / o, 0);
  return total >= 0.95 && total <= 1.3 ? null : "oranlar tutarsız, yazım hatası olabilir";
}

function usablePlay(play, tolerance) {
  if (play.some((p) => typeof p !== "number" || p < 0 || p > 100)) return false;
  return Math.abs(play[0] + play[1] + play[2] - 100) <= tolerance;
}

/** This week's 15 matches: {closes, cycle, rows}. Throws when the list is not usable. */
export function parseList(data, tolerance = 2) {
  let rows, closes, cycle;
  try {
    ({ payinEndDate: closes, gameCycleNo: cycle } = data.data);
    if (Number.isNaN(instant(closes)) || !Number.isInteger(cycle)) throw new Error();
    rows = data.data.events.map((e) => {
      const separator = e.eventName.includes(" - ") ? " - " : "-";
      const at = e.eventName.indexOf(separator);
      if (at < 0 || Number.isNaN(instant(e.eventDate))) throw new Error();
      const play = [e.homePercentage, e.drawPercentage, e.awayPercentage];
      return {
        no: Number(e.eventNo),
        home: e.eventName.slice(0, at).trim(),
        away: e.eventName.slice(at + separator.length).trim(),
        league: LEAGUES[e.competitionName] ?? null,
        kickoff: e.eventDate.slice(0, 16),
        play: usablePlay(play, tolerance) ? play : null,
        odds: null,
      };
    });
  } catch {
    throw new Error("iddaa.com'da okunabilir bir toto listesi yok");
  }
  rows.sort((a, b) => a.no - b.no);
  if (rows.length !== 15 || rows.some((r, i) => r.no !== i + 1)) {
    throw new Error(`iddaa.com'daki listede 15 maç yok (${rows.length} maç)`);
  }
  return { closes: closes.slice(0, 19), cycle, rows };
}

/** Matches that have not started and have a sane, open full-time market. */
export function parseOdds(data, now = Date.now()) {
  try {
    const offers = [];
    for (const e of data.data.events) {
      if (e.sid !== 1 || e.d * 1000 <= now) continue;
      for (const m of e.m) {
        if (m.t !== 1 || m.st !== 1 || m.s !== 1) continue;
        const price = Object.fromEntries(m.o.map((o) => [o.n, Number(o.odd)]));
        if (Object.keys(price).sort().join() !== "0,1,2") continue;
        const odds = [price["1"], price["0"], price["2"]];
        if (!checkOdds(odds)) offers.push({ home: e.hn, away: e.an, start: e.d * 1000, odds });
      }
    }
    return offers;
  } catch {
    throw new Error("iddaa.com'un oranları beklenen biçimde değil");
  }
}

export function normalise(name) {
  const text = name
    .replaceAll("İ", "I").replaceAll("ı", "i").replaceAll("ß", "ss").replaceAll("&", " ")
    .normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  const words = text.match(/[a-z0-9]+/g) ?? [];
  const kept = words.filter((w) => !NOISE.has(w));
  return (kept.length ? kept : words).join(" ");
}

const words = (name) =>
  normalise(name.replaceAll(".", "")).split(" ").filter(Boolean).map((w) => (w === "utd" ? "united" : w));

/** Every word of the shorter name starts, or is started by, its own word in the other. */
export function sameTeam(a, b) {
  const [short, long] = [words(a), words(b)].sort((x, y) => x.length - y.length);
  if (!short.length) return false;
  if (OTHER_SQUADS.some((s) => short.includes(s) !== long.includes(s))) return false;
  const left = [...long];
  for (const word of short) {
    const at = left.findIndex((w) => w.startsWith(word) || word.startsWith(w));
    if (at < 0) return false;
    left.splice(at, 1);
  }
  return true;
}

/** Offers by match number. Both teams must fit and only one offer may; no guessing. */
export function matchOdds(rows, offers) {
  const out = {};
  for (const row of rows) {
    const fits = offers.filter(
      (o) =>
        Math.abs(o.start - instant(row.kickoff + ":00")) <= DAY &&
        sameTeam(row.home, o.home) && sameTeam(row.away, o.away),
    );
    if (fits.length === 1) out[row.no] = fits[0];
  }
  return out;
}

const turkishNumber = (text) => {
  const value = Number(String(text).replaceAll(".", "").replace(",", "."));
  if (Number.isNaN(value)) throw new Error("sayı okunamadı");
  return value;
};

/** A past week: {cycle, closes, winners, prizes, final}. */
export function parseResult(data) {
  const week = data.data, winners = {}, prizes = {};
  for (const d of week.dividends ?? []) {
    const tier = TIERS[d.ordinalNumber - 1];
    winners[tier] = Math.trunc(turkishNumber(d.winners));
    prizes[tier] = turkishNumber(d.amount);
  }
  const played = week.events.every((e) => ["0", "1", "2"].includes(String(e.winner)));
  if (!Number.isInteger(week.gameCycleNo) || Number.isNaN(instant(week.payinEndDate))) {
    throw new Error("hafta okunamadı");
  }
  const final = played && TIERS.every((t) => t in winners) && winners[12] > 0;
  return { cycle: week.gameCycleNo, closes: week.payinEndDate.slice(0, 19), winners, prizes, final };
}
