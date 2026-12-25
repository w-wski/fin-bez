#!/usr/bin/env node
// Reguły uzgadniania wyciągu z księgą (src/uzgadnianie.js), bez bazy.
const { klucz, czyBankomat, dopasuj, mozeWpisanyWCzesciach, grupuj } = require('../src/uzgadnianie');

let bledy = 0;
const rowne = (a, b, opis) => {
  if (JSON.stringify(a) === JSON.stringify(b)) return console.log('OK  ', opis);
  bledy++; console.error('BŁĄD', opis, '→', JSON.stringify(a));
};
const B = (id, amount, d, counterparty = 'SKLEP', title = 'ZAKUP') => ({ id, amount, transaction_date: d, counterparty, title });
const W = (id, amount, d, nad = {}) => ({ id, amount: String(amount), tx_date: d, type: 'WYDATEK', payment_method: null, category_id: 7, ...nad });
const skrot = (r) => ({ pewne: r.pewne.map(([b, w]) => [b.id, w.id]), niej: r.niejednoznaczne.map((x) => x.id), reszta: r.reszta.map((x) => x.id) });

rowne(skrot(dopasuj([B(1, -10, '2026-06-01')], [W(5, '10.00', '2026-06-04')])), { pewne: [[1, 5]], niej: [], reszta: [] }, 'jedna para w ±3 dni → pewna');
rowne(skrot(dopasuj([B(1, -10, '2026-06-01')], [W(5, 10, '2026-06-05')])).reszta, [1], '4 dni różnicy → bez pary');
rowne(skrot(dopasuj([B(1, -10, '2026-06-01'), B(2, -10, '2026-06-02')], [W(5, 10, '2026-06-01')])),
  { pewne: [], niej: [1, 2], reszta: [] }, 'jeden wpis, dwie operacje → decyduje człowiek');
rowne(skrot(dopasuj([B(1, -10, '2026-06-01')], [W(5, 10, '2026-06-01'), W(6, 10, '2026-06-01')])).niej, [1], 'dwa wpisy, jedna operacja → decyduje człowiek');
rowne(skrot(dopasuj([B(1, -10, '2026-06-01')], [W(5, 10, '2026-06-01', { payment_method: 'GOTÓWKA' })])).reszta, [1], 'wpis gotówkowy nie jest operacją z konta');
rowne(skrot(dopasuj([B(1, 10, '2026-06-01')], [W(5, 10, '2026-06-01')])).reszta, [1], 'wpływ nie łączy się z wydatkiem');
rowne(skrot(dopasuj([B(1, -10, '2026-06-01')], [W(5, 10, '2026-06-01', { type: 'TRANSFER' })])).pewne, [[1, 5]], 'rata zapisana jako transfer pasuje');

const bankomat = B(1, -200, '2026-06-01', 'UL. X 1', 'WYPŁATA W BANKOMACIE-KOD MOBILNY');
rowne(czyBankomat(bankomat), true, 'bankomat rozpoznany');
rowne(czyBankomat(B(1, -5, '2026-06-01', 'X', 'PROW.WYPŁ.W BANK.-KOD MOBILNY')), false, 'prowizja za wypłatę to nie wypłata');
rowne(skrot(dopasuj([bankomat], [W(5, 200, '2026-06-01')])).reszta, [1], 'wypłata z bankomatu nie łączy się z zakupem za tę samą kwotę');

rowne(klucz(B(1, -1, '', 'ZABKA Z123 K.1 CIESZYN')) === klucz(B(1, -1, '', 'ZABKA Z9 K.2 BRENNA')), true, 'ta sama sieć w dwóch miastach → jeden klucz');
rowne(klucz(B(1, -1, '', 'APTEKA A')) === klucz(B(1, -1, '', 'APTEKA B')), false, 'różne sklepy → różne klucze');

rowne(klucz(B(1, -1, '', 'NA TELEFON *111')) === klucz(B(1, -1, '', 'NA TELEFON *222')), false, 'przelewy na dwa telefony → różne klucze');

rowne(mozeWpisanyWCzesciach(B(1, -50, '2026-06-01'), 7, [W(5, 30, '2026-06-01')]), true, 'mniejszy wpis tej kategorii obok → nie księguj automatem');
rowne(mozeWpisanyWCzesciach(B(1, -50, '2026-06-01'), 7, [W(5, 30, '2026-06-01', { category_id: 8 })]), false, 'inna kategoria nie blokuje');

const g = grupuj([B(1, -0.1, '2026-06-01'), B(2, -0.2, '2026-06-02'), B(3, 9, '2026-06-03')],
  [{ amount: -5, counterparty: 'SKLEP', type: 'TRANSFER', category_id: 4 }]);
rowne(g.map((x) => [x.kierunek, x.suma, x.typ, x.category_id, x.wiersze.length]),
  [['+', 9, 'PRZYCHÓD', null, 1], ['-', -0.3, 'TRANSFER', 4, 2]], 'grupy: suma bez błędu float, podpowiedź z historii tylko dla tego kierunku');

process.exit(bledy ? 1 : 0);
