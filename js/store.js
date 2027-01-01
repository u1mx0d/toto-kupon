// The phone's own database (IndexedDB) and its backup file. Nothing here leaves the phone.
const STORES = { weeks: "day", coupons: "id", results: "cycle", settings: "key" };
let opened;

function open() {
  opened ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("spor-toto", 1);
    request.onupgradeneeded = () => {
      for (const [name, keyPath] of Object.entries(STORES)) request.result.createObjectStore(name, { keyPath });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opened;
}

async function run(names, mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(names, mode);
    const request = work((name) => transaction.objectStore(name));
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onabort = transaction.onerror = () => reject(transaction.error);
  });
}

export const all = (name) => run([name], "readonly", (s) => s(name).getAll());
export const get = (name, key) => run([name], "readonly", (s) => s(name).get(key));
export const put = (name, value) => run([name], "readwrite", (s) => s(name).put(value));
export const remove = (name, key) => run([name], "readwrite", (s) => s(name).delete(key));

// --- Yedek
export async function backup() {
  const [weeks, coupons, results] = await Promise.all([all("weeks"), all("coupons"), all("results")]);
  return { app: "spor-toto", version: 2, made: new Date().toISOString(), weeks, coupons, results };
}

const text = (v, max = 80) => typeof v === "string" && v.length <= max;
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const list = (v, size, check) => Array.isArray(v) && (size === null || v.length === size) && v.every(check);
const local = (v) => text(v, 19) && /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(v) && !Number.isNaN(Date.parse(v));
const triple = (v) => v === null || list(v, 3, finite);
const match = (r, i) => r && r.no === i + 1 && text(r.home) && text(r.away) && local(r.kickoff);
const MARKS = ["1", "X", "2", "1X", "12", "X2", "1X2"];
const TIERS = ["12", "13", "14", "15"];

const isWeek = (w) =>
  w && local(w.closes) && w.day === w.closes.slice(0, 10) && Number.isInteger(w.cycle) && finite(w.saved) &&
  list(w.rows, 15, (r) => r) &&
  w.rows.every((r, i) => match(r, i) && (r.league === null || text(r.league, 5)) && triple(r.play) &&
    list(r.text, 3, (t) => text(t, 8)));

const isReturns = (r) =>
  r && ["cost", "lossChance", "median", "typicalWin", "mean", "low", "high", "bigShare"].every((k) => finite(r[k])) &&
  r.season && ["weeks", "cost", "median", "lossChance"].every((k) => finite(r.season[k])) &&
  (r.rollover === null || (r.rollover && TIERS.every((t) => finite(r.rollover[t]))));

const isMarks = (marks) => list(marks, 15, (m) => MARKS.includes(m));
/** Coupons saved before packs existed hold a single `marks` list. */
export const couponsOf = (summary) => summary.coupons ?? [summary.marks];

const isSummary = (s) =>
  s && [12, 13, 14, 15].includes(s.target) && ["price", "cost", "columns"].every((k) => finite(s[k])) &&
  (s.coupons === undefined ? isMarks(s.marks) : s.coupons?.length > 0 && list(s.coupons, null, isMarks)) &&
  (s.single === undefined || s.single === null || finite(s.single)) && list(s.hits, 16, finite) &&
  list(s.probs, 15, (p) => list(p, 3, finite)) && list(s.rows, 15, (r) => r) && s.rows.every(match) &&
  list(s.curve, null, (c) => c && finite(c.cost) && finite(c.chance)) &&
  list(s.withoutOdds, null, Number.isInteger) &&
  (s.returns === null ? text(s.noReturns, 300) : isReturns(s.returns));

const isCoupon = (c) => c && text(c.id, 200) && local(c.closes) && finite(c.created) && finite(c.budget) && isSummary(c.summary) &&
  (c.played === undefined || list(c.played, null, Number.isInteger));

const isResult = (r) =>
  r && Number.isInteger(r.cycle) && local(r.closes) && typeof r.final === "boolean" && r.winners && r.prizes &&
  (!r.final || TIERS.every((t) => finite(r.winners[t]) && finite(r.prizes[t])));

/** The parsed backup, or an error that says what is wrong. Nothing is written here. */
export function readBackup(content) {
  let data;
  try {
    data = JSON.parse(content);
  } catch {
    throw new Error("Bu dosya bir yedek değil.");
  }
  if (data?.app !== "spor-toto") throw new Error("Bu dosya bir Spor Toto yedeği değil.");
  if (![1, 2].includes(data.version)) throw new Error("Bu yedek daha yeni bir sürümden. Önce uygulamayı güncelle.");
  if (!list(data.weeks, null, isWeek) || !list(data.coupons, null, isCoupon) || !list(data.results, null, isResult)) {
    throw new Error("Yedek dosyası bozuk, hiçbir şey değiştirilmedi.");
  }
  return data;
}

/** Add a backup to what is already here, all or nothing. Newer weeks on the phone are kept. */
export async function restore(data) {
  const mine = new Map((await all("weeks")).map((w) => [w.day, w.saved]));
  const settled = new Set((await all("results")).filter((r) => r.final).map((r) => r.cycle));
  await run(["weeks", "coupons", "results"], "readwrite", (store) => {
    for (const w of data.weeks) if (!(mine.get(w.day) >= w.saved)) store("weeks").put(w);
    for (const c of data.coupons) store("coupons").put(c);
    for (const r of data.results) if (!settled.has(r.cycle)) store("results").put(r);
  });
}
