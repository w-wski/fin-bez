# Etap 1: zamknięcie roku 2026 (projekt zaakceptowany 2026-12-25)

## Cel
Każda operacja z wyciągu ma wpis w księdze albo wyjaśnienie, dlaczego go nie ma. Dopiero z takich
danych powstaje raport roczny.

## Zasady liczenia
- Wpis ręczny zostaje; bank dokłada tylko to, czego brakuje.
- Raty i spłaty długów: TRANSFER.
- Wypłata z bankomatu: TRANSFER, kategoria „Gotówka z bankomatu". Wydatkiem jest dopiero to,
  co kupiono za gotówkę. Różnica = „gotówka nierozpisana" w raporcie.
- Autooszczędzanie i przelewy między własnymi rachunkami: bez wpisu, wyjaśnienie `WLASNE`.

## Import i uzgadnianie
1. Parser wyciągu HTML Inteligo (`src/banks/inteligo.js`): dwa rachunki w pliku, kontrola
   ciągłości salda; przerwany łańcuch = plik odrzucony w całości.
2. `POST /imports/uzgodnij`: łączy pary pewne, księguje bankomaty, stosuje zapamiętane reguły.
   - Para pewna: ta sama kwota (±1 gr) i kierunek, ±3 dni, wpis nie jest gotówkowy, dopasowanie
     jednoznaczne W OBIE STRONY.
   - Kilka możliwych par = decyzja człowieka.
   - Reguła nie księguje, gdy w ±3 dni jest wolny wpis tej samej kategorii na mniejszą kwotę
     (płatność mogła zostać wpisana w częściach).
3. `GET /imports/grupy`: reszta zgrupowana po kontrahencie; jedna decyzja obejmuje całą grupę.
4. `POST /imports/decyzje`: decyzje z ekranu (po `id`) albo z pliku JSON (po `tx_hash`).
   Typ: WYDATEK, PRZYCHÓD, TRANSFER, WLASNE, WPISANE (już jest w księdze, np. w częściach), COFNIJ.
5. Reguły w osobnej tabeli `reguly_banku` (księga + kierunek + kontrahent), bo `mapping_cache`
   jest wspólny dla ksiąg i uczy się też z paragonów.

## Poza etapem
Nowy ekran telefonu, dyktowanie, magazyn. Czyszczenie starych wpisów i raport roczny powstają na
danych po imporcie, każda zmiana wpisu za zgodą Szymona.

## Kolejność
1. Naprawa „co zdrożało" (ORDER BY po aliasach agregatów, błąd 1247 w MariaDB).
2. Parser → migracja 025 → uzgadnianie → ekran → próba na kopii schematu z prawdziwymi wyciągami.
3. Wdrożenie razem z zaległym sprintem (migracje 021-025), potem import i raport.
