// Zapis uzgodnień do bazy. Każda funkcja działa na OTWARTEJ transakcji (conn), którą zamyka trasa.
const { klucz, kierunek } = require('./uzgadnianie');
const { zywyImport } = require('./zywe');

const KATEGORIA_GOTOWKI = 'Gotówka z bankomatu';
const znaki = (lista) => lista.map(() => '?').join(',');

// Operacja CZEKA = bez wpisu, bez wyjaśnienia, z importu, który nie został wycofany.
// Import bywa NULL przy wierszach z migracji starej aplikacji, stąd LEFT JOIN.
const CZEKA = `bt.matched_transaction_id IS NULL AND bt.wyjasnienie IS NULL AND ${zywyImport('bi')}`;
const Z_BANKU = 'bank_transactions bt LEFT JOIN bank_imports bi ON bi.id = bt.import_id';

async function czekajace(conn, ledgerId) {
  const [rows] = await conn.query(
    `SELECT bt.id, bt.ledger_id, bt.transaction_date, bt.amount, bt.currency, bt.counterparty, bt.title
       FROM ${Z_BANKU} WHERE bt.ledger_id = ? AND ${CZEKA}
      ORDER BY bt.transaction_date, bt.id`, [ledgerId]);
  return rows;
}

// Wpisy księgi bez pary w banku, tylko z okresu czekających operacji (±3 dni).
async function wolneWpisy(conn, ledgerId, banki) {
  if (!banki.length) return [];
  const [rows] = await conn.query(
    `SELECT t.id, t.tx_date, t.type, t.amount, t.payment_method, t.category_id, t.description, u.name AS user_name
       FROM transactions t JOIN users u ON u.id = t.user_id
      WHERE t.ledger_id = ? AND t.deleted_at IS NULL AND t.bank_tx_id IS NULL
        AND t.tx_date BETWEEN DATE_SUB(?, INTERVAL 3 DAY) AND DATE_ADD(?, INTERVAL 3 DAY)`,
    [ledgerId, banki[0].transaction_date, banki[banki.length - 1].transaction_date]);
  return rows;
}

// Oba UPDATE-y pilnują, że nikt nie zdążył połączyć wiersza w międzyczasie.
async function polacz(conn, btId, txId) {
  const [t] = await conn.query(
    'UPDATE transactions SET bank_tx_id = ? WHERE id = ? AND bank_tx_id IS NULL AND deleted_at IS NULL', [btId, txId]);
  const [b] = await conn.query(
    'UPDATE bank_transactions SET matched_transaction_id = ? WHERE id = ? AND matched_transaction_id IS NULL', [txId, btId]);
  if (t.affectedRows !== 1 || b.affectedRows !== 1) throw Object.assign(new Error('uzgodnienie w toku'), { konflikt: true });
}

async function zaksieguj(conn, bt, { typ, categoryId, opis, uid }) {
  const tresc = (opis || [bt.counterparty, bt.title].filter(Boolean).join(' — ')).slice(0, 512) || null;
  const [r] = await conn.query(
    `INSERT INTO transactions (ledger_id, user_id, tx_date, type, amount, currency, payment_method, category_id, description, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'CSV')`,
    [bt.ledger_id, uid, bt.transaction_date, typ, Math.abs(Number(bt.amount)), bt.currency,
      typ === 'TRANSFER' ? null : 'ELEKTRONICZNA', categoryId || null, tresc]);
  await polacz(conn, bt.id, r.insertId);
}

async function wyjasnij(conn, ids, powod) {
  if (!ids.length) return;
  await conn.query(
    `UPDATE bank_transactions SET wyjasnienie = ? WHERE id IN (${znaki(ids)}) AND matched_transaction_id IS NULL`,
    [powod, ...ids]);
}

async function kategoriaGotowki(conn, ledgerId) {
  const szukaj = 'SELECT id FROM categories WHERE ledger_id = ? AND name = ? AND parent_id IS NULL LIMIT 1';
  const [jest] = await conn.query(szukaj, [ledgerId, KATEGORIA_GOTOWKI]);
  if (jest.length) return jest[0].id;
  const [r] = await conn.query('INSERT INTO categories (ledger_id, name) VALUES (?, ?)', [ledgerId, KATEGORIA_GOTOWKI]);
  return r.insertId;
}

async function zapamietaj(conn, bt, { typ, categoryId, uid }) {
  const k = klucz(bt);
  if (k.length < 3) return;
  await conn.query(
    `INSERT INTO reguly_banku (ledger_id, kierunek, klucz, typ, category_id, updated_by) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE typ = VALUES(typ), category_id = VALUES(category_id), updated_by = VALUES(updated_by)`,
    [bt.ledger_id, kierunek(bt), k, typ, categoryId || null, uid]);
}

// Cofnięcie decyzji: wpis powstały z banku idzie do Kosza, wpis ręczny tylko traci powiązanie.
// Reguła znika razem z decyzją, inaczej następne „uzgodnij" powtórzyłoby cofnięty błąd.
async function cofnij(conn, banki, uid) {
  const ids = banki.map((b) => b.id);
  if (!ids.length) return;
  await conn.query(
    `UPDATE transactions SET deleted_at = NOW(), deleted_by = ?
      WHERE bank_tx_id IN (${znaki(ids)}) AND source = 'CSV' AND deleted_at IS NULL`, [uid, ...ids]);
  await conn.query(`UPDATE transactions SET bank_tx_id = NULL WHERE bank_tx_id IN (${znaki(ids)})`, ids);
  await conn.query(
    `UPDATE bank_transactions SET matched_transaction_id = NULL, wyjasnienie = NULL WHERE id IN (${znaki(ids)})`, ids);
  for (const b of banki) {
    await conn.query('DELETE FROM reguly_banku WHERE ledger_id = ? AND kierunek = ? AND klucz = ?',
      [b.ledger_id, kierunek(b), klucz(b)]);
  }
}

module.exports = { CZEKA, Z_BANKU, czekajace, wolneWpisy, polacz, zaksieguj, wyjasnij, kategoriaGotowki, zapamietaj, cofnij };
