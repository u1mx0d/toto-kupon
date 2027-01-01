// Requests to iddaa.com, made only after the user presses the button.
import { LIST_URL, ODDS_URL, matchOdds, parseList, parseOdds, parseResult } from "./iddaa.js";
import { nextNeeded } from "./prizes.js";
import { decimal } from "./words.js";

const PAUSE = 1500;

async function json(url) {
  let response;
  try {
    response = await fetch(url, { credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(25_000) });
  } catch {
    throw new Error("iddaa.com'a ulaşılamadı. İnternetini kontrol edip yeniden dene.");
  }
  if (!response.ok) throw new Error(`iddaa.com şu an yanıt vermiyor (${response.status}).`);
  return response.json().catch(() => {
    throw new Error("iddaa.com'un yanıtı okunamadı.");
  });
}

/** Put fetched odds into the list; without a new offer, what was typed for that match stays. */
export function mergeWeek(list, offers, old, now = Date.now()) {
  const found = matchOdds(list.rows, offers);
  const rows = list.rows.map(({ odds: _, ...row }) => {
    const before = old?.rows.find((r) => r.no === row.no && r.home === row.home && r.away === row.away);
    return { ...row, text: found[row.no]?.odds.map(decimal) ?? before?.text ?? ["", "", ""] };
  });
  const week = { day: list.closes.slice(0, 10), closes: list.closes, cycle: list.cycle, saved: now, rows };
  return { week, missing: rows.filter((r) => !found[r.no]).map((r) => r.no) };
}

/** {week, missing, oddsError}. Throws only when the list itself cannot be read. */
export async function fetchWeek(findOld) {
  const [list, odds] = await Promise.allSettled([
    json(LIST_URL).then((d) => parseList(d)),
    json(ODDS_URL).then((d) => parseOdds(d)),
  ]);
  if (list.status === "rejected") throw list.reason;
  const old = await findOld(list.value.closes.slice(0, 10));
  const merged = mergeWeek(list.value, odds.value ?? [], old);
  return { ...merged, oddsError: odds.reason?.message ?? null };
}

/** Fetch the past weeks the payout estimate needs. Settled weeks are never asked for again. */
export async function fetchResults(rules, stored, save) {
  const index = await json(`${LIST_URL}/dateFilter`);
  const listed = index.data.map((w) => w.gameCycleNo).filter(Number.isInteger);
  const seen = stored.filter((w) => w.final);
  for (let cycle; (cycle = nextNeeded(rules, listed, seen)) !== null; ) {
    await new Promise((done) => setTimeout(done, PAUSE));
    const answer = await json(`${LIST_URL}/result?gameCycleNo=${cycle}`);
    let week = null;
    try {
      week = parseResult(answer);
    } catch {
      // Okunamayan hafta kaydedilmez; devir hesabı onu eksik sayar
    }
    if (week?.cycle === cycle) await save(week);
    seen.push(week?.cycle === cycle ? week : { cycle, final: false, winners: {}, prizes: {} });
  }
}
