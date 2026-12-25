// Uzgadnianie wyciągu z księgą: jedna decyzja na kontrahenta zamiast jednej na operację.
import { $, el, zl, api, track, toast, state, odmien } from './core.js';

const NA_STRONIE = 30;                       // telefon nie musi rysować 300 kart naraz
const TYPY = ['WYDATEK', 'PRZYCHÓD', 'TRANSFER'];
const NAZWY_TYPOW = { WYDATEK: 'Wydatek', 'PRZYCHÓD': 'Przychód', TRANSFER: 'Transfer' };
let kategorie = [];
let narysowane = NA_STRONIE;                 // po zapisie lista zostaje tak długa, jak była

const BLEDY = {
  category_required: 'wybierz kategorię', bad_category: 'nie ma takiej kategorii w tej księdze',
  bank_tx_not_found: 'nie ma takiej operacji; najpierw wczytaj wyciągi',
  duplicate_decision: 'ta sama operacja jest w pliku dwa razy',
  conflict: 'ktoś właśnie to zmienił, odśwież i spróbuj ponownie', forbidden: 'brak dostępu do tej księgi',
};
const opisBledu = (err) => (err instanceof TypeError ? 'brak połączenia z internetem'
  : (BLEDY[err.data?.error] || err.data?.error || err.message)
    + (Number.isInteger(err.data?.pozycja) ? ` (pozycja ${err.data.pozycja + 1})` : ''));

const ksiega = () => Number($('#impLedger').value || state.me.scope.ledgers[0]);
const operacje = (n) => `${n} ${odmien(n, 'operacja', 'operacje', 'operacji')}`;
const kwota = (v) => `${v < 0 ? '−' : '+'} ${zl(Math.abs(v))}`;   // znak, nie sama barwa

const wyslij = (tresc) => api('/api/v1/imports/decyzje',
  { method: 'POST', body: JSON.stringify({ ledger_id: ksiega(), ...tresc }) });

// Po decyzji karta znika, a na jej miejsce wchodzi następna: tam ma patrzeć ekran.
async function nastepna(karta) {
  const i = [...$('#unmatched').children].indexOf(karta);
  await loadUnmatched();
  $('#unmatched').children[i]?.scrollIntoView({ block: 'start' });
}

async function zapisz(przyciski, ids, decyzja, zapamietaj) {
  przyciski.forEach((b) => { b.disabled = true; });
  try {
    await wyslij({ zapamietaj, decyzje: ids.map((id) => ({ id, ...decyzja })) });
  } catch (err) {
    przyciski.forEach((b) => { b.disabled = false; });
    if (err.message !== 'auth') toast(`Nie zapisano: ${opisBledu(err)}`);
    return;
  }
  track('Uzgodnienie grupy', 'import', { detail: `${decyzja.typ}; ${ids.length}` });
  await nastepna(przyciski[0].closest('.un-grupa'));
  toast(`Zapisano: ${operacje(ids.length)}.`, { label: 'Cofnij', onClick: () => cofnij(ids) });
}

async function cofnij(ids) {
  try { await wyslij({ decyzje: ids.map((id) => ({ id, typ: 'COFNIJ' })) }); }
  catch (err) { if (err.message !== 'auth') toast(`Nie cofnięto: ${opisBledu(err)}`); return; }
  await loadUnmatched();
  toast('Cofnięte.');
}

function wyborKategorii(wybrana) {
  const sel = el('select', { 'aria-label': 'Kategoria' });
  sel.append(el('option', { value: '' }, 'Kategoria…'));
  for (const c of kategorie) {
    sel.append(el('option', { value: c.id }, c.name));
    for (const d of c.children || []) sel.append(el('option', { value: d.id }, `${c.name} › ${d.name}`));
  }
  if (wybrana) sel.value = String(wybrana);
  return sel;
}

function wierszOperacji(bt) {
  const w = el('label', { class: 'un-wiersz' });
  const ptaszek = el('input', { type: 'checkbox', value: bt.id });
  ptaszek.checked = true;
  w.append(ptaszek, el('span', {}, `${bt.transaction_date} · ${bt.title || bt.counterparty || ''}`),
    el('b', {}, kwota(Number(bt.amount))));
  return w;
}

function kartaGrupy(g) {
  const karta = el('article', { class: 'un un-grupa' });
  const glowa = el('div', { class: 'un-glowa' }), nazwa = el('div', {}, g.nazwa);
  nazwa.append(el('small', {}, operacje(g.wiersze.length)));
  glowa.append(nazwa, el('b', { class: g.suma < 0 ? 'exp' : 'inc' }, kwota(g.suma)));

  const kat = wyborKategorii(g.category_id), typ = el('select', { 'aria-label': 'Rodzaj' });
  const naturalny = g.kierunek === '-' ? 'WYDATEK' : 'PRZYCHÓD';
  for (const t of TYPY.filter((x) => x === naturalny || x === 'TRANSFER')) typ.append(el('option', { value: t }, NAZWY_TYPOW[t]));
  typ.value = g.typ;
  const pola = el('div', { class: 'un-pola' });
  pola.append(kat, typ);

  const lista = el('details');
  lista.append(el('summary', {}, 'Pokaż operacje'), ...g.wiersze.map(wierszOperacji));
  const pamietaj = el('label', { class: 'un-pamietaj' }), znak = el('input', { type: 'checkbox' });
  znak.checked = true;
  pamietaj.append(znak, el('span', {}, 'Zawsze tak zapisuj tego kontrahenta'));

  const guziki = el('div', { class: 'un-guziki' });
  const ksieguj = el('button', { class: 'btn primary', type: 'button' }, `Zapisz: ${operacje(g.wiersze.length)}`);
  const wlasne = el('button', { class: 'btn', type: 'button' }, 'Moje konto');
  const wpisane = el('button', { class: 'btn', type: 'button' }, 'Już wpisane');
  guziki.append(ksieguj, wlasne, wpisane);
  const wszystkie = [ksieguj, wlasne, wpisane];
  const wybrane = () => [...lista.querySelectorAll('input:checked')].map((i) => Number(i.value));
  lista.onchange = () => {
    const n = wybrane().length;
    ksieguj.textContent = `Zapisz: ${operacje(n)}`;
    wszystkie.forEach((b) => { b.disabled = !n; });
  };
  ksieguj.onclick = () => {
    if (!kat.value) { kat.focus(); toast('Wybierz kategorię.'); return; }
    zapisz(wszystkie, wybrane(), { typ: typ.value, category_id: Number(kat.value) }, znak.checked);
  };
  wlasne.onclick = () => zapisz(wszystkie, wybrane(), { typ: 'WLASNE' }, znak.checked);
  wpisane.onclick = () => zapisz(wszystkie, wybrane(), { typ: 'WPISANE' }, false);
  karta.append(glowa, pola, lista, pamietaj, guziki);
  return karta;
}

// Kilka wpisów pasuje kwotą i datą: człowiek wskazuje właściwy albo mówi „żaden z nich".
function kartaWyboru(bt) {
  const karta = el('article', { class: 'un un-grupa' });
  const glowa = el('div', { class: 'un-glowa' }), nazwa = el('div', {}, bt.counterparty || bt.title || '(bez opisu)');
  nazwa.append(el('small', {}, `${bt.transaction_date} · który wpis to ta operacja?`));
  glowa.append(nazwa, el('b', { class: bt.amount < 0 ? 'exp' : 'inc' }, kwota(Number(bt.amount))));
  karta.append(glowa);
  for (const w of bt.kandydaci) {
    const b = el('button', { class: 'btn un-kand', type: 'button' },
      `${w.tx_date} · ${w.description || 'bez opisu'} (${w.user_name})`);
    b.onclick = async () => {
      b.disabled = true;
      try {
        await api('/api/v1/imports/match', { method: 'POST', body: JSON.stringify({ bank_tx_id: bt.id, transaction_id: w.id }) });
      } catch (err) {
        b.disabled = false;
        if (err.message !== 'auth') toast(`Nie połączono: ${opisBledu(err)}`);
        return;
      }
      track('Uzgodnienie match', 'import');
      await nastepna(karta);
      toast('Połączone.', { label: 'Cofnij', onClick: () => cofnij([bt.id]) });
    };
    karta.append(b);
  }
  const zaden = el('button', { class: 'btn', type: 'button' }, 'Żaden z nich');
  zaden.onclick = () => karta.replaceWith(kartaGrupy({ nazwa: bt.counterparty || bt.title, kierunek: bt.amount < 0 ? '-' : '+',
    typ: bt.amount < 0 ? 'WYDATEK' : 'PRZYCHÓD', category_id: null, suma: Number(bt.amount), wiersze: [bt] }));
  karta.append(zaden);
  return karta;
}

function opisStanu(s) {
  if (!s.razem) return 'Brak operacji z banku. Wczytaj wyciągi powyżej.';
  const cz = [`Rozliczone: ${s.razem - s.zostalo} z ${s.razem}`, `z wpisem ${s.z_wpisem}`, `między własnymi kontami ${s.wlasne}`];
  if (s.wpisane) cz.push(`wpisane inaczej ${s.wpisane}`);
  if (s.w_koszu) cz.push(`uwaga: wpis w koszu ${s.w_koszu}`);
  return `${cz.join(' · ')}.`;
}

export async function loadUnmatched() {
  const box = $('#unmatched');
  if (state.me.scope.ownOnly) { box.textContent = ''; return; }
  const l = ksiega();
  const [dane, drzewo] = await Promise.all([
    api(`/api/v1/imports/grupy?ledger=${l}`), api(`/api/v1/categories?ledger=${l}`)]);
  if (l !== ksiega()) return;                // w międzyczasie zmieniono księgę
  kategorie = drzewo.categories;
  $('#unCount').textContent = dane.stan.zostalo;
  $('#unStan').textContent = opisStanu(dane.stan);
  $('#unAuto').textContent = dane.stan.pewne ? `Połącz pewne (${dane.stan.pewne})` : 'Połącz pewne';
  $('#unAuto').disabled = !dane.stan.zostalo;
  const karty = [...dane.niejednoznaczne.map((b) => () => kartaWyboru(b)), ...dane.grupy.map((g) => () => kartaGrupy(g))];
  // Podmiana jednym ruchem: opróżnienie listy przed rysowaniem gubiło miejsce przewinięcia.
  const rysuj = () => {
    const nowe = karty.slice(0, narysowane).map((f) => f());
    if (karty.length > narysowane) {
      const wiecej = el('button', { class: 'btn', type: 'button' }, `Pokaż kolejne (${karty.length - narysowane})`);
      wiecej.onclick = () => { narysowane += NA_STRONIE; rysuj(); };
      nowe.push(wiecej);
    }
    box.replaceChildren(...nowe);
  };
  rysuj();
}

async function polaczPewne() {
  const b = $('#unAuto');
  b.disabled = true;
  try {
    const w = await api('/api/v1/imports/uzgodnij', { method: 'POST', body: JSON.stringify({ ledger_id: ksiega() }) });
    track('Uzgodnienie auto', 'import', { detail: `${w.polaczone}/${w.bankomaty}/${w.z_regul}` });
    toast(`Połączone z wpisami: ${w.polaczone}, bankomaty: ${w.bankomaty}, z reguł: ${w.z_regul}. Zostało: ${w.zostalo}.`);
  } catch (err) {
    if (err.message !== 'auth') toast(`Nie udało się: ${opisBledu(err)}`);
  }
  await loadUnmatched();
}

async function wgrajDecyzje(e) {
  const plik = e.target.files[0];
  e.target.value = '';
  if (!plik) return;
  let tresc;
  try { tresc = JSON.parse(await plik.text()); } catch { toast('To nie jest plik z decyzjami.'); return; }
  if (!Array.isArray(tresc?.decyzje)) { toast('To nie jest plik z decyzjami.'); return; }
  if (!confirm(`Zapisać decyzje dla ${tresc.decyzje.length} operacji?`)) return;
  try {
    const w = await wyslij({ zapamietaj: tresc.zapamietaj === true, decyzje: tresc.decyzje });
    toast(`Zapisane: ${w.zapisane}, już rozliczone wcześniej: ${w.pominiete}.`);
  } catch (err) {
    if (err.message !== 'auth') toast(`Nie zapisano niczego: ${opisBledu(err)}`);
  }
  await loadUnmatched();
}

export function initUzgodnij() {
  $('#unAuto').onclick = polaczPewne;
  $('#unPlik').onchange = wgrajDecyzje;
  $('#impLedger').addEventListener('change', loadUnmatched);
}
