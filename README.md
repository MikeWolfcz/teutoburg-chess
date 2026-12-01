# Teutoburg Chess

⚔️ **[Hrát živě v prohlížeči (GitHub Pages)](https://mikewolfcz.github.io/teutoburg-chess/)**

**Real-time 3D webová šachová hra v Three.js (Římani, Germáni a Klasické Staunton) s volnou 360° orbitální kamerou, 5 fyzikálními PBR materiály figurek, 4 českými AI personami, lokálním Stockfish „tajným bonzákem“ a procedurálním Web Audio ozvučením.**

![Teutoburg Chess – přehled 3D modelů figurek (Římani, Germáni, Klasické Staunton)](public/assets/preview_sheet.png)

---

## Hlavní funkce

- **Plnohodnotné 3D bojiště (Three.js + Blender `.glb`):**
  - **18 unikátních 3D modelů figurek ve 3 sadách:**
    - **Římské legie:** Imperátor (král), Augusta (dáma), Signum s orlem (střelec), přilba Galea (jezdec), kamenná věž Castellum (věž) a legionář se štítem Scutum a pilem (pěšec).
    - **Germánské kmeny:** Náčelník s oboustrannou sekerou (král), Völva / vědma (dáma), runový kámen (střelec), Spangenhelm s rohy (jezdec), palisádová strážná věž (věž) a bojovníci se štítem a zbraní (pěšec).
    - **Klasické (Staunton):** tradiční šachové tvary (pěšec, věž, jezdec, střelec, dáma, král) volně kombinovatelné s historickými frakcemi.
  - **5 real-time PBR materiálů s fyzikálními odlesky (`RoomEnvironment` / `ACESFilmicToneMapping`):**
    - Pro hráče i AI lze libovolně kombinovat **Carrarský mramor**, **Obsidián**, **Imperiální zlato**, **Leštěné stříbro** a **Antický bronz** (včetně živé změny během rozehrané partie a automatického rozlišovacího proužku na podstavci při volbě stejného materiálu na obou stranách).
  - **3D efekty a animace:** měkké stíny (`PCFSoftShadowMap`), zlatavé souřadnice `a–h` / `1–8` přímo na zkoseném dubovém rámu desky, nadzdvižení vybrané figurky, 3D zvýraznění legálních tahů, braní i šachu a parabolická animace tahů (včetně skoku jezdce a rošády).
- **Volná 360° orbitální kamera & rychlé pohledy:**
  - Plynulé 360° otáčení kolem celé desky, náklon (`8°–72°`) a zoom myší i dotykem (`OrbitControls` s tlumením) s animovanými předvolbami (`Q` / `E` pootočení o ±90°, `T` taktický pohled shora, `R` reset pohledu za hráče).
  - Přesný 3D `Raycaster` s rozlišením kliknutí od tažení pod `6 px`, takže otáčení scény nikdy omylem neodehraje tah.
- **4 české AI persony (od drsného sarkasmu po férovou klubovou partii):**
  - **Římský legát (*Titus Flavius Severus*)** – arogantní římský velitel posedlý disciplínou a taktikou.
  - **Edmund Černá Zmije** – cynický mistr ironie, jízlivých poznámek a černého humoru.
  - **Inkvizitor Ordo Hereticus (*Malakor*)** – fanatik ze světa Warhammeru 40 000, pro kterého je každý tvůj tah potenciální kacířství.
  - **Karel Dvořák (*Klubový šachista*)** – přátelský civilní soupeř z šachového klubu, který komentuje partii věcně a sportovně.
- **Tajný bonzák & Polní rozvědka (Stockfish WASM):**
  - Single-threaded Web Worker běží 100 % lokálně v prohlížeči (bez potřeby `SharedArrayBuffer` nebo COOP/COEP hlaviček).
  - Hodnotí kvalitu tahů hráče (pro trefné glosy na hrubky i geniální oběti) a zároveň předává LLM taktickou Polní rozvědku (nebráněné figury, aktivní braní/šachy, prevenci cyklování lehkých modelů i MultiPV kandidátní tahy).
- **Procedurální Web Audio zvuky & responzivita:**
  - Syntetizované zvuky klepání kamene, rošády, střetu zbraní při braní, šachu, promoce, chatu a matu (`M` pro ztlumení) + dotykové ovládání (jedno- i dvoudotykové gesto) a mobilní rozložení na šířku (*landscape-first*).
- **100% klientský provoz (BYOK – Bring Your Own Key):**
  - Podpora pro **Google Gemini**, **OpenAI**, **Anthropic Claude** i **OpenRouter / vlastní OpenAI-kompatibilní endpoint**, přepínač režimů **⚡ Rychlý** / **🧠 Taktik** v horní liště i živé načítání modelů z API.
  - API klíče i volba 3D materiálů se ukládají výhradně lokálně v prohlížeči (`localStorage`), nic se neodesílá na vlastní backend a hra obsahuje vestavěný **Quick Start** průvodce (kdykoliv znovu dostupný pod tlačítkem **`? Jak hrát`**).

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
- **Tažení myší / jedním prstem & kolečko / pinch:** volná 360° rotace, náklon a přiblížení 3D scény.
- **`Q` / `E`:** plynulé pootočení kamery o ±90° kolem desky.
- **`T`:** plynulý přesun do taktického pohledu kolmo shora a zpět.
- **`R`:** reset kamery do výchozího pohledu za hráčovu stranu.
- **`M`:** rychlé ztlumení / zapnutí zvuku.
- **`? Jak hrát`:** otevření Quick Start průvodce a rychlého nastavení Gemini API klíče.
- **Chat vpravo:** stiskem `Enter` nebo tlačítka **Rejpnout** oslovíš soupeře mimo tah; pokud necháš text v poli a potáhneš, zpráva se přibalí k tvému tahu.

---

## Lokální vývoj a export 3D modelů (`.glb`)

Požadavky: **Node.js 20+** (ověřeno na Node v22.22.1) a volitelně **Blender 5.x** pro úpravu nebo export 3D `.glb` modelů.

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

Export optimalizovaných 3D `.glb` modelů (deska, 18 unikátních figurek a `public/assets/models/models_manifest.json`) přes headless Blender:

```bash
# Export 3D .glb scény do public/assets/models/
blender --background --python scripts/generate_assets.py -- --export-glb
```

---

## English Summary

**Teutoburg Chess** is a 100% static, client-side real-time 3D chess game powered by Three.js, Vite, TypeScript, and `chess.js`, featuring Blender-exported `.glb` geometry and a built-in Stockfish WASM tactical engine. Players can mix and match three complete piece sets (**Roman**, **Germanic**, and **Classic Staunton** — 18 unique `.glb` shapes) with **five physically based PBR materials** (**Carrara Marble**, **Obsidian**, **Imperial Gold**, **Polished Silver**, and **Antique Bronze**), explore the board freely with a damped **360° orbital camera**, and challenge four distinct Czech-speaking AI personas.

- **Play online:** [Teutoburg Chess on GitHub Pages](https://mikewolfcz.github.io/teutoburg-chess/) (no backend required; Bring Your Own Key stored solely in `localStorage`).
- **Real-time 3D WebGL & 5 PBR materials:** `ACESFilmicToneMapping`, `PMREMGenerator` + `RoomEnvironment` IBL metallic reflections, `PCFSoftShadowMap` shadows, 3D frame coordinates, parabolic move animations, and live per-side material switching.
- **Free 360° OrbitControls & smooth presets:** Mouse and touch orbit/tilt/zoom with `< 6 px` click-vs-drag raycasting plus animated `Q`/`E` (±90°), `T` (top-down), and `R` (reset) presets.
- **4 AI personas & multi-provider BYOK:** Supports Google Gemini, OpenAI, Anthropic Claude, and OpenRouter/custom endpoints with Fast/Tactician tier switching and stateless turn prompts.
- **Local Stockfish WASM snitch & Field Intelligence:** Single-threaded Web Worker evaluates player blunders/brilliancies, flags hanging pieces, checks/captures, and prevents repetitive loops.
- **Procedural Web Audio:** Pure browser-synthesized stone impacts, captures, check horn, promotions, and game-over fanfares (`M` to mute).

---

## Tvůrce, pomocníci & licence

- **Tvůrce & Design:** Michal Stuchlík ([majkstuchlik@gmail.com](mailto:majkstuchlik@gmail.com))
- **Pomocníci & Technologie:** Google Gemini & Antigravity CLI (`agy`), Three.js & Blender (`.glb` 3D modely), `chess.js` & Stockfish WASM
- **Licence:** [MIT License](LICENSE) — © 2026 Michal Stuchlík
