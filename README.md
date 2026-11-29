# Teutoburg Chess

**2.5D izometrická webová šachová hra (Římani vs. Germáni) proti LLM soupeři s jadrnými českými personami, lokálním Stockfish „tajným bonzákem“, 5 pohledy kamery a procedurálním Web Audio ozvučením.**

> **English summary:** *Teutoburg Chess* is a 100% static client-side 2.5D isometric chess game rendered headlessly in Blender (`board_*.png` + 24 custom Roman & Germanic pieces), driven by `chess.js`, a single-threaded Stockfish WASM tactical snitch Web Worker, procedural Web Audio API sound synthesis, and direct browser-side LLM integration (Google Gemini, OpenAI, Anthropic Claude, OpenRouter / Custom). Ready for GitHub Pages with no backend required.

![Teutoburg Chess – přehled 24 vyrenderovaných figurek](public/assets/preview_sheet.png)

---

## Hlavní funkce

- **2.5D izometrická grafika z Blenderu:**
  - Římani (Scutum + Pilum, Castellum, Galea, Signum s orlem, Augusta, Imperátor) vs. Germáni (kulatý štít s puklicí, palisádová věž, Spangenhelm s rohy, runový kámen, Völva, náčelník s oboustrannou sekerou) v provedení bílý mramor/zlato a černý obsidián/bronz.
  - **5 kamerových pohledů:** 4 rohové izometrické úhly po 90° (`Q` / `E`) + taktický pohled kolmo shora (`T`), s přesným hit-testingem a Painter's algoritmem.
- **3 rejpavé AI persony:**
  - *Římský legát* (Titus Flavius Severus)
  - *Edmund Černá Zmije* (cynický britský sarkasmus)
  - *Inkvizitor Malakor* (Ordo Hereticus)
- **Lokální Stockfish WASM „Tajný bonzák“ & Polní rozvědka:**
  - Běží 100% lokálně v prohlížeči ve Web Workeru (single-threaded WASM, bez nutnosti COOP/COEP hlaviček).
  - Odhaluje hrubky (`BLUNDER`), přehlédnuté maty i skvělé tahy pro tajný štítek `[BONZÁK]` a dodává AI přehled ohrožených figur, braní, šachů, ochranu proti cyklování i MultiPV kandidátní tahy.
- **Dvoustupňové modely & živý výběr z API:**
  - Přepínač **⚡ Rychlý** vs. **🧠 Taktik** přímo v horní liště i během rozehrané partie.
  - Přímé volání z prohlížeče (statický hosting / GitHub Pages) pro **Google Gemini**, **OpenAI**, **Anthropic Claude** i **OpenRouter / Custom**.
- **Procedurální Web Audio zvukový engine:**
  - Dopady kamenných figurek, rošáda, kovové řinčení při braní, varovný římský roh *Cornu* při šachu, promoce, fanfáry na konci partie a tiché šustnutí pergamenu v chatu (ztlumení tlačítkem v liště nebo klávesou `M`).

---

## Jak zdarma získat vlastní Google Gemini API klíč

Hra běží čistě u tebe v prohlížeči (API klíč se ukládá pouze do tvého `localStorage` a nikam se neodesílá cizím serverům). Pokud chceš hrát s AI soupeřem:

1. Otevři **[Google AI Studio – API Keys](https://aistudio.google.com/apikey)** a přihlas se svým Google účtem.
2. Klikni na **Create API key**, vyber projekt (nebo vytvoř nový) a zkopíruj vygenerovaný klíč (`AIza...`).
3. Ve hře klikni na **Nastavení API**, zvol **Google Gemini**, vlož klíč a klikni na **Načíst modely z API** – automaticky se stáhnou aktuální modely a rozdělí se do režimů *Rychlý* a *Taktik*.
4. Klikni na **Otestovat spojení** a **Uložit nastavení**.

*(Bez API klíče hra zůstává plně hratelná – tahy soupeře automaticky přebírá lokální Stockfish se záložními hláškami.)*

---

## Ovládání a zkratky

- **Kliknutí na figurku & cílové pole:** výběr a odehrání tahu (včetně promoce a rošády).
- **`Q` / `E`:** otočení kamery o 90° vlevo / vpravo.
- **`T`:** přepnutí taktického pohledu kolmo shora a zpět.
- **`M`:** rychlé ztlumení / zapnutí zvuků.
- **Chat vpravo:** stiskem `Enter` nebo tlačítka **Rejpnout** vyprovokuješ AI mimo tah; pokud necháš text v poli a potáhneš, zpráva se přibalí k tvému tahu.

---

## Lokální vývoj a přegenerování 2.5D assetů

Požadavky: **Node.js 20+** (ověřeno na Node v22.22.1) a volitelně **Blender 5.x** pro úpravu 3D modelů.

```bash
# 1. Instalace závislostí
npm install

# 2. Spuštění vývojového serveru
npm run dev

# 3. Produkční build (do složky dist/)
npm run build

# 4. Lokální náhled produkčního buildu (bez dev serveru)
npx vite preview
```

Opětovné vygenerování všech 2.5D renderů přes headless Blender:

```bash
blender --background --python scripts/generate_assets.py
# nebo jen pohledy desky:
blender --background --python scripts/generate_assets.py -- --boards-only
```

---

## Tvůrce, pomocníci & licence

- **Tvůrce & Design:** Michal Stuchlík ([majkstuchlik@gmail.com](mailto:majkstuchlik@gmail.com))
- **Pomocníci & Technologie:** Google Gemini & Antigravity CLI (`agy`), Blender (headless 2.5D rendery), `chess.js` & Stockfish WASM
- **Licence:** [MIT License](LICENSE) — © 2026 Michal Stuchlík
