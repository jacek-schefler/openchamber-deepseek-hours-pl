# DeepSeek API Hours PL

Fork rozszerzenia [openchamber-deepseek-hours](https://github.com/AlessandroZamai/openchamber-deepseek-hours) autorstwa Alessandro Zamai. Pokazuje, kiedy ceny API DeepSeek są w szczycie, kiedy poza nim, kiedy nastąpi zmiana i ile to kosztuje.

**Co zmienił ten fork:** cały interfejs jest po polsku, a dni, godziny i wykresy liczone są w strefie `Europe/Warsaw` (z poprawnym przejściem na czas letni/zimowy), niezależnie od strefy urządzenia. Reguły cenowe DeepSeek oraz kalendarz świąt pozostają bez zmian — święta chińskie nadal wyłączają opłaty za szczyt, bo od nich zależy rzeczywisty cennik DeepSeek. Zmieniła się tylko warstwa językowa i czasowa.

Rozszerzenie ma dwie powierzchnie:

- **Work Status → DeepSeek API PL**: zwięzły wiersz stanu, odliczanie, 24-godzinny pasek i dzisiejsze okna szczytu.
- **Panel na szynie** (`DeepSeek API Hours PL`, także na telefonie): pełny nagłówek, oś czasu 24 h, kolejne 7 dni i tabela cen.

Nie ma tu usługi, wtyczki OpenCode ani uprawnień poza trzema źródłami sieciowymi używanymi do kalendarza świąt.

## Instalacja

Wklej do **Ustawienia → Rozszerzenia → Folder, ZIP lub URL**:

```
https://github.com/jacek-schefler/openchamber-deepseek-hours-pl
```

Rozszerzenie prosi o jedno uprawnienie: dostęp sieciowy do trzech źródeł kalendarza. Zatwierdź je w oknie. Aktualizacje pojawią się na karcie rozszerzenia, gdy repozytorium się zmieni.

Z folderu lokalnego:

```bash
npm install --no-audit --no-fund
npm run build
```

Potem dodaj folder w **Ustawienia → Rozszerzenia**. Instalacja z repo wymaga `package.json`, dwóch plików HTML, zbudowanych `main.js`/`styles.css` w `panel/` i `status/` oraz `README.md`; `node_modules/` i `build/` nie są częścią instalacji.

## Reguły cenowe (bez zmian)

- Szczyt: poniedziałek–piątek, 01:00–04:00 i 06:00–10:00 UTC, koniec wyłączny.
- Poza tym poza szczytem; cena poza szczytem to dokładnie połowa ceny szczytu.
- Weekendy według daty UTC są poza szczytem. Lista 7 dni opisuje dni warszawskie, więc poniedziałkowe okno UTC 01:00 może wypaść w niedzielę wieczorem czasu lokalnego.
- Chińskie święta publiczne są poza szczytem przez cały oficjalny okres. Data jest określana w `Asia/Shanghai` i porównywana z pobranym zbiorem dni wolnych. Żadne daty nie są wpisane na sztywno.

Kolejność sprawdzania szczytu: chińskie święto → weekend UTC → okno UTC.

Jeśli żadne źródło kalendarza nie odpowie i nie ma kopii w cache, rozszerzenie wraca do reguły pon–pt i wyraźnie o tym mówi w interfejsie (`Kalendarz świąt niedostępny — pokazuję tylko godziny szczytu pon–pt`).

## Źródła kalendarza

Kalendarz jest pobierany w czasie działania i cache'owany w `host.storage` dla każdego roku pod kluczem `deepseek-hours.calendar.v1.<rok>`. Ważność kopii to 24 godziny, a odpowiedź „jeszcze nieopublikowana" jest cache'owana przez 6 godzin. Świeża kopia renderuje się natychmiast, a odświeżanie działa w tle (stale-while-revalidate).

Źródła w kolejności prób:

1. `holiday-cn` na raw.githubusercontent.com — `https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/<rok>.json`
2. `holiday-cn` na jsDelivr — `https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/<rok>.json?v=YYYYMMDD`
3. `chinese-days` na unpkg — `https://unpkg.com/chinese-days@2/dist/years/<rok>.json`

Stopka podaje zbiór, który faktycznie obsłużył bieżący rok. Przycisk **Odśwież** omija TTL i pokazuje powiadomienie z wynikiem.

## Strefa czasowa

`src/schedule.js` eksportuje `LOCAL_TIME_ZONE = 'Europe/Warsaw'` i `UI_LOCALE = 'pl-PL'`. Okna szczytu nadal są zdefiniowane w UTC, ale `localDay`, `localDays`, `formatLocalTime`, `formatLocalWeekday`, `formatLocalDuration` i znaczniki osi czasu działają wyłącznie na strefie warszawskiej. `wallTimeToUtc` zamienia czas lokalny na UTC z uwzględnieniem DST. Dzięki temu wynik nie zależy od `TZ` urządzenia — testy sprawdzają to dla kilku stref.

## Ceny

`PRICES` i `PRICES_VERIFIED` są w [`src/schedule.js`](src/schedule.js). Ceny w USD za 1M tokenów, weryfikowane na [stronie cennika DeepSeek](https://api-docs.deepseek.com/quick_start/pricing); panel linkuje do niej. Tabela cen generowana jest z tych stałych — nie ma drugiej kopii w HTML.

## Rozwój

```bash
npm install
npm test        # node --test test/*.test.js
npm run build   # esbuild → build/, potem kopiowanie do panel/ i status/
```

`src/schedule.js` to czysta logika bez importów. `src/calendar.js` przyjmuje storage, fetch i zegar wstrzyknięciem, więc testy nie dotykają sieci. `test/fixtures/` zawiera snapshoty oficjalnego kalendarza na 2027 rok.

Bundle jest klasycznym IIFE, bo iframe rozszerzenia nie ładuje modułów ES. Obie powierzchnie ładują ten sam `main.js`, który wybiera renderer na podstawie `ctx.surface`. Interfejs używa wyłącznie tokenów motywu `--oc-*`, więc podąża za jasnym i ciemnym motywem OpenChamber oraz układem na telefonie.

## Licencja

MIT — patrz [LICENSE](LICENSE). Oryginał: © Alessandro Zamai.
