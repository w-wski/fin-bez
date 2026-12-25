// Zbiorcze uzgadnianie wyciągu z księgą. Wydzielone z imports.js (limit 300 linii).
const express = require('express');
const { q, pool } = require('../db');
const { ledgerScope } = require('../auth');
const { TYPY, WYJASNIENIA, klucz, kierunek, czyBankomat, dopasuj, mozeWpisanyWCzesciach, grupuj } = require('../uzgadnianie');
const baza = require('../uzgadnianie-baza');

const router = express.Router();
const MAX_DECYZJI = 2000;

function ksiega(req, res) {
  const scope = ledgerScope(req.user);
  const id = parseInt(req.query.ledger || req.body?.ledger_id, 10);
  if (scope.ownOnly || !scope.ledgers.includes(id)) { res.status(403).json({ error: 'forbidden' }); return null; }
  return id;
}

async function wTransakcji(res, next, praca) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const wynik = await praca(conn);
    await conn.commit();
    res.json(wynik);
  } catch (e) {
    await conn.rollback();
    if (e.odmowa) return res.status(400).json(e.odmowa);
    if (e.konflikt || e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'conflict' });
    next(e);
  } finally { conn.release(); }
}

// GET /grupy?ledger= — co zostało do decyzji człowieka i ile już jest rozliczone.
router.get('/grupy', async (req, res, next) => {
  try {
    const ledger = ksiega(req, res); if (!ledger) return;
    const banki = await baza.czekajace(pool, ledger);
    const wpisy = await baza.wolneWpisy(pool, ledger, banki);
    const { pewne, niejednoznaczne, reszta } = dopasuj(banki, wpisy);
    const historia = await q(
      `SELECT bt.amount, bt.counterparty, bt.title, t.type, t.category_id
         FROM bank_transactions bt JOIN transactions t ON t.id = bt.matched_transaction_id
        WHERE bt.ledger_id = :l AND t.deleted_at IS NULL AND t.category_id IS NOT NULL`, { l: ledger });
    const [stan] = await q(
      `SELECT COUNT(*) AS razem, SUM(bt.matched_transaction_id IS NOT NULL) AS z_wpisem,
              SUM(bt.wyjasnienie = 'WLASNE') AS wlasne, SUM(bt.wyjasnienie = 'WPISANE') AS wpisane,
              SUM(t.deleted_at IS NOT NULL) AS w_koszu
         FROM ${baza.Z_BANKU} LEFT JOIN transactions t ON t.id = bt.matched_transaction_id
        WHERE bt.ledger_id = :l AND bi.deleted_at IS NULL`, { l: ledger });
    res.json({
      stan: { razem: Number(stan.razem), z_wpisem: Number(stan.z_wpisem), wlasne: Number(stan.wlasne),
        wpisane: Number(stan.wpisane), w_koszu: Number(stan.w_koszu), pewne: pewne.length, zostalo: banki.length },
      niejednoznaczne, grupy: grupuj(reszta, historia),
    });
  } catch (e) { next(e); }
});

// POST /uzgodnij {ledger_id} — tylko to, co nie wymaga człowieka: pary pewne, bankomaty, reguły.
router.post('/uzgodnij', async (req, res, next) => {
  const ledger = ksiega(req, res); if (!ledger) return;
  await wTransakcji(res, next, async (conn) => {
    const uid = req.user.uid;
    const banki = await baza.czekajace(conn, ledger);
    const wpisy = await baza.wolneWpisy(conn, ledger, banki);
    const { pewne, reszta } = dopasuj(banki, wpisy);
    for (const [bt, w] of pewne) await baza.polacz(conn, bt.id, w.id);
    const zajete = new Set(pewne.map(([, w]) => w.id));
    const wolne = wpisy.filter((w) => !zajete.has(w.id));

    const [reguly] = await conn.query('SELECT * FROM reguly_banku WHERE ledger_id = ?', [ledger]);
    const regula = new Map(reguly.map((r) => [r.kierunek + r.klucz, r]));
    let bankomaty = 0, zRegul = 0, katGotowki = null;
    for (const bt of reszta) {
      if (czyBankomat(bt)) {
        katGotowki = katGotowki || await baza.kategoriaGotowki(conn, ledger);
        await baza.zaksieguj(conn, bt, { typ: 'TRANSFER', categoryId: katGotowki, uid });
        bankomaty++;
        continue;
      }
      const r = regula.get(kierunek(bt) + klucz(bt));
      if (!r) continue;
      if (r.typ === 'WLASNE') await baza.wyjasnij(conn, [bt.id], 'WLASNE');
      else if (mozeWpisanyWCzesciach(bt, r.category_id, wolne)) continue;
      else await baza.zaksieguj(conn, bt, { typ: r.typ, categoryId: r.category_id, uid });
      zRegul++;
    }
    return { polaczone: pewne.length, bankomaty, z_regul: zRegul,
      zostalo: banki.length - pewne.length - bankomaty - zRegul };
  });
});

const odmowa = (error, pozycja) => Object.assign(new Error(error), { odmowa: { error, pozycja } });

// Kategoria po id albo po ścieżce „Rodzic > Dziecko" (plik z decyzjami). Nieznana = odmowa całości.
async function slownikKategorii(conn, ledger) {
  const [rows] = await conn.query(
    `SELECT c.id, c.name, p.name AS rodzic FROM categories c LEFT JOIN categories p ON p.id = c.parent_id
      WHERE c.ledger_id = ? AND c.active = 1`, [ledger]);
  const m = new Map();
  for (const c of rows) { m.set(c.id, c.id); m.set(c.rodzic ? `${c.rodzic} > ${c.name}` : c.name, c.id); }
  return m;
}

function sprawdzDecyzje(d, i, kategorie) {
  if (![...TYPY, ...WYJASNIENIA, 'COFNIJ'].includes(d?.typ)) throw odmowa('bad_type', i);
  if (!TYPY.includes(d.typ)) return null;
  const kat = d.category_id ? Number(d.category_id) : d.kategoria;
  if (!kat) throw odmowa('category_required', i);
  if (!kategorie.has(kat)) throw odmowa('bad_category', i);
  return kategorie.get(kat);
}

// Wiersze banku wskazane w decyzjach (id z ekranu albo tx_hash z pliku), TYLKO z tej księgi.
async function wskazane(conn, ledger, decyzje) {
  const pole = decyzje[0].tx_hash ? 'tx_hash' : 'id';
  const klucze = decyzje.map((d) => d[pole]);
  if (klucze.some((k) => !k || typeof k === 'object')) throw odmowa('bad_input');
  if (new Set(klucze.map(String)).size !== klucze.length) throw odmowa('duplicate_decision');
  const [rows] = await conn.query(
    `SELECT bt.* FROM ${baza.Z_BANKU} WHERE bt.ledger_id = ? AND bi.deleted_at IS NULL
        AND bt.${pole} IN (${klucze.map(() => '?').join(',')}) FOR UPDATE`, [ledger, ...klucze]);
  const m = new Map(rows.map((r) => [String(r[pole]), r]));
  return decyzje.map((d, i) => {
    const bt = m.get(String(d[pole]));
    if (!bt) throw odmowa('bank_tx_not_found', i);
    return bt;
  });
}

// POST /decyzje {ledger_id, zapamietaj?, decyzje:[{id|tx_hash, typ, category_id|kategoria, opis?}]}
// Wszystko albo nic. Operacja już rozliczona jest pomijana, więc ten sam plik można wgrać drugi raz.
router.post('/decyzje', async (req, res, next) => {
  const ledger = ksiega(req, res); if (!ledger) return;
  const decyzje = req.body?.decyzje;
  if (!Array.isArray(decyzje) || !decyzje.length || decyzje.length > MAX_DECYZJI) {
    return res.status(400).json({ error: 'bad_input' });
  }
  await wTransakcji(res, next, async (conn) => {
    const uid = req.user.uid, kategorie = await slownikKategorii(conn, ledger);
    const kat = decyzje.map((d, i) => sprawdzDecyzje(d, i, kategorie));
    const banki = await wskazane(conn, ledger, decyzje);
    await baza.cofnij(conn, banki.filter((_, i) => decyzje[i].typ === 'COFNIJ'), uid);
    let zapisane = 0, pominiete = 0;
    for (const [i, d] of decyzje.entries()) {
      const bt = banki[i];
      if (d.typ === 'COFNIJ') { zapisane++; continue; }
      if (bt.matched_transaction_id || bt.wyjasnienie) { pominiete++; continue; }
      if (TYPY.includes(d.typ)) await baza.zaksieguj(conn, bt, { typ: d.typ, categoryId: kat[i], opis: d.opis && String(d.opis), uid });
      else await baza.wyjasnij(conn, [bt.id], d.typ);
      if (req.body.zapamietaj === true && d.typ !== 'WPISANE') await baza.zapamietaj(conn, bt, { typ: d.typ, categoryId: kat[i], uid });
      zapisane++;
    }
    return { zapisane, pominiete };
  });
});

module.exports = router;
