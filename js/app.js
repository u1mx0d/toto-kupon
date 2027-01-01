// Screens: coupon, result, history, settings. All outside text is added as text, never as HTML.
import { columns } from "./coupon.js";
import { checkOdds, instant } from "./iddaa.js";
import { fetchResults, fetchWeek } from "./net.js";
import { today } from "./prizes.js";
import * as store from "./store.js";
import * as words from "./words.js";

const GOALS = {
  15: ["Büyük ikramiyeyi kovala", "15 maçın hepsini bilmeye oynar"],
  12: ["Daha sık tutsun", "En az 12 maç bilmeye oynar"],
  13: ["İkisinin arası", "En az 13 maç bilmeye oynar"],
  14: ["Büyüğe yakın dur", "En az 14 maç bilmeye oynar"],
};
const COUNTS = [1, 3, 5, 10];
const AMOUNTS = [100, 250, 500, 1000];
const screen = document.getElementById("screen"), toastBox = document.getElementById("toast");
const state = { week: null, settings: { key: "main", budget: 500, target: 15, most: 5 }, note: null, busy: false };
let results = Promise.resolve(); // arka planda inen geçmiş haftalar
let installPrompt = null;

// --- Küçük yardımcılar
function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key.startsWith("aria")) node.setAttribute(`aria-${key.slice(4).toLowerCase()}`, value);
    else if (key in node && key !== "role") node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== false && c !== undefined));
  return node;
}
/** "**bold**" parts become <strong>. */
const rich = (text) => text.split("**").map((part, i) => (i % 2 ? h("strong", {}, part) : part));
const format = (options) => new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", ...options });
const LONG = format({ day: "numeric", month: "long", weekday: "long", hour: "2-digit", minute: "2-digit" });
const SHORT = format({ weekday: "short", hour: "2-digit", minute: "2-digit" });
const DATE = format({ day: "numeric", month: "long", year: "numeric" });
const at = (local) => instant(local.length === 16 ? `${local}:00` : local);

function toast(message, action, run) {
  toastBox.replaceChildren(h("span", {}, message), action ? h("button", { type: "button", onclick: run }, action) : "");
  toastBox.classList.add("open");
  clearTimeout(toast.timer);
  if (!action) toast.timer = setTimeout(() => toastBox.classList.remove("open"), 3000);
}

function confirmFirst(question, action) {
  return new Promise((resolve) => {
    const answer = (value) => () => { box.close(); box.remove(); resolve(value); };
    const box = h("dialog", { oncancel: answer(false) },
      h("p", {}, question),
      h("div", { className: "choices" },
        h("button", { type: "button", className: "quiet", onclick: answer(false) }, "Vazgeç"),
        h("button", { type: "button", className: "danger", onclick: answer(true) }, action)));
    document.body.append(box);
    box.showModal();
  });
}

const note = (kind, ...content) => h("div", { className: `note ${kind}`, role: kind === "bad" ? "alert" : "note" }, ...content);
const section = (title, ...content) => h("section", {}, h("h2", {}, title), ...content);
const facts = (rows) =>
  h("dl", { className: "facts" }, rows.map(([name, value]) => h("div", {}, h("dt", {}, name), h("dd", {}, value))));

// --- Hesap
let worker, calls = 0;
function calculate(job) {
  worker ??= new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
  const id = ++calls;
  return new Promise((resolve, reject) => {
    const answer = ({ data }) => {
      if (data.id !== id) return;
      stop();
      if (data.error) reject(new Error(data.error));
      else resolve(data.summary);
    };
    const failed = () => {
      stop();
      worker = undefined;
      reject(new Error("Hesap yapılamadı. Uygulamayı kapatıp yeniden aç."));
    };
    const stop = () => {
      worker?.removeEventListener("message", answer);
      worker?.removeEventListener("error", failed);
    };
    worker.addEventListener("message", answer);
    worker.addEventListener("error", failed);
    worker.postMessage({ id, ...job });
  });
}

/** Odds of one match: three numbers, null when empty. Throws when half filled or impossible. */
function readOdds(row) {
  const texts = row.text.map((t) => t.trim().replace(",", "."));
  if (texts.every((t) => !t)) return null;
  if (texts.some((t) => !t)) throw new Error(`${row.no}. maç: üç oranı da yazılmalı`);
  if (texts.some((t) => !/^\d+(\.\d+)?$/.test(t))) throw new Error(`${row.no}. maç: oranı 2,10 gibi yaz`);
  const odds = texts.map(Number), problem = checkOdds(odds);
  if (problem) throw new Error(`${row.no}. maç: ${problem}`);
  return odds;
}

const ready = (week) => week.rows.filter((r) => { try { return readOdds(r); } catch { return false; } }).length;

async function getWeek() {
  if (state.busy) return;
  state.busy = "getir";
  state.note = null;
  show();
  try {
    const found = await fetchWeek((day) => store.get("weeks", day));
    await store.put("weeks", found.week);
    state.week = found.week;
    if (found.oddsError) state.note = ["bad", `Maçlar geldi ama oranlar gelmedi, elle yazabilirsin. ${found.oddsError}`];
    else if (found.missing.length) {
      state.note = ["warn", `Yeni oranı bulunamayan maçlar: ${found.missing.join(", ")}. Bunları elle yazabilirsin.`];
    } else toast("15 maçın oranı geldi");
    navigator.storage?.persist?.();
    results = getResults(found.week.cycle);
  } catch (error) {
    state.note = ["bad", error.message];
  }
  state.busy = false;
  show();
}

/** Never rejects: the coupon works without past prizes, only the payout part is missing. */
async function getResults(cycle) {
  try {
    const rules = await (await fetch("data.json")).json();
    await fetchResults(rules, await store.all("results"), (week) => store.put("results", week));
    await store.put("settings", { key: "results", cycle }); // yarıda kalırsa yazılmaz, sonra tamamlanır
  } catch (error) {
    console.warn("Geçmiş ikramiyeler tamamlanamadı:", error.message);
  }
}

const resultsComplete = async (cycle) => (await store.get("settings", "results"))?.cycle === cycle;

async function makeCoupon() {
  if (state.busy) return;
  const { week } = state, { budget, target, most } = state.settings;
  state.note = null;
  let rows;
  try {
    if (!(budget >= 10)) throw new Error("En az 10 TL yazmalısın.");
    const problems = [];
    rows = week.rows.map(({ text: _, ...row }, i) => {
      try {
        return { ...row, odds: readOdds(week.rows[i]) };
      } catch (error) {
        problems.push(error.message);
        return row;
      }
    });
    if (problems.length) throw new Error(problems.join("\n"));
    if (rows.every((r) => !r.odds)) throw new Error("Hiç oran yok. Yukarıdaki Yenile tuşuna bas, oranlar kendiliğinden gelsin.");
    state.busy = "bekle"; // ilk kullanımda geçmiş haftaların inmesi 20 saniye kadar sürer
    show();
    await results;
    if (!(await resultsComplete(week.cycle))) await (results = getResults(week.cycle));
    const partial = !(await resultsComplete(week.cycle));
    state.busy = "hesapla";
    show();
    const summary = await calculate({
      week: { closes: week.closes, cycle: week.cycle, rows }, budget, target, most,
      results: await store.all("results"), day: today(),
    });
    const id = [week.closes, budget, target, shortHash(JSON.stringify(summary.coupons))].join("_");
    const played = (await store.get("coupons", id))?.played ?? [];
    await store.put("coupons", { id, created: Date.now(), played, closes: week.closes, budget, partial, summary });
    state.busy = false;
    location.hash = `#/sonuc/${encodeURIComponent(id)}`;
  } catch (error) {
    state.busy = false;
    state.note = ["bad", error.message];
    show();
    screen.querySelector(".note.bad")?.scrollIntoView({ block: "center" });
  }
}

/** Same coupons, same id: calculating twice does not fill the history with copies. */
function shortHash(text) {
  let a = 0x811c9dc5, b = 0x1b873593;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ text.charCodeAt(i), 0x5bd1e995);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

const saveSettings = () => store.put("settings", state.settings);

// --- Ekranlar
function installCard() {
  if (matchMedia("(display-mode: standalone)").matches || navigator.standalone || state.settings.noInstall) return null;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  return h("aside", { className: "install" },
    h("strong", {}, "Önce ana ekranına ekle"),
    h("p", {}, ios
      ? "Safari'de Paylaş tuşuna, sonra “Ana Ekrana Ekle”ye bas ve hep oradan aç. Buradaki kayıtlar oraya taşınmaz."
      : "Uygulama gibi açılır, internetsiz de çalışır. Tarayıcı menüsünde “Ana ekrana ekle”ye bas."),
    h("div", { className: "choices" },
      installPrompt && h("button", { type: "button", className: "small", onclick: () => installPrompt.prompt() }, "Ekle"),
      h("button", { type: "button", className: "quiet small", onclick: () => {
        state.settings.noInstall = true;
        saveSettings();
        show();
      } }, "Gizle")));
}

function remaining(closes) {
  const minutes = Math.floor((at(closes) - Date.now()) / 60_000);
  if (minutes < 0) return null;
  if (minutes < 60) return `${minutes} dakika kaldı`;
  return minutes < 2880 ? `${Math.floor(minutes / 60)} saat kaldı` : `${Math.floor(minutes / 1440)} gün kaldı`;
}

function couponScreen() {
  const { week, settings, busy } = state;
  const fetching = busy === "getir", waiting = busy === "bekle";
  const message = state.note && note(state.note[0], state.note[1]);
  const title = h("header", {}, h("h1", {}, "Kupon"),
    week && h("button", { type: "button", className: "quiet small", disabled: Boolean(busy), onclick: getWeek },
      fetching ? "Getiriliyor…" : "Yenile"));
  if (!week) {
    return [title, installCard(), message,
      h("div", { className: "empty" },
        h("h2", {}, "Bu haftanın maçlarını getir"),
        h("p", {}, "15 maç ve güncel oranları iddaa.com'dan gelir. Sonra tutarını yaz, kuponun hazırlansın."),
        h("button", { type: "button", className: "primary", disabled: Boolean(busy), onclick: getWeek },
          fetching ? "Getiriliyor…" : "Maçları ve oranları getir"))];
  }

  const left = remaining(week.closes);
  const amount = h("input", {
    id: "amount", type: "text", inputMode: "numeric", autocomplete: "off", maxLength: 6, value: String(settings.budget || ""),
    oninput: () => {
      amount.value = amount.value.replace(/\D/g, "");
      setBudget(Number(amount.value));
    },
  });
  const chips = AMOUNTS.map((value) =>
    h("button", { type: "button", onclick: () => { amount.value = value; setBudget(value); } }, words.thousands(value)));
  const setBudget = (value) => {
    settings.budget = value;
    amount.style.width = `${Math.max(amount.value.length, 1)}ch`;
    chips.forEach((chip, i) => chip.setAttribute("aria-pressed", AMOUNTS[i] === value));
    saveSettings();
  };
  setBudget(settings.budget);

  const counts = COUNTS.map((n) =>
    h("button", { type: "button", ariaPressed: settings.most === n, onclick: () => {
      settings.most = n;
      counts.forEach((c, i) => c.setAttribute("aria-pressed", COUNTS[i] === n));
      saveSettings();
    } }, n));
  const howMany = h("section", { className: "many", hidden: settings.target !== 15 },
    h("h2", {}, "En fazla kaç kupon doldurursun?"),
    h("p", { className: "muted" }, "Para aynı kalır. Kupon sayısı arttıkça 15 bilme şansı genelde artar, ama elle doldurman gerekir."),
    h("div", { className: "chips" }, counts));

  const onlyOne = h("p", { className: "note info", hidden: settings.target === 15 },
    "Bu seçenek tek kupon yapar. Birden fazla kupon için “Büyük ikramiyeyi kovala”yı seç.");

  const count = h("span", { className: "muted" });
  const recount = () => (count.textContent = `${ready(week)}/15 oran hazır`);
  recount();
  const matches = week.rows.map((row) => h("li", {},
    h("span", { className: "no" }, row.no),
    h("div", { className: "teams" }, h("span", {}, row.home), h("span", {}, row.away),
      h("time", { dateTime: `${row.kickoff}+03:00` }, SHORT.format(at(row.kickoff)))),
    h("div", { className: "odds" }, ["1", "X", "2"].map((symbol, i) => h("input", {
      type: "text", inputMode: "decimal", autocomplete: "off", maxLength: 6, value: row.text[i], placeholder: symbol,
      ariaLabel: `${row.home} - ${row.away}, ${symbol} oranı`,
      oninput: (event) => {
        row.text[i] = event.target.value;
        week.saved = Date.now();
        store.put("weeks", week);
        recount();
      },
    })))));

  return [title, installCard(), message,
    left
      ? h("p", { className: "closing" }, h("span", {}, "Son oynama ", h("strong", {}, LONG.format(at(week.closes)))), h("span", { className: "left" }, left))
      : note("bad", "Bu hafta kapandı, artık oynanamaz. Yeni liste açılınca Yenile tuşuna bas."),
    h("section", { className: "money" },
      h("label", { htmlFor: "amount" }, "En fazla yatıracağın tutar"),
      h("div", { className: "amount" }, amount, h("span", {}, "TL")),
      h("div", { className: "chips" }, chips)),
    h("fieldset", {}, h("legend", {}, "Nasıl bir kupon istersin?"),
      Object.keys(GOALS).sort((a, b) => (a === "15" ? -1 : b === "15" ? 1 : a - b)).map((key) => h("label", { className: "goal" },
        h("input", { type: "radio", name: "goal", checked: settings.target === Number(key),
          onchange: () => { settings.target = Number(key); howMany.hidden = key !== "15"; onlyOne.hidden = key === "15"; saveSettings(); } }),
        h("span", {}, h("strong", {}, GOALS[key][0]), h("small", {}, GOALS[key][1]))))),
    howMany, onlyOne,
    h("section", {},
      h("div", { className: "row" }, h("h2", {}, "Maçlar"), count),
      h("div", { className: "heads", ariaHidden: "true" }, h("span", {}, "1"), h("span", {}, "X"), h("span", {}, "2")),
      h("ol", { className: "matches" }, matches)),
    h("div", { className: "action" },
      waiting && h("p", { className: "muted", role: "status" }, "Geçmiş ikramiyeler iniyor. İlk sefer yarım dakika kadar sürebilir."),
      h("button", { type: "button", className: "primary", disabled: Boolean(busy), onclick: makeCoupon },
        waiting ? "Hazırlanıyor…" : busy === "hesapla" ? "Hesaplanıyor…" : "Kuponu hesapla"))];
}

function slip(rows, marks) {
  return h("ol", { className: "slip" }, rows.map((row, i) => h("li", {},
    h("span", { className: "no" }, row.no),
    h("div", { className: "teams" }, h("span", {}, `${row.home} - ${row.away}`), h("small", {}, words.meaning(row, marks[i]))),
    h("div", { className: "marks", role: "img", ariaLabel: `İşaretle: ${[...marks[i]].join(" ve ")}` },
      [..."1X2"].map((x) => h("span", { className: marks[i].includes(x) ? "on" : "" }, x))))));
}

/** One of several coupons: folds open, and can be ticked off once it has been played. */
function packItem(coupon, marks, i) {
  const s = coupon.summary, done = h("span", { className: "done" });
  const mark = () => (done.textContent = coupon.played?.includes(i) ? "Oynandı" : "");
  mark();
  return h("details", { className: "ticket" },
    h("summary", {}, h("span", {}, h("strong", {}, `Kupon ${i + 1}`),
      h("small", {}, `${words.money(columns(marks) * s.price)} · ${columns(marks)} kolon`)), done),
    slip(s.rows, marks),
    h("label", { className: "played" }, h("input", { type: "checkbox", checked: Boolean(coupon.played?.includes(i)),
      onchange: (event) => {
        const others = (coupon.played ?? []).filter((n) => n !== i);
        coupon.played = event.target.checked ? [...others, i] : others;
        store.put("coupons", coupon);
        mark();
      } }), `Bu kuponu oynadım`));
}

function resultScreen(coupon) {
  const s = coupon.summary, chance = words.chances(s), r = s.returns;
  const coupons = store.couponsOf(s), pack = coupons.length > 1, unit = pack ? "haftada" : "kuponda";
  const gain = words.packGain(s);
  const percent = (p) => `%${words.round(100 * p)}`;
  const back = h("button", { type: "button", className: "back", ariaLabel: "Geri", onclick: () =>
    (history.length > 1 ? history.back() : (location.hash = "#/kupon")) }, "‹");
  const legend = ["nothing", "partial", "profit"].filter((k) => chance[k] || k === "profit");
  return [
    h("header", {}, back, h("h1", {}, pack ? "Kuponların" : "Kuponun")),
    h("div", { className: "total" },
      h("span", { className: "muted" }, "Tutar"),
      h("strong", {}, words.money(s.cost)),
      h("span", { className: "muted" }, `${pack ? `${coupons.length} kupon · ` : ""}${s.columns} kolon · ${s.target === 15 ? "15 bilmeye" : `en az ${s.target} bilmeye`} oynar`),
      h("span", { className: "muted" }, `${DATE.format(at(coupon.closes))} kapanışlı hafta`)),
    at(coupon.closes) < Date.now() && note("warn", "Bu hafta kapandı, artık oynanamaz."),
    s.withoutOdds.length > 0 && note("warn",
      `Şu maçların oranı yok: ${s.withoutOdds.join(", ")}. Bunlarda tahmin çok daha zayıf, oranlarını yazarsan kupon daha sağlam olur.`),
    s.capped && note("info", pack
      ? "Bu kadar kupona bundan fazlası sığmıyor, paranın kalanını kullanmadım."
      : "Bir kupona bundan fazlası sığmıyor, paranın kalanını kullanmadım."),
    gain && h("div", { className: "note good" }, rich(gain)),
    pack
      ? section(`Doldurman gereken ${coupons.length} kupon`,
          h("p", { className: "muted" }, "İşaretleri görmek için kupona dokun. Yukarıdaki şans hepsini oynarsan geçerli."),
          coupons.map((marks, i) => packItem(coupon, marks, i)))
      : section("İşaretleyeceklerin", slip(s.rows, coupons[0])),
    section("Tutma şansın",
      h("p", {}, pack ? "Bu kuponların hepsini 100 hafta oynasan:" : "Böyle 100 kupon oynasan:"),
      h("div", { className: "bar", ariaHidden: "true" }, ["nothing", "partial", "profit"].map((k) => {
        const part = h("span", { className: k });
        part.style.flexGrow = chance[k];
        return part;
      })),
      h("ul", { className: "legend" }, chance.lines.map((line, i) => h("li", { className: legend[i] }, h("span", {}, rich(line))))),
      h("p", {}, rich(words.topPrize(s)))),
    section("Ne kadar kazanırsın?",
      coupon.partial && r && note("warn", "Geçmiş ikramiyelerin bir kısmı indirilemedi, bu tahmin eksik veriyle yapıldı. İnternet varken yeniden hesapla."),
      words.winnings(s).map((line) => h("p", {}, rich(line))),
      note("info", "Kaybetsen de üzülmeyeceğin parayla oyna.")),
    s.curve.length > 1 && section("Daha az ya da çok yatırsan",
      h("p", { className: "muted" }, s.target === 15 ? "15 bilme şansı" : `En az ${s.target} bilme şansı`),
      facts(s.curve.map((c) => [words.money(c.cost), words.oneIn(c.chance, unit)]))),
    h("details", {}, h("summary", {}, "Ayrıntılı sayılar"),
      facts([15, 14, 13, 12].map((k) => [pack ? `En iyi kupon ${k} doğru` : `Tam ${k} doğru`, words.oneIn(s.hits[k], unit)])),
      r && facts([
        ["Parayı çıkaramama", percent(r.lossChance)],
        ["Ortalama ödeme", `${words.money(r.low)} – ${words.money(r.high)}`],
        ["Bunda 14 ve 15'in payı", percent(r.bigShare)],
        [`${r.season.weeks} haftanın ortadaki sonucu`, words.money(r.season.median)],
      ]),
      h("p", { className: "muted" }, r
        ? `Vergi düşüldü. ${words.rollover(r.rollover)} Favorilerin kazandığı haftalarda ikramiye daha çok kişiye bölünür; gerçek ortalama alt sınıra yakın olabilir. Bu bir kazanç vaadi değildir.`
        : s.noReturns),
      h("h3", {}, "Sonuç ihtimalleri (%)"),
      h("table", {},
        h("thead", {}, h("tr", {}, ["Maç", "1", "X", "2"].map((t) => h("th", { scope: "col" }, t)))),
        h("tbody", {}, s.rows.map((row, i) => h("tr", {}, h("th", { scope: "row" }, `${row.no}. ${row.home} - ${row.away}`),
          s.probs[i].map((p) => h("td", {}, words.round(100 * p)))))))),
    h("button", { type: "button", className: "danger wide", onclick: async () => {
      if (!(await confirmFirst(pack ? "Bu kuponlar geçmişten silinsin mi?" : "Bu kupon geçmişten silinsin mi?", "Sil"))) return;
      await store.remove("coupons", coupon.id);
      location.replace("#/gecmis");
    } }, pack ? "Kuponları sil" : "Kuponu sil"),
  ];
}

async function historyScreen() {
  const coupons = (await store.all("coupons")).sort((a, b) => b.created - a.created);
  const title = h("header", {}, h("h1", {}, "Geçmiş"));
  if (!coupons.length) {
    return [title, h("div", { className: "empty" }, h("h2", {}, "Henüz kupon yok"),
      h("p", {}, "Hesapladığın her kupon buraya kaydedilir ve internetsiz de açılır."))];
  }
  const groups = Map.groupBy ? Map.groupBy(coupons, (c) => c.closes) : coupons.reduce(
    (map, c) => map.set(c.closes, [...(map.get(c.closes) ?? []), c]), new Map());
  return [title, ...[...groups].map(([closes, items]) => section(`${DATE.format(at(closes))} haftası`,
    h("ul", { className: "history" }, items.map((c) => h("li", {}, h("a", { href: `#/sonuc/${encodeURIComponent(c.id)}` },
      h("span", {}, h("strong", {}, GOALS[c.summary.target][0]),
        h("small", {}, `${SHORT.format(c.created)} hesaplandı · ${store.couponsOf(c.summary).length} kupon`)),
      h("span", { className: "price" }, words.money(c.summary.cost))))))))];
}

async function saveBackup() {
  const file = new File([JSON.stringify(await store.backup())], `toto-kupon-yedek-${today()}.json`, { type: "application/json" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      return await navigator.share({ files: [file] });
    } catch (error) {
      if (error.name === "AbortError") return; // kullanıcı vazgeçti
    }
  }
  const url = URL.createObjectURL(file);
  h("a", { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  toast("Yedek dosyası indirildi");
}

async function loadBackup(event) {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file) return;
  try {
    const data = store.readBackup(await file.text());
    await store.restore(data);
    await loadWeek();
    toast(`${data.coupons.length} kayıt yedekten eklendi`);
  } catch (error) {
    toast(error.message);
  }
}

function settingsScreen() {
  const picker = h("input", { type: "file", accept: ".json,application/json", hidden: true, onchange: loadBackup });
  return [
    h("header", {}, h("h1", {}, "Ayarlar")),
    section("Kayıtların",
      h("p", {}, "Maçlar, oranlar ve kuponlar yalnız bu telefonda durur. Telefon değişirse ya da tarayıcı verisi silinirse gider; arada bir yedek al."),
      h("button", { type: "button", className: "quiet wide", onclick: saveBackup }, "Yedek al"),
      h("button", { type: "button", className: "quiet wide", onclick: () => picker.click() }, "Yedekten geri yükle"), picker),
    section("Nasıl çalışır?",
      h("p", {}, "Maçların ihtimalini bahis oranlarından çıkarır ve yazdığın tutara en uygun işaretleri bulur. Oranlar yalnız sen tuşa basınca iddaa.com'dan alınır."),
      h("p", {}, "Uygulama senin yerine bahis oynamaz ve kazanç vaat etmez. Resmi bir uygulama değildir, iddaa.com ya da Spor Toto ile bağlantısı yoktur."),
      note("info", "18 yaşından küçükler oynayamaz. Kaybetsen de üzülmeyeceğin parayla oyna.")),
  ];
}

// --- Gezinme
let drawn = 0, drawnHash = null;
async function show() {
  const turn = ++drawn, [, page = "kupon", id] = location.hash.split("/");
  let content, tab = page;
  if (page === "gecmis") content = await historyScreen();
  else if (page === "ayarlar") content = settingsScreen();
  else if (page === "sonuc") {
    const coupon = await store.get("coupons", decodeURIComponent(id ?? ""));
    if (!coupon) return location.replace("#/gecmis");
    content = resultScreen(coupon);
    tab = null;
  } else {
    content = couponScreen();
    tab = "kupon";
  }
  if (turn !== drawn) return; // bu arada başka ekrana geçildi
  // Aynı ekran tazelenirken açık bölümler açık kalsın
  const folds = drawnHash === location.hash ? [...screen.querySelectorAll("details")].map((d) => d.open) : [];
  drawnHash = location.hash;
  screen.replaceChildren(...content.filter(Boolean));
  screen.querySelectorAll("details").forEach((d, i) => (d.open = folds[i] ?? d.open));
  for (const link of document.querySelectorAll("#tabs a")) {
    if (link.hash === `#/${tab}`) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

async function loadWeek() {
  state.week = (await store.all("weeks")).sort((a, b) => b.closes.localeCompare(a.closes))[0] ?? null;
}

let touched = false;
addEventListener("pointerdown", () => (touched = true), { once: true });

function watchUpdates() {
  if (!("serviceWorker" in navigator)) return;
  const hadOne = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.register("sw.js").then((registration) => {
    const offer = () => {
      if (!registration.waiting || !navigator.serviceWorker.controller) return;
      const update = () => registration.waiting?.postMessage("güncelle");
      if (touched) toast("Yeni sürüm hazır", "Güncelle", update);
      else update(); // henüz bir şeye dokunulmadıysa sormadan geç
    };
    offer();
    registration.addEventListener("updatefound", () =>
      registration.installing?.addEventListener("statechange", offer));
    document.addEventListener("visibilitychange", () => document.hidden || registration.update().catch(() => {}));
  }).catch((error) => console.warn("Çevrimdışı kullanım açılamadı:", error.message));
  navigator.serviceWorker.addEventListener("controllerchange", () => hadOne && location.reload());
}

// Arka plandan dönünce kalan süre ve "kapandı" uyarısı eskimiş olabilir
document.addEventListener("visibilitychange", () => {
  const typing = document.activeElement?.matches("input[type=text]");
  if (!document.hidden && !state.busy && !typing && !document.querySelector("dialog")) show();
});
addEventListener("hashchange", async () => {
  await show();
  scrollTo(0, 0);
});
addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  if (!location.hash || location.hash === "#/kupon") show();
});

try {
  Object.assign(state.settings, await store.get("settings", "main"));
  await loadWeek();
  await show();
} catch (error) {
  screen.replaceChildren(note("bad", `Telefonun veritabanı açılamadı. Gizli sekmedeysen normal sekmede aç. (${error?.message ?? error})`));
}
watchUpdates();
