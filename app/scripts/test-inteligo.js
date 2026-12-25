#!/usr/bin/env node
// Wyciąg HTML Inteligo na danych ZMYŚLONYCH: dwa rachunki, polskie znaki, saldo, hash.
const iconv = require('iconv-lite');
const { parseBankFile } = require('../src/banks');

let bledy = 0;
const ok = (w, opis) => { if (w) return console.log('OK  ', opis); bledy++; console.error('BŁĄD', opis); };

const op = (ks, nr, typ, kw, saldo, wal, opis) => `<tr class='r1'>\n<td>${ks}</td>\n<td class='nr'>${nr}</td>\n<td>${typ}</td>
<td>${kw}</td>\n<td class='last'>${saldo}</td>\n</tr>\n<tr>\n<td>${wal}</td>\n<td colspan='4'>\n${opis}\n</td>\n</tr>`;
const NR = '11 1111 1111 1111 1111 1111 1111';
const plik = (ops, oszcz = '') => iconv.encode(`<!DOCTYPE html>\n<html><body>
<div class='header-right'>\nTESTOWA ŻANETA<br>\nUL. PROSTA 1<br></div>RACHUNEK INTELIGO PRYWATNY<br>
Numer rachunku: ${NR}<br><table>${ops}</table>${oszcz}</body></html>`, 'iso-8859-2');

const OPS = [
  op('02.01.2026', 1, 'ZAKUP W TERMINALU-KOD MOBILNY', '-12,50', '1 087,50', '31.12.2025', 'Tel.:000000000 Godz.10:00:00 Lokalizacja: STARY ROK PL Nr ref: 1'),
  op('03.01.2026', 2, 'ZAKUP W TERMINALU-KOD MOBILNY', '-87,50', '1 000,00', '02.01.2026', 'Tel.:000000000 Godz.10:00:00 Lokalizacja: ŻABKA Z1 K.1 ŚWIĘTY GAJ PL Nr ref: 0001'),
  op('03.01.2026', 3, 'AUTOOSZCZĘDZANIE-PRZELEW', '-2,00', '998,00', '03.01.2026', '&nbsp'),
  op('04.01.2026', 4, 'PRZELEW WYCHODZĄCY', '-100,00', '898,00', '04.01.2026', `CZYNSZ 1/26    ${NR}   JAN KOWALSKI UL.DŁUGA 2 00-001 ŁÓDŹ   Ref. wł. zlec.: 123`),
  op('04.01.2026', 5, 'PRZELEW PRZYCHODZĄCY', '500,00', '1 398,00', '04.01.2026', `ZASILENIE    ${NR}   ŻANETA TESTOWA UL. PROSTA 1`),
].join('\n');
const OSZCZ = `RACHUNEK OSZCZĘDNOŚCIOWY<br>Numer rachunku: 22 2222 2222 2222 2222 2222 2222<br><table>${
  op('03.01.2026', 9, 'AUTOOSZCZĘDZANIE-PRZELEW', '2,00', '2,00', '03.01.2026', '&nbsp')}</table>`;

const w = parseBankFile(plik(OPS, OSZCZ));
ok(w.bank === 'Inteligo', 'bank rozpoznany');
ok(w.rows.length === 5 && w.errors.length === 1, 'oba rachunki; operacja z 2025 odrzucona');
const [sklep, , przelew, zasil] = w.rows;
ok(sklep.counterparty === 'ŻABKA Z1 K.1 ŚWIĘTY GAJ', 'polskie znaki i nazwa sklepu bez „PL"');
ok(sklep.transaction_date === '2026-01-02' && sklep.booking_date === '2026-01-03', 'data operacji ≠ data księgowania');
ok(sklep.amount === -87.5 && sklep.balance === 1000, 'kwota ze znakiem, saldo z separatorem tysięcy');
ok(przelew.counterparty === 'JAN KOWALSKI' && przelew.title.endsWith('CZYNSZ 1/26'), 'przelew: odbiorca bez adresu, tytuł osobno');
ok(!przelew.wlasne && zasil.wlasne, 'przelew od siebie do siebie = własny, do obcego = nie');
ok(w.rows.filter((r) => /^AUTOOSZCZ/.test(r.title)).every((r) => r.wlasne), 'autooszczędzanie = własne');
ok(!w.rows.some((r) => /\d{9,}|1111 1111/.test(`${r.counterparty} ${r.title}`)), 'numery rachunków i telefonów nie trafiają do opisu');
ok(new Set(w.rows.map((r) => r.tx_hash)).size === 5, 'hashe różne');
ok(parseBankFile(plik(OPS, OSZCZ)).rows[0].tx_hash === sklep.tx_hash, 'ten sam plik → te same hashe');

const dziura = parseBankFile(plik(OPS.replace('898,00', '890,00')));
ok(dziura.bank === null && /saldo/.test(dziura.errors[0]), 'przerwany łańcuch sald → plik odrzucony');

process.exit(bledy ? 1 : 0);
