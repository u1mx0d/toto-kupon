// The result in everyday Turkish; same sentences as report/plain.py. **...** marks bold text.

/** Round half to even, like Python. */
export function round(value) {
  const r = Math.round(value);
  return Math.abs(value % 1) === 0.5 && r % 2 ? r - 1 : r;
}

export const thousands = (value) =>
  String(round(value)).replace(/\B(?=(\d{3})+$)/g, ".");
export const money = (value) => `${thousands(value)} TL`;
/** Odds as people write them: 1,50. */
export const decimal = (value) => value.toFixed(2).replace(".", ",");

export function meaning(row, marks) {
  return {
    "1": `${row.home} kazanır`,
    "X": "Berabere biter",
    "2": `${row.away} kazanır`,
    "1X": `${row.home} yenilmez`,
    "X2": `${row.away} yenilmez`,
    "12": "Biri kazanır, berabere bitmez",
    "1X2": "Ne olursa olsun tutar",
  }[marks];
}

/** Several coupons are played as one week, so then the unit is weeks. */
export const isPack = (s) => s.coupons?.length > 1;
const unitOf = (s) => (isPack(s) ? "haftada" : "kuponda");

export function oneIn(p, unit = "kuponda") {
  if (p <= 0) return "imkânsız";
  if (p > 0.67) return p > 0.95 ? "neredeyse her seferinde" : `100 ${unit} ${round(100 * p)}`;
  return `${thousands(1 / p)} ${unit} 1`;
}

function howOften(p) {
  const weeks = 1 / p;
  if (weeks < 1.5) return "neredeyse her hafta";
  if (weeks < 52) return `ortalama ${round(weeks)} haftada bir`;
  return `ortalama ${thousands(weeks / 52)} yılda bir`;
}

/** What happens to 100 coupons like this one: {nothing, partial, profit, lines}; counts add up to 100. */
export function chances(s) {
  const nothing = round(100 * s.hits.slice(0, 12).reduce((a, b) => a + b, 0)), rest = 100 - nothing;
  const lines = [`**${nothing} tanesi** hiç para kazandırmaz.`];
  if (!s.returns) {
    lines.push(`**${rest} tanesi** 12 ya da daha fazla maç bilir ve ikramiye alır.`);
    return { nothing, partial: rest, profit: 0, lines };
  }
  const back = Math.min(round(100 * (1 - s.returns.lossChance)), rest), small = rest - back;
  if (small) lines.push(`**${small} tanesi** ikramiye getirir ama verdiğin parayı çıkarmaz.`);
  lines.push(
    back
      ? `**${back} tanesi** verdiğin parayı çıkarır ya da kazandırır.`
      : `Verdiğin parayı çıkaran ${isPack(s) ? "hafta" : "kupon"} **100 taneden 1 tane bile değil**.`,
  );
  return { nothing, partial: small, profit: back, lines };
}

export function topPrize(s) {
  const p = s.hits[15];
  return (
    `15 maçın hepsini bilmek çok zor: böyle yaklaşık **${oneIn(p, unitOf(s))}** tutar. ` +
    `Her hafta oynasan ${howOften(p)} demek.`
  );
}

function rounded(value) {
  const step = value < 1000 ? 10 : value < 10_000 ? 100 : 1000;
  return money(step * round(value / step));
}

/** How much the extra coupons add, or null when one coupon is just as good. */
export function packGain(s) {
  const ratio = s.single ? s.hits[15] / s.single : 1;
  if (!isPack(s) || ratio < 1.01) return null;
  return `15 bilme şansın **${decimal(ratio)} kat**: tek kuponla ${oneIn(s.single, "haftada")}, bu paketle ${oneIn(s.hits[15], "haftada")}.`;
}

export function winnings(s) {
  if (!s.returns) return [s.noReturns];
  const { typicalWin, cost, median, season } = s.returns, ratio = typicalWin / cost;
  const compared =
    ratio < 0.85 ? "kupon parandan az" : ratio <= 1.15 ? "kupon paran kadar" : "kupon parandan fazla";
  const losers = Math.trunc(10 * season.lossChance + 1e-9);
  const lines = [
    median === 0
      ? "Büyük ihtimalle **hiçbir şey**."
      : "Sık sık küçük bir ikramiye çıkar, ama bu kazançlı olduğun anlamına gelmez.",
    `İkramiye çıkarsa genelde **${rounded(typicalWin)} civarı**, yani ${compared}.`,
  ];
  if (losers) {
    lines.push(
      `${season.weeks} hafta böyle oynarsan ${money(season.cost)} harcarsın. ` +
        `10 kişiden **en az ${losers} kişi** bunu zararda bitirir.`,
    );
  }
  return lines;
}

export function rollover(amounts) {
  if (!amounts) return "Önceki haftanın sonucu bilinmiyor; varsa devreden para hesaba katılmadı.";
  const parts = [15, 14, 13, 12].filter((t) => amounts[t]).map((t) => `${t} bilenlere ${money(amounts[t])}`);
  return parts.length ? `Devreden: ${parts.join(", ")}.` : "Bu haftaya devreden para yok.";
}
