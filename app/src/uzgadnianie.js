// Uzgadnianie wyciągu z księgą: CZYSTE funkcje (zero SQL), testowane bez bazy.
// Trasy: routes/imports-uzgodnij.js. Zasady: docs/superpowers/specs/2026-12-25-zamkniecie-2026-design.md
const DNI = 3;
const TYPY = ['WYDATEK', 'PRZYCHÓD', 'TRANSFER'];
const WYJASNIENIA = ['WLASNE', 'WPISANE'];

// Sieci, w których miasto i numer sklepu nic nie wnoszą: Żabka w Cieszynie = Żabka w Brennej.
const SIECI = ['BIEDRONKA', 'ZABKA', 'MCDONALD', 'LIDL', 'KAUFLAND', 'ORLEN', 'ROSSMANN', 'DECATHLON',
  'CASTORAMA', 'PEPCO', 'ALLEGRO', 'INPOST', 'BOLT', 'SANTANDERCONSUMER', 'POCZTA POLSKA', 'WIARUS BIS',
  'CINEMA CITY', 'T MOBILE', 'KEBAB'];

const grosze = (v) => Math.round(Math.abs(Number(v)) * 100);
const dzien = (d) => Date.parse(`${String(d).slice(0, 10)}T00:00:00Z`) / 86400000;
const kierunek = (bt) => (Number(bt.amount) < 0 ? '-' : '+');

// Stały klucz kontrahenta: bez numerów, adresów www i interpunkcji.
function klucz(bt) {
  // Przelew na telefon: końcówka numeru to jedyne, co odróżnia odbiorców.
  if (/^NA TELEFON \*\d+$/.test(bt.counterparty || '')) return bt.counterparty;
  const s = String(bt.counterparty || bt.title || '').toUpperCase()
    .replace(/HTTPS?:\/\/|WWW\./g, ' ').replace(/\d/g, '').replace(/[^\p{L} ]/gu, ' ')
    .replace(/\s+/g, ' ').trim();
  return (SIECI.find((x) => s.includes(x)) || s).slice(0, 64);
}

const czyBankomat = (bt) => Number(bt.amount) < 0 && /WYP[ŁL]ATA\b.*BANKOMA/i.test(bt.title || '');

// Kandydaci: ta sama kwota i kierunek, ±3 dni. Wpis gotówkowy nigdy nie jest operacją z konta.
function kandydaci(bt, wpisy) {
  const typ = kierunek(bt) === '-' ? 'WYDATEK' : 'PRZYCHÓD';
  return wpisy.filter((w) => w.payment_method !== 'GOTÓWKA'
    && (w.type === typ || w.type === 'TRANSFER')
    && grosze(w.amount) === grosze(bt.amount)
    && Math.abs(dzien(w.tx_date) - dzien(bt.transaction_date)) <= DNI);
}

// pewne: [bank, wpis] jednoznaczne w obie strony · niejednoznaczne: bank + kandydaci · reszta.
function dopasuj(banki, wpisy) {
  const zKand = banki.map((bt) => ({ bt, kand: czyBankomat(bt) ? [] : kandydaci(bt, wpisy) }));
  const ile = new Map();
  for (const { kand } of zKand) for (const w of kand) ile.set(w.id, (ile.get(w.id) || 0) + 1);
  const pewne = [], niejednoznaczne = [], reszta = [];
  for (const { bt, kand } of zKand) {
    if (!kand.length) reszta.push(bt);
    else if (kand.length === 1 && ile.get(kand[0].id) === 1) pewne.push([bt, kand[0]]);
    else niejednoznaczne.push({ ...bt, kandydaci: kand });
  }
  return { pewne, niejednoznaczne, reszta };
}

// Zakupy z jednej płatności bywają wpisane w częściach. Wolny wpis tej samej kategorii na
// mniejszą kwotę obok w kalendarzu = nie księguj automatem, bo wydatek policzyłby się dwa razy.
function mozeWpisanyWCzesciach(bt, categoryId, wpisy) {
  return wpisy.some((w) => w.payment_method !== 'GOTÓWKA' && w.category_id === categoryId
    && w.type === (kierunek(bt) === '-' ? 'WYDATEK' : 'PRZYCHÓD')
    && grosze(w.amount) < grosze(bt.amount)
    && Math.abs(dzien(w.tx_date) - dzien(bt.transaction_date)) <= DNI);
}

// Grupy po kontrahencie, największe kwoty na górze. Podpowiedź = najczęstsza dotychczasowa
// decyzja przy tym samym kontrahencie (historia: połączone już operacje z kategorią i typem).
function grupuj(reszta, historia) {
  const glosy = new Map();
  for (const h of historia) {
    if (!h.category_id) continue;
    const k = kierunek(h) + klucz(h), w = `${h.type}|${h.category_id}`;
    if (!glosy.has(k)) glosy.set(k, new Map());
    glosy.get(k).set(w, (glosy.get(k).get(w) || 0) + 1);
  }
  const grupy = new Map();
  for (const bt of reszta) {
    const id = kierunek(bt) + klucz(bt);
    if (!grupy.has(id)) {
      const top = [...(glosy.get(id) || [])].sort((a, b) => b[1] - a[1])[0];
      const [typ, kat] = top ? top[0].split('|') : [kierunek(bt) === '-' ? 'WYDATEK' : 'PRZYCHÓD', null];
      grupy.set(id, { klucz: klucz(bt), kierunek: kierunek(bt), nazwa: bt.counterparty || bt.title || '(bez opisu)',
        typ, category_id: kat ? Number(kat) : null, suma: 0, wiersze: [] });
    }
    const g = grupy.get(id);
    g.suma = (Math.round(g.suma * 100) + Math.round(Number(bt.amount) * 100)) / 100;
    g.wiersze.push(bt);
  }
  return [...grupy.values()].sort((a, b) => Math.abs(b.suma) - Math.abs(a.suma));
}

module.exports = { TYPY, WYJASNIENIA, klucz, kierunek, czyBankomat, dopasuj, mozeWpisanyWCzesciach, grupuj };
