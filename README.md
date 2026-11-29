# Teutoburg Chess

⚔️ **[Hrát živě v prohlížeči (GitHub Pages)](https://mikewolfcz.github.io/teutoburg-chess/)**

**2.5D izometrická webová šachová hra (Římani, Germáni a Klasické Staunton) proti LLM soupeři se 4 českými personami, lokálním Stockfish „tajným bonzákem“, 5 pohledy kamery a procedurálním Web Audio ozvučením.**

![Teutoburg Chess – přehled všech 36 vyrenderovaných figurek (Římani, Germáni, Klasické Staunton)](public/assets/preview_sheet.png)

---

## Hlavní funkce

- **3 sady 2.5D figurek vyrenderované v Blenderu (36 unikátních modelů):**
  - **Římské legie:** Imperátor (král), Augusta (dáma), Signum s orlem (střelec), přilba Galea (jezdec), kamenná věž Castellum (věž) a legionář se štítem Scutum a pilem (pěšec).
  - **Germánské kmeny:** Náčelník s oboustrannou sekerou (král), Völva / vědma (dáma), runový kámen (střelec), Spangenhelm s rohy (jezdec), palisádová strážná věž (věž) a bojovníci se štítem a zbraní (pěšec).
  - **Klasické (Staunton):** tradiční šachové tvary (pěšec, věž, jezdec, střelec, dáma, král) vyvedené ve stejném carrarském mramoru se zlatými akcenty a tmavém obsidiánu s patinovaným bronzem — vhodné pro hráče preferující čistou klasiku a libovolně kombinovatelné s historickými sadami.
- **4 české AI persony (od drsného sarkasmu po férovou klubovou partii):**
  - **Římský legát (*Titus Flavius Severus*)** – arogantní římský velitel posedlý disciplínou a taktikou.
  - **Edmund Černá Zmije (*Cynický stratég*)** – cynický mistr ironie, jízlivých poznámek a černého humoru.
  - **Inkvizitor Malakor (*Ordo Hereticus*)** – fanatik ze světa Warhammeru 40 000, pro kterého je každý tvůj tah potenciální kacířství.
  - **Karel Dvořák (*Klubový šachista*)** – přátelský, civilní soupeř z šachového klubu, který komentuje partii věcně, sportovně a s lehkým nadhledem.
- **5 kamerových pohledů na bojiště:**
  - 4 rohové izometrické úhly po 90° (`Q` / `E`) + taktický pohled kolmo shora (`T`) pro dokonalý přehled bez zakrytých figur, s přesným quad hit-testingem a dynamickým Painter's algoritmem.
- **Tajný bonzák & Polní rozvědka (Stockfish WASM):**
  - Single-threaded Web Worker běží 100 % lokálně v prohlížeči (bez potřeby `SharedArrayBuffer` nebo COOP/COEP hlaviček).
  - Hodnotí kvalitu tahů hráče (hrubky, přehlédnuté maty i skvělé oběti pro trefné komentáře AI) a zároveň předává modelu taktickou Polní rozvědku (ohrožené figury, aktivní braní/šachy, prevenci cyklování lehkých modelů i MultiPV kandidátní tahy).
- **Procedurální Web Audio zvuky:**
  - Syntetizované klepání kamene, rošáda, střet zbraní při braní, varovný roh při šachu, promoce, tiché šustnutí v chatu a fanfáry při matu (ztlumení tlačítkem v liště nebo klávesou `M`).
- **100% klientský provoz (BYOK – Bring Your Own Key):**
  - Přímé volání z prohlížeče pro **Google Gemini**, **OpenAI**, **Anthropic Claude** i **OpenRouter / vlastní OpenAI-kompatibilní endpoint**, přepínač režimů **⚡ Rychlý** / **🧠 Taktik** v horní liště i živé načítání modelů z API.
  - API klíče se ukládají výhradně lokálně v prohlížeči (`localStorage`), nikam se neodesílají a hra při prvním spuštění nabízí vestavěný **Quick Start** průvodce (kdykoliv znovu dostupný pod tlačítkem **`? Jak hrát`**).

---

## Jak zdarma získat vlastní Gemini API klíč za 30 sekund

Hra běží čistě u tebe v prohlížeči a svůj klíč si nikam neposíláš — zůstává pouze v `localStorage`.

1. Otevři **[Google AI Studio](https://aistudio.google.com/apikey)** a přihlas se svým Google účtem.
2. Klikni na **Create API key**, vytvoř nebo vyber projekt a zkopíruj vygenerovaný klíč (`AIza...`).
3. Vlož ho přímo do uvítacího okna (**Quick Start**) po otevření hry (případně kdykoliv později přes **`Nastavení API`** nebo **`? Jak hrát`**).

*(Hru si můžeš kdykoliv vyzkoušet i úplně bez API klíče — v offline záložním režimu přebírá tahy lokální Stockfish se záložními hláškami.)*

---

## Ovládání a zkratky

- **Kliknutí na figurku & cílové pole:** výběr a odehrání tahu (včetně rošády a promoce pěšce).
- **`Q` / `E`:** otočení kamery o 90° proti směru / po směru hodinových ručiček.
- **`T`:** přepnutí taktického pohledu kolmo shora a zpět.
- **`M`:** rychlé ztlumení / zapnutí zvuku.
- **`? Jak hrát`:** otevření Quick Start průvodce a rychlého nastavení Gemini API klíče.
- **Chat vpravo:** stiskem `Enter` nebo tlačítka **Rejpnout** oslovíš soupeře mimo tah; pokud necháš text v poli a potáhneš, zpráva se přibalí k tvému tahu.

---

## Lokální vývoj a přegenerování 2.5D assetů

Požadavky: **Node.js 20+** (ověřeno na Node v22.22.1) a volitelně **Blender 5.x** pro úpravu nebo přerenderování 3D modelů.

```bash
# 1. Instalace závislostí
npm install

# 2. Spuštění vývojového serveru (včetně lokální /api/llm proxy)
npm run dev

# 3. Produkční statický build (do složky dist/)
npm run build

# 4. Lokální náhled produkčního buildu
npx vite preview
```

Přegenerování 2.5D renderů přes headless Blender:

```bash
# Kompletní render desek (5 pohledů) + všech 36 figurek
blender --background --python scripts/generate_assets.py

# Pouze 5 pohledů desky (bez přerenderování figurek)
blender --background --python scripts/generate_assets.py -- --boards-only

# Pouze vybraná sada figurek (např. classic, roman nebo german)
blender --background --python scripts/generate_assets.py -- --faction classic
```

---

## English Summary

**Teutoburg Chess** is a 100% static, client-side 2.5D isometric chess game built with Vite, TypeScript, HTML5 Canvas, and `chess.js`, featuring pre-rendered Blender assets and a built-in Stockfish WASM tactical engine. Players can mix and match three complete 3D-rendered piece sets (Roman, Germanic, and Classic Staunton — 36 pieces total) across five camera angles and challenge four distinct Czech-speaking AI personas ranging from biting historical/satirical banter to a friendly chess-club opponent.

- **Play online:** [Teutoburg Chess on GitHub Pages](https://mikewolfcz.github.io/teutoburg-chess/) (no backend required; Bring Your Own Key stored solely in `localStorage`).
- **36 Blender 2.5D sprites & 5 board views:** Headlessly rendered in Cycles with orthographic projection (`iso_0`, `iso_90`, `iso_180`, `iso_270`, `top_down`) and exact `world_to_camera_view` coordinates in `public/assets/manifest.json`.
- **4 AI personas & multi-provider BYOK:** Supports Google Gemini, OpenAI, Anthropic Claude, and OpenRouter/custom endpoints with Fast/Tactician tier switching and stateless turn prompts.
- **Local Stockfish WASM snitch & Field Intelligence:** Single-threaded Web Worker evaluates player blunders/brilliancies, flags hanging pieces, checks/captures, and prevents repetitive loops.
- **Procedural Web Audio:** Pure browser-synthesized stone impacts, captures, check horn, promotions, and game-over fanfares (`M` to mute).

---

## Tvůrce, pomocníci & licence

- **Tvůrce & Design:** Michal Stuchlík ([majkstuchlik@gmail.com](mailto:majkstuchlik@gmail.com))
- **Pomocníci & Technologie:** Google Gemini & Antigravity CLI (`agy`), Blender (headless 2.5D rendery), `chess.js` & Stockfish WASM
- **Licence:** [MIT License](LICENSE) — © 2026 Michal Stuchlík
