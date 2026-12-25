// Wyciąg miesięczny Inteligo (HTML z maila, iso-8859-2). Jeden plik niesie kilka rachunków
// (prywatny + oszczędnościowy). Operacja = dwa wiersze tabeli:
//   data księgowania | numer | typ | kwota | saldo
//   data waluty      | opis
// Numery rachunków i telefonów nie wychodzą poza ten moduł (rachunek wchodzi tylko do hasha).
const { parseAmount, parseDate } = require('./csv');

const czyInteligo = (text) => /<html/i.test(text.slice(0, 500)) && /RACHUNEK INTELIGO/i.test(text);

const ENCJE = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', oacute: 'ó', Oacute: 'Ó' };
function tekst(html) {
  return html.replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);?/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&(\w+);?/g, (cale, n) => (n in ENCJE ? ENCJE[n] : cale))
    .replace(/\u00a0/g, ' ').trim();
}
const scisnij = (s) => s.replace(/\s+/g, ' ').trim();

// Kto po drugiej stronie i za co. Karta/BLIK: „Lokalizacja: SKLEP MIASTO Nr ref: …".
// Przelew: „TYTUŁ   <nr rachunku>   NAZWA ADRES   Ref…" (kolumny dzieli kilka spacji).
function rozbierzOpis(opis) {
  const karta = opis.match(/Lokalizacja:\s*(.*?)\s*(?:Nr ref|$)/);
  if (karta) return { kontrahent: scisnij(karta[1]).replace(/ PL$/, '') || null, tytul: null };
  const telefon = opis.match(/DO:\s*([\d*]{9,})/);
  const czesci = opis.split(/\s{2,}/).map((s) => s.trim()).filter(Boolean)
    .filter((s) => !/^(Ref\. wł|Data dokumentu)/.test(s));
  const nr = czesci.findIndex((s) => /^(?:[A-Z]{2})?[\dA-Z ]{14,34}$/.test(s) && s.replace(/\D/g, '').length >= 10);
  if (nr < 0) return { kontrahent: null, tytul: bezNumerow(scisnij(opis)) || null };
  let kontrahent = scisnij(czesci.slice(nr + 1).join(' ')).replace(/(UL\.|\s(UL|AL|PL|OS)\.? ).*$/, '').trim()
    .replace(/\s\d{2}-\d{3}\s.*$/, '');
  kontrahent = kontrahent.replace(/SPÓŁKA Z OGRANICZONĄ ODPOWIEDZIALNOŚCIĄ/i, 'SP. Z O.O.');
  if (/^ODBIORCA PRZELEWU NA TELEFON/.test(kontrahent) && telefon) {
    kontrahent = `NA TELEFON *${telefon[1].slice(-3)}`;
  }
  return { kontrahent: kontrahent || null, tytul: bezNumerow(scisnij(czesci.slice(0, nr).join(' '))) || null };
}
const bezNumerow = (s) => s.replace(/\b(OD|DO):\s*[\d*]{9,}/g, '').replace(/\d{9,}/g, '').replace(/\s+/g, ' ').trim();

// Przelew do siebie: posiadacz rachunku z nagłówka wyciągu jest też drugą stroną operacji.
function czyWlasne(typ, tytul, kontrahent, posiadacz) {
  if (/^AUTOOSZCZ/.test(typ) || /^PRZELEW W[ŁL]ASNY/.test(tytul || '')) return true;
  const slowa = new Set((kontrahent || '').toUpperCase().split(/[^\p{L}]+/u));
  return posiadacz.length >= 2 && posiadacz.every((s) => slowa.has(s));
}

function parseSekcja(html, rachunek, posiadacz) {
  const wiersze = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map((m) => [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((k) => tekst(k[1])));
  const out = [];
  for (let i = 0; i < wiersze.length; i++) {
    const a = wiersze[i], b = wiersze[i + 1];
    if (a.length !== 5 || !parseDate(a[0]) || !/^\d+$/.test(a[1])) continue;
    if (!b || b.length !== 2) throw new Error(`Wyciąg Inteligo: operacja ${a[1]} bez opisu`);
    const typ = scisnij(a[2]);
    const { kontrahent, tytul } = rozbierzOpis(b[1]);
    out.push({
      transaction_date: parseDate(b[0]), booking_date: parseDate(a[0]),
      amount: parseAmount(a[3]), currency: 'PLN',
      counterparty: kontrahent, title: [typ, tytul].filter(Boolean).join(' — '),
      balance: parseAmount(a[4]), iban: rachunek, ref: a[1],
      wlasne: czyWlasne(typ, tytul, kontrahent, posiadacz),
    });
    i++;
  }
  return out;
}

// Saldo po każdej operacji musi wynikać z poprzedniego. Przerwa = parser coś zgubił albo plik
// jest uszkodzony; wtedy lepiej nie wczytać nic niż wczytać rok z dziurą.
function sprawdzSaldo(ops) {
  for (let i = 1; i < ops.length; i++) {
    const oczekiwane = Math.round((ops[i - 1].balance + ops[i].amount) * 100);
    if (oczekiwane !== Math.round(ops[i].balance * 100)) {
      throw new Error(`Wyciąg Inteligo: saldo nie zgadza się przy operacji ${ops[i].ref}`);
    }
  }
}

function parseInteligo(html) {
  const naglowek = html.match(/class=['"]header-right['"]>\s*([^<]+)</i);
  const posiadacz = naglowek ? tekst(naglowek[1]).toUpperCase().split(/[^\p{L}]+/u).filter(Boolean) : [];
  const out = [];
  for (const sekcja of html.split(/Numer rachunku:/i).slice(1)) {
    const rachunek = (sekcja.match(/^[\s\d]+/) || [''])[0].replace(/\D/g, '');
    const ops = parseSekcja(sekcja, rachunek, posiadacz);
    sprawdzSaldo(ops);
    out.push(...ops);
  }
  if (!out.length) throw new Error('Wyciąg Inteligo: nie znaleziono żadnej operacji');
  return out;
}

module.exports = { czyInteligo, parseInteligo };
