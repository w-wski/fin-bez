// Import wyciągów (Inteligo HTML, CSV) i historia importów. Uzgadnianie: import-uzgodnij.js.
import { $, el, api, track, toast } from './core.js';
import { initUzgodnij, loadUnmatched } from './import-uzgodnij.js';
export { loadUnmatched };

// Każdy plik idzie osobnym żądaniem: błąd jednego (np. wczytany wcześniej) nie zatrzymuje reszty.
const BLEDY = {
  duplicate_import: 'ten plik był już wczytany',
  bank_not_detected: 'nie rozpoznano wyciągu',
  import_forbidden: 'brak dostępu do tej księgi',
};
async function wyslijPlik(plik) {
  const fd = new FormData();
  fd.append('file', plik);
  fd.append('ledger_id', $('#impLedger').value);
  if ($('#impBank').value) fd.append('bank', $('#impBank').value);
  const res = await fetch('/api/v1/imports/csv', { method: 'POST', body: fd });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error([BLEDY[data.error] || data.error || `błąd ${res.status}`, ...(data.details || [])].join(': '));
  return data;
}

export async function submitImport(e) {
  e.preventDefault();
  const msg = $('#impMsg'), pliki = [...$('#impFile').files], bledy = [];
  let dodane = 0, duplikaty = 0, odrzucone = 0;
  msg.className = 'msg';
  for (const [i, plik] of pliki.entries()) {
    msg.textContent = `Wczytuję ${i + 1} z ${pliki.length}…`;
    try {
      const d = await wyslijPlik(plik);
      dodane += d.added; duplikaty += d.duplicates; odrzucone += d.rejected;
      track('Import CSV', 'import', { detail: `${d.bank}; +${d.added}/dup${d.duplicates}/err${d.rejected}` });
    } catch (err) {
      bledy.push(`${plik.name}: ${err.message}`);
      track('Błąd importu', 'import', { detail: String(err.message).slice(0, 80) });
    }
  }
  msg.textContent = [`Nowe operacje: ${dodane}, już wczytane: ${duplikaty}, pominięte (sprzed 2026 lub nieczytelne): ${odrzucone}.`, ...bledy].join('\n');
  msg.className = bledy.length ? 'msg err' : 'msg ok';
  $('#impForm').reset();
  loadImports(); loadUnmatched();
}

export async function loadImports() {
  const { imports } = await api('/api/v1/imports');
  const tb = $('#impTable tbody'); tb.innerHTML = '';
  for (const i of imports) {
    const tr = el('tr');
    tr.append(el('td', {}, (i.imported_at || '').toString().slice(0, 10)), el('td', {}, i.bank_name),
      el('td', {}, i.filename), el('td', { class: 'num' }, String(i.rows_ok)),
      el('td', { class: 'num' }, String(i.rows_dup)), el('td', { class: 'num' }, String(i.rows_err)),
      el('td', {}, i.imported_by), el('td', {}, wycofajBtn(i, tr)));
    tb.append(tr);
  }
}

// K7: „Wycofaj import" z potwierdzeniem + toast „Cofnij" (jak archiwizacja paragonu). Wycofanie
// archiwizuje import I wszystkie wpisy księgi z niego zaksięgowane (jedna transakcja po stronie
// serwera — src/routes/imports-archiwum.js); wiersze bankowe zostają jako ślad audytowy.
function wycofajBtn(i, tr) {
  const btn = el('button', { class: 'btn small', title: 'Wycofaj import' }, 'Wycofaj import');
  btn.onclick = async () => {
    if (!confirm(`Wycofać import „${i.filename}"? Wpisy zaksięgowane z tego pliku wrócą do kosza — da się je przywrócić.`)) return;
    let wynik;
    try {
      wynik = await api(`/api/v1/imports/${i.id}`, { method: 'DELETE' });
    } catch (err) {
      if (err.message === 'auth') return;
      return toast(`Nie udało się wycofać: ${err.data?.error || err.message}`);
    }
    track('Wycofanie importu', 'import', { detail: `wpisy: ${wynik.wycofane_wpisy}` });
    tr.remove();
    toast(`Import wycofany (wpisów: ${wynik.wycofane_wpisy}).`, {
      label: 'Cofnij',
      onClick: async () => {
        try {
          await api(`/api/v1/imports/${i.id}/restore`, { method: 'POST' });
        } catch (err) {
          return toast(`Nie udało się cofnąć: ${err.data?.error || err.message}`);
        }
        track('Przywrócenie importu', 'import');
        toast('Import przywrócony.');
        loadImports(); loadUnmatched();
      },
    });
  };
  return btn;
}

export function initImport() {
  $('#impForm').onsubmit = submitImport;
  initUzgodnij();
}
