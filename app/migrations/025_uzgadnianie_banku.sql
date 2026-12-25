-- 025: UZGADNIANIE ZBIORCZE wyciągu z księgą (zamknięcie 2026).
-- wyjasnienie: dlaczego operacja bankowa NIE ma własnego wpisu w księdze.
--   WLASNE   = pieniądze przeszły między własnymi rachunkami
--   WPISANE  = zakup już jest w księdze w innej postaci (np. rozbity na kilka wpisów)
--   NULL     = brak wyjaśnienia: operacja albo ma wpis (matched_transaction_id), albo czeka
ALTER TABLE bank_transactions ADD COLUMN wyjasnienie ENUM('WLASNE','WPISANE') NULL;

-- Zapamiętane decyzje „ten kontrahent = ta kategoria". Osobno od mapping_cache, bo tamten jest
-- wspólny dla obu ksiąg i uczy się też z nazw produktów na paragonach.
CREATE TABLE IF NOT EXISTS reguly_banku (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ledger_id TINYINT UNSIGNED NOT NULL,
  kierunek ENUM('-','+') NOT NULL,
  klucz VARCHAR(64) NOT NULL,
  typ ENUM('WYDATEK','PRZYCHÓD','TRANSFER','WLASNE') NOT NULL,
  category_id INT UNSIGNED NULL,
  updated_by INT UNSIGNED NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_regula (ledger_id, kierunek, klucz),
  CONSTRAINT fk_regula_ksiega FOREIGN KEY (ledger_id) REFERENCES ledgers(id),
  CONSTRAINT fk_regula_kategoria FOREIGN KEY (category_id) REFERENCES categories(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_polish_ci;
