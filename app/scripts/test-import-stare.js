#!/usr/bin/env node
// Operacja ze starej aplikacji (bez importu) jest PRZEJMOWANA przez wyciąg, a nie dublowana.
const Module = require('module');
let bledy = 0;
const ok = (w, opis) => { if (w) return console.log('OK  ', opis); bledy++; console.error('BŁĄD', opis); };
const sql = [];
let stara = 1;
const q = async (s, p) => { sql.push([s.replace(/\s+/g, ' ').trim(), p]); return { affectedRows: /^\s*UPDATE/.test(s) ? stara : 1 }; };
const id = require.resolve('../src/db');
require.cache[id] = Object.assign(new Module(id), { exports: { q, pool: {} }, loaded: true });
const { zapiszOperacje } = require('../src/routes/imports');
const T = { transaction_date: '2026-01-02', booking_date: '2026-01-03', amount: -5, currency: 'PLN', counterparty: 'X', title: 'Y', balance: 10, tx_hash: 'h' };

(async () => {
  await zapiszOperacje(T, 3, 1);
  ok(sql.length === 1 && /^UPDATE bank_transactions/.test(sql[0][0]), 'stary wiersz znaleziony → brak INSERT-u');
  ok(/import_id IS NULL AND ledger_id = :l AND transaction_date = :td AND amount = :a AND currency = :c AND balance = :bal/.test(sql[0][0]),
    'przejęcie tylko przy zgodnej księdze, dacie, kwocie i saldzie');
  ok(!/matched_transaction_id =/.test(sql[0][0]), 'powiązanie z wpisem zostaje nietknięte');
  stara = 0; sql.length = 0;
  await zapiszOperacje(T, 3, 1);
  ok(sql.length === 2 && /^INSERT/.test(sql[1][0]), 'brak starego wiersza → zwykły INSERT');
  sql.length = 0;
  await zapiszOperacje({ ...T, balance: null }, 3, 1);
  ok(sql.length === 1 && /^INSERT/.test(sql[0][0]), 'wyciąg bez salda nie zgaduje → INSERT');
  process.exit(bledy ? 1 : 0);
})();
