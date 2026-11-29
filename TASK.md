# TASK.md – Teutoburg Chess: 2.5D Izometrické šachy proti AI s rejpavými personami

Postav kompletní lokální webovou šachovou hru s 2.5D izometrickou grafikou vyrenderovanou přes headless Blender, lokálním Stockfish „tajným bonzákem“ a napojením na libovolný LLM model přes API s interaktivním chatem.

---

## FÁZE 1: Headless Blender Asset Pipeline (`scripts/generate_assets.py`)

Vytvoř procedurální Python skript pro Blender (`bpy`), který kompletně vygeneruje a vyrenderuje všechny herní assety do `public/assets/`.

### 1.1 Scéna, kamera a materiály
- **Kamera:** Ortografická izometrická kamera (rotace Z = 45°, X = 54.736° nebo 60° pro dobrý výhled na figurky bez překrývání), průhledné pozadí (`RGBA`).
- **Osvětlení:** Teplé hlavní klíčové světlo (středomořské/podzimní slunce), chladnější doplňkové světlo (fill) a jemný rim-light pro výrazné siluety. Zapnutá měkká ambientní okluze a jemný kontaktní stín pod podstavci (shadow catcher plane pod figurkou).
- **2 barevné materiálové varianty (pro obě frakce):**
  - `white` (**Bílá**): Leštěný carrarský mramor / slonovina s jemnými zlatými či mosaznými detaily.
  - `black` (**Černá**): Tmavý obsidián / čedič s patinovaným bronzem či tmavým železem.

### 1.2 Deska (`board.png`)
- Masivní vyřezávaná kamenná/dřevěná deska 8×8 se zkoseným rámem a plastickým lemem.
- Políčka střídavě světlý travertin/pískovec a tmavá břidlice/čedič (s jemnou procedurální texturou/šumem, aby nevypadala ploše).
- Exportuj `public/assets/board.png` (vysoké rozlišení, např. 1600×1200 s ořezem kolem desky) a do `manifest.json` ulož přesné 2D souřadnice všech 4 rohů a středu každého ze 64 políček (`a1`–`h8`).

### 1.3 Figurky: Římani vs. Germáni (12 unikátních meshů × 2 barvy = 24 PNG spritů)
Figurky musí mít **jasně čitelné, architektonické a stylizované siluety** (žádné deformované pokusy o realistickou koňskou anatomii!) a jednotný kulatý/osmihranný zkosený podstavec. Renderuj každou figurku s dostatečným prostorem nahoře (např. 256×384 px) a zapiš přesný 2D kotvicí bod středu jejího podstavce do `manifest.json`.

- **Frakce Římani (`roman`):**
  - `p` (Pěšec): Vzpřímený zakřivený štít *Scutum* s puklicí a opřeným *Pilem*.
  - `r` (Věž): Kamenná strážní věž *Castellum* s výrazným cimbuřím.
  - `n` (Jezdec): Stylizovaná římská přilba *Galea* s výrazným příčným chocholem (*crista*) na vysokém podstavci.
  - `b` (Střelec): Římské *Signum* / praporec s orlem (*Aquila*) a věncem.
  - `q` (Dáma): Stylizovaná sošná figura *Augusty* s výrazným diadémem a řaseným pláštěm.
  - `k` (Král): Dominantní *Imperátor* s vavřínovou korunou, žezlem a nejvyšším stupňovitým podstavcem.

- **Frakce Germáni (`german`):**
  - `p` (Pěšec): Kulatý dřevěný štít se špičatou puklicí a kříženým oštěpem/sekerkou.
  - `r` (Věž): Hrubá dřevěná palisádová věž ze zašpičatělých kůlů (nebo tesaný kamenný menhir).
  - `n` (Jezdec): Stylizovaná válečnická přilba s křídly/rohy nebo geometrický totem divokého kance.
  - `b` (Střelec): Vztyčený runový kámen (monolit s hlubokým geometrickým zářezem) / druidská hůl.
  - `q` (Dáma): Věštkyně (*Völva*) se zahnutou rituální holí a dlouhým pláštěm.
  - `k` (Král): Germánský náčelník (Arminius) s velkou oboustrannou sekerou a korunou s motivem paroží.

- **Pojmenování výstupů:** `public/assets/pieces/{faction}_{color}_{piece}.png` (např. `roman_white_k.png`, `german_black_n.png`).
- **Kontrolní arch:** Vygeneruj `public/assets/preview_sheet.png` zobrazující všechny 4 řady (Římani bílí, Římani černí, Germáni bílí, Germáni černí).

---

## FÁZE 2: 16:9 Rozhraní & 2.5D Izometrický Renderer

### 2.1 Pevný 16:9 layout
- Hlavní herní stage drží poměr stran **16:9** (`aspect-ratio: 16 / 9`, vycentrovaná na tmavém pozadí tak, aby se vždy vešla do okna bez scrollování stránky).
- **Levá část (~68 % šířky):**
  - Horní kompaktní lišta: název hry, stav tahu / šachu, tlačítka *Nová hra*, *Vzít tah zpět (Undo)*, *Nastavení API*, volitelný přepínač *Debug bonzáka*.
  - Hlavní HTML5 Canvas s izometrickou deskou a figurkami.
  - Kompaktní lišta vyhozených figurek (nahoře pro AI, dole pro hráče) + nenápadný seznam posledních tahů (SAN).
- **Pravá část (~32 % šířky):**
  - Dedikovaný **AI Chat panel**: hlavička s aktivní personou a vybraným modelem, scrollovatelná historie konverzace (hlášky AI k tahům + hráčovy zprávy), indikátor „přemýšlení“ v roli persony.
  - Dole vstupní pole pro hráče se dvěma režimy odeslání:
    1. **Poslat hned (Rejpnout mimo tah):** AI okamžitě odpoví v roli persony, aniž by táhla.
    2. Pokud hráč napíše zprávu a pak rovnou potáhne, zpráva se automaticky přibalí k jeho tahu, aby na ni AI zareagovala při vlastním tahu.

### 2.2 Vykreslování a interakce na Canvasu
- Vykresluj desku z `board.png` a na ni poloprůhledné izometrické polygony (podle souřadnic z `manifest.json`) pro:
  - Poslední zahraný tah (jemné zlaté/jantarové podsvícení).
  - Vybranou figurku a její legální cílová pole (tečka / kroužek při braní).
  - Šach (pulzující karmínové zvýraznění pod králem).
- **Depth sorting (Painter's algorithm):** Figurky vykresluj přesně od zadních políček po přední, aby se přirozeně překrývaly.
- **Otočení pohledu (Hra za černé):** Pokud si hráč zvolí černou barvu, vizuální mapování políček `a1–h8` se otočí o 180° (hráč má své figurky vždy dole blíž k sobě, souřadnice z `manifest.json` se pouze zrcadlí a zachovají perfektní zarovnání!).
- **Animace:** Plynulý skluz / lehký oblouk figurky při tahu (cca 220 ms), rychlé zmizení vyhozené figurky.
- **Hit-testing:** Převod kliknutí myší na políčko přes test „bod v 4-úhelníku“ proti polygonům z `manifest.json`.
- **Promoce pěšce:** Čisté plovoucí okno s výběrem figury (Dáma, Věž, Střelec, Jezdec) s náhledy ze zvolené frakce a barvy.

---

## FÁZE 3: Tajný bonzák (Lokální Stockfish Web Worker)

- Spusť lokální single-threaded Stockfish WASM v samostatném Web Workeru (`src/engine/snitchWorker.ts`).
- Po každém tahu hráče spočítej rychlou evaluaci (hloubka 10–12, timeout max 400 ms) před tahem a po tahu z pohledu hráče.
- Z rozdílu evaluace (centipawn loss) + analýzy pozice z `chess.js` vygeneruj **tajnou taktickou poznámku** (kterou hráč v chatu nevidí), např.:
  - Pokles > 250 cp nebo ztráta figury zadarmo -> `[BONZÁK: Hráč právě udělal totální hrubku (blunder). Nechal viset figuru / totálně ztratil pozici. Sežer ho zaživa.]`
  - Pokles 100–250 cp -> `[BONZÁK: Hráč udělal citelnou nepřesnost. Rýpni si do jeho taktiky.]`
  - Hráč zahrál nejlepší tah enginu ve složité pozici -> `[BONZÁK: Hráč zahrál výborný tah. Tvař se kysele a neochotně to uznej.]`
  - Hráč přehlédl mat -> `[BONZÁK: Hráč právě přehlédl vynucený mat. Vysměj se mu.]`
  - Vyrovnaný standardní tah -> `[BONZÁK: Solidní, normální tah. Popíchni ho standardně v roli.]`
- Přidej do nastavení přepínač *„Zobrazit hlášení špeha (Debug)“*, který (je-li zapnutý) ukáže pod zprávou AI malou nenápadnou poznámku, co bonzák modelu napráskal.

---

## FÁZE 4: AI Mozek, 3 Persony, Paměť hlášek & Výběr modelů

### 4.1 Multi-Provider API a výběr modelu
- Implementuj lokální Vite proxy endpoint `POST /api/llm` podporující poskytovatele:
  - **Google Gemini** (native REST API `generateContent`)
  - **OpenAI** (`chat/completions`)
  - **Anthropic Claude** (`messages`)
  - **OpenRouter / Custom OpenAI-compatible** (volitelné base URL + libovolný název modelu)
- V modálu **Nastavení API** umožni:
  - Vybrat poskytovatele.
  - Vybrat model z předvoleb NEBO ručně vepsat libovolné aktuální Model ID (textový input, aby nic nezastaralo).
  - Zadat API klíč (uložený v `localStorage`, maskovaný, s tlačítkem *Otestovat spojení*).

### 4.2 Tři hratelné persony
1. **Římský legát (`legate`):** Arogantní, disciplinovaný římský velitel. Používá vojenské metafory, narážky na legie, Rubikon, Alesii, Teutoburský les a opovrhuje barbarským chaosem.
2. **Edmund Černá Zmije (`blackadder`):** Břitký, cynický britský sarkasmus. Absurdní přirovnání, posměch nad „mazanými plány“ hráče, elitářská nadřazenost a suchý humor.
3. **Inkvizitor Ordo Hereticus (`inquisitor`):** Fanatický, dramatický, paranoidní. V každé taktické chybě vidí kacířství, korupci Warpu a selhání vůči Císaři. Hrozí Exterminatem a očistným ohněm.

### 4.3 Promptování, Constrained Move Selection & Anti-repetice
- Do každého volání API pošli:
  1. System prompt zvolené persony (přísný limit **1–2 úderné věty**, čistá čeština, zákaz AI frází).
  2. Aktuální FEN + posledních 6 tahů (SAN) + kdo hraje jakou frakci (Římani vs. Germáni).
  3. **Přesný seznam všech legálních UCI tahů** z `chess.js`.
  4. **Tajné hlášení bonzáka** z Fáze 3.
  5. **Paměť posledních 5 hlášek AI** (`recentTaunts`) s tvrdou instrukcí: *„Nikdy neopakuj stejnou pointu, metafory ani úvodní slova z těchto předchozích hlášek.“*
  6. Případnou poslední zprávu hráče z chatu, na kterou má AI přímo reagovat.
- Vynucuj JSON výstup: `{"move": "e7e5", "taunt": "..."}`.
- Validuj `move` proti seznamu legálních tahů. Při selhání opakuj max 3× s jasnou korekcí, poté bezpečný fallback na tah ze Stockfishe.

---

## FÁZE 5: Konfigurace nové hry (Modal)

Při kliknutí na *Nová hra* (a při prvním spuštění) nabídni rychlý a přehledný výběr:
- **Moje frakce:** Římani / Germáni
- **Frakce soupeře (AI):** Germáni / Římani (povolit i zrcadlovou bitvu Římani vs. Římani)
- **Moje barva:** Bílá (začínáš, deska normálně) / Černá (AI začíná, deska se otočí)
- **Persona AI:** Římský legát / Edmund Černá Zmije / Inkvizitor Ordo Hereticus
- **Poskytovatel & Model AI** (rychlý výběr z uložených profilů)