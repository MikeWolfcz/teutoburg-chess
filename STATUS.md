# STATUS.md — Technický záchytný bod projektu Teutoburg Chess

> **Aktualizováno:** 2026-12-01  
> **Repozitář:** [`MikeWolfcz/teutoburg-chess`](https://github.com/MikeWolfcz/teutoburg-chess) (`teutoburg-chess@0.1.0`)  
> **Živá aplikace (GitHub Pages):** https://mikewolfcz.github.io/teutoburg-chess/  
> **Stack:** Vite `8.4.0` · TypeScript `7.0.2` · Three.js (`WebGLRenderer` + `OrbitControls` + `RoomEnvironment` IBL) · `chess.js@^1.4.0` · `stockfish.js@^10.0.2` · Blender `5.3.0` (`bpy` + `--export-glb`) · Node `v22.22.1`

---

## 1. Aktuální stav projektu & Nasazení (Snapshot)

Projekt **Teutoburg Chess** přešel v druhé fázi 3D migrace z předrenderovaného 2.5D plátna na plnohodnotný **Three.js WebGL 3D engine** s plynulou 360° rotací kamery (`OrbitControls`), realistickým IBL osvětlením kovů (`PMREMGenerator` + `RoomEnvironment`), měkkými stíny (`PCFSoftShadowMap`), 3D zvýrazněním tahů, parabolickou animací figurek a výběrem z **5 procedurálních PBR materiálů** (`marble`, `obsidian`, `gold`, `silver`, `bronze`) ukládaných do `localStorage`. Zůstávají zachovány všechny herní systémy: `chess.js`, Stockfish bonzák + taktická rozvědka, 3 sady figurek (`roman`, `german`, `classic` Staunton), 4 české AI persony, procedurální Web Audio engine, Quick Start průvodce, ochrana autorství a mobilní **landscape-first** responzivní rozložení.

### Ověřený stav buildu
- Příkaz `npm run build` (`tsc && vite build`) projde čistě s návratovým kódem `0`:
  - `✓ 24 modules transformed`
  - `dist/index.html` (`0.73 kB`)
  - `dist/assets/index-Blmg8vkT.css` (`25.72 kB`)
  - `dist/assets/index-BebM6V_y.js` (`808.25 kB` / `212.46 kB` gzip)
  - Doba sestavení: `~289 ms`
- `npx tsc --noEmit` projde bez chyb.

### Ověřená přítomnost 3D i 2.5D assetů a enginu
- **3D modely v `public/assets/models/` (`~2.65 MB` celkem):**
  - `board.glb` (`454 328 B`, `8 392` trojúhelníků) — centrovaná 3D deska (`tileSize = 1.0`, hrací rovina v `Y = 0.0`, FIDE orientace s tmavým `a1`), dubový/kamenný rám s bronzovým vykládáním a rohy.
  - `pieces/{roman|german|classic}_{p|r|n|b|q|k}.glb` (18 unikátních optimalizovaných modelů) — pivot ve středu spodku podstavce `(0, 0, 0)`, sjednocené čelo podél `+Z`, maximálně 2 čisté materiálové sloty (`piece_body`, `piece_accent`) pro real-time PBR přebarvování.
  - `models_manifest.json` — metadata 3D scény (`tileSize`, `boardSurfaceY`, `frontAxis`, `facingYawRad`, rozměry a velikosti všech `.glb`).
- **2.5D PNG ikony a náhledy v `public/assets/` (zachovány pro UI a README):**
  - `board.png`, `board_{0,90,180,270,top}.png`, `manifest.json`, `preview_sheet.png` a 36 PNG figurek v `public/assets/pieces/` (používány pro ikony sebraných figurek a promoční dialog).
- **Stockfish WASM v `public/stockfish/`:**
  - `stockfish.js`, `stockfish.wasm`, `stockfish.wasm.js` (single-threaded varianta bez potřeby `SharedArrayBuffer` ani COOP/COEP hlaviček).

### NPM skripty (`package.json`)
- `npm run dev` — spustí Vite dev server včetně lokální proxy middleware (`/api/llm`, `/api/llm/models`).
- `npm run build` — typová kontrola `tsc` + produkční static build do `dist/`.
- `npm run preview` — náhled produkčního buildu.
- `npm run assets` — headless přerenderování 2.5D PNG assetů (`blender --background --python scripts/generate_assets.py`); s `-- --export-glb` exportuje 3D `.glb` modely do `public/assets/models/`.
- `npm run copy:stockfish` — zkopíruje WASM soubory `stockfish.js` z `node_modules` do `public/stockfish/`.

---

## 2. Architektura a mapa klíčových souborů

### A. 3D & 2.5D Asset Pipeline
- `scripts/generate_assets.py` & `scripts/export_glb.py`
  - Plně headless generátor pro **Blender 5.3.0**.
  - Režim `--export-glb` peče geometrie z `build_board`, `build_plinth` a `PIECE_BUILDERS` do optimalizovaných `.glb` s čistými PBR materiály, vyrovnává orientaci čela všech 18 figur na `+Z` a generuje `public/assets/models/models_manifest.json`.
  - Standardní režim nadále podporuje render 2.5D PNG desek (`0°/90°/180°/270°/top_down`), 36 figurek a `preview_sheet.png`.

### B. 3D Renderer & Responzivní UI (Desktop 16:9 + Mobil & Dotyk)
- `src/render/threeBoardRenderer.ts`
  - Plnohodnotný Three.js WebGL 3D renderer (`ThreeBoardRenderer`) s `ACESFilmicToneMapping`, `SRGBColorSpace`, `PCFSoftShadowMap`, `devicePixelRatio <= 2` a IBL odlesky přes `PMREMGenerator` + `RoomEnvironment`.
  - Načítá `board.glb` a všech 18 `.glb` modelů přes `GLTFLoader` s `resolveAssetUrl()` (`import.meta.env.BASE_URL`), cachuje šablony figurek v paměti a klonuje je pro desku.
  - Renderuje 3D zlatavé souřadnice `a–h` / `1–8` přímo na zkosených hranách dubového rámu desky.
  - `OrbitControls` s tlumením (`enableDamping = true`, `enablePan = false`, náklon `8°–72°`, plná 360° rotace) + plynule interpolované klávesové/HUD předvolby (`Q`/`E` o ±90°, `T` pohled shora, `R` reset kamery za hráčovu stranu).
  - Přesný `Raycaster` na figurky i rovinu políček s `< 6 px` tolerancí kliknutí vs. tažení (otáčení kamerou nikdy omylem neodehraje tah).
  - 3D zvýraznění posledního tahu, vybraného pole (včetně nadzdvižení figury), legálních cílů/braní a pulzujícího šachu krále + parabolické animace přesunu (včetně skoku jezdce a rošády) synchronizované s Web Audio zvuky.
- `src/render/pieceMaterials.ts`
  - 5 procedurálních PBR materiálů (`marble`, `obsidian`, `gold`, `silver`, `bronze`) s generovanými 256×256 `CanvasTexture` mapami (žílkování mramoru, sopečný lesk obsidiánu, kartáčované/tepané kovy) a automatickým box-projected UV mapováním (`ensureBoxProjectedUvs`) pro `.glb` bez bitmapových UV.
  - Automatický rozlišovací prstenec na spodku podstavce (`getCollarMaterial`), pokud obě strany zvolí stejný materiál.
- `src/render/isometricRenderer.ts` — původní 2.5D renderer ponechán v repozitáři jako záloha.
- `src/main.ts`, `src/ui/modals.ts`, `src/style.css`, `index.html`
  - **Desktop (`> 950px` a výška `> 560px`):** Pevný centrovaný `16:9` layout (`68 %` levé bojiště + `32 %` pravý chat panel).
  - **Mobilní landscape-first režim (`@media (max-width: 950px), (orientation: landscape) and (max-height: 560px)`):** Dvousloupcový layout na `100dvw × 100dvh` (`63 %` bojiště vlevo + `37 %` chat vpravo) s `env(safe-area-inset-*)` pro boční výřezy, mobilními meta tagy (`viewport-fit=cover`, `user-scalable=no`, `theme-color`, `mobile-web-app-capable`, `apple-mobile-web-app-capable`), jednořádkovou horní lištou (`36–40 px`) se zkrácenými ikonami/štítky, plnošířkovým 3D plátnem sledovaným přes `ResizeObserver` / `orientationchange` / `visualViewport`, kompaktním pravým chatem (viditelné 2–3 hlášky i při výšce `360–430 px`, tlačítko odeslání min. `38×38 px`), modály s `max-height: 90dvh; overflow-y: auto;` a jednořádkovou nenápadnou patičkou (`10 px`) se zachováním kontroly integrity v `src/config/credits.ts`.
  - **Překryv při otočení na výšku (`@media (orientation: portrait) and (max-width: 768px)`):** Poloprůhledná výzva *„Otoč telefon na šířku – celá legie se na výšku nevejde.“* s tlačítkem *„Pokračovat i tak“* (uložení do `sessionStorage` pro aktuální relaci).
  - **Dotykové ovládání & OrbitControls:** `touch-action: none` na `<canvas>`, sjednocené `PointerEvent` s detekcí multidotykového pinch-zoomu a rozlišením kliknutí od tažení pod `6 px` (otáčení 3D scény nikdy omylem neodehraje tah).
  - Horní lišta s ovládáním: `Nová hra`, `Zpět`, `Nastavení API`, `Zvuk` (`M`), `? Jak hrát`, přepínač režimu AI (`⚡ Rychlý` / `🧠 Taktik`) a přepínač *Hlášení špeha (Debug)*.
  - Plovoucí kamera HUD na plátně s klávesovými zkratkami `Q` / `E` (otočení o ±90°), `T` (pohled kolmo shora) a `R` (reset kamery za hráčovu stranu); automatické otočení výchozí kamery při hře za černé.
  - Modály: `openNewGameModal` (včetně volby 5 PBR materiálů zvlášť pro hráče a AI), `openApiSettingsModal` (včetně živého náhledu 3D materiálů během partie), `openWelcomeModal` a `showPromotionOverlay` (výběr figury při promoci pěšce).
- `src/utils/assetUrl.ts`, `src/types/game.ts`, `src/types/manifest.ts`, `src/vite-env.d.ts`
  - `resolveAssetUrl()` převádí relativní cesty přes `import.meta.env.BASE_URL`; datové typy hry, API nastavení a obou manifestů (`manifest.json` i `models_manifest.json`).

### C. Šachové jádro & Tajný bonzák
- `chess.js`
  - Jediný zdroj pravdy pro stav šachovnice, legalitu tahů, šach, mat, pat, rošádu a promoci.
- `src/engine/snitchWorker.ts` (`479` ř.)
  - `StockfishSnitch` obalující single-threaded Stockfish WASM ve Web Workeru (`public/stockfish/stockfish.js`).
  - Hodnotí tahy hráče do hloubky 11 (detekce hrubých chyb, obětí, zmeškaných matů a výborných tahů pro tajného bonzáka; s cache).
  - Poskytuje `getCandidateMoves()` pomocí `MultiPV` (`3–4` nejlepší linie) s povinným resetem zpět na `MultiPV 1`, a deterministický fallback tah při výpadku nebo nevalidní odpovědi LLM.
- `src/engine/fieldIntel.ts` (`218` ř.)
  - `buildFieldIntelligence()` vytváří stručný taktický briefing před zavoláním AI:
    - `KRITICKÉ OHROŽENÍ` — nebráněné či slabší figurou napadené vlastní figury.
    - `AKTIVNÍ TAHY` — dostupná braní a šachy.
    - `ZÁKAZ CYKLENÍ` — detekce a potlačení opakování posledních tahů tam a zpět.
    - `[DOPORUČENÍ VELITELŮ]` — kandidátní UCI tahy ze Stockfishe.

### D. AI Mozek, Persony & API
- `src/ai/personas.ts` (`221` ř.)
  - Jediný zdroj pravdy pro **4 české persony**:
    - `legate` — Římský legát (*Titus Flavius Severus*)
    - `blackadder` — *Edmund Černá Zmije* (Cynický stratég)
    - `inquisitor` — *Inkvizitor Malakor* (Ordo Hereticus)
    - `chess_player` — *Karel Dvořák* (Klubový šachista – civilní, sportovní styl)
  - Obsahuje `BASE_SYSTEM_RULES`, `buildSystemPrompt()`, `buildMoveUserPrompt()` (včetně volitelné Polní rozvědky), `buildChatUserPrompt()`, `fallbackTaunts`, hodnocení bonzáka (`SnitchVerdict`) a seznam `recentTaunts` proti opakování frází.
- `src/ai/settings.ts` (`320` ř.)
  - Dvoustupňové rozdělení modelů (`fast` / `tactician`) pro Google Gemini, OpenAI, Anthropic a OpenRouter / Custom.
  - `classifyModelTier()` třídí modely podle word-boundary regexů (`\b(?:flash|lite|mini|nano|haiku|luna|hydrogen|terra|small|instant|turbo|7b|8b)\b` vs. reasoning/taktické modely).
  - Persistence v `localStorage`: klíče nastavení API, herní konfigurace (validace všech 3 sad `roman`/`german`/`classic` a 4 person) a `WELCOME_DISMISSED_KEY = 'teutoburg_welcome_dismissed'`; helpery `hasUsableApiKey()`, `hasAnySavedApiKey()`, `isWelcomeDismissed()`, `setWelcomeDismissed()`. Výchozí `useLocalProxy` je `false`.
- `src/ai/llmClient.ts` (`949` ř.) & `vite.config.ts` (`700` ř.)
  - **Bezstavový tah (`REŽIM: TAH`):** posílá výhradně dvojici `[systemPrompt, currentMoveUserPrompt]` bez nabalování starých seznamů legálních tahů.
  - **Optimalizace pro Gemini & thinking modely:** `safetySettings` nastaveno na `BLOCK_NONE` pro všech 5 kategorií, `maxOutputTokens >= 3072`, `thinkingConfig: { thinkingBudget: 2048 }` pro těžké/thinking modely (s automatickým opakováním bez něj při chybě `400`), filtrování interních částí `part.thought === true`.
  - **Robustní výstup:** `extractJsonObject()`, `parseMoveJsonResponse()`, `parseChatJsonResponse()`, `sanitizeCzechTaunt()` (odstraňuje cizí abecedy a nadbytečné uvozovky), až 3 pokusy s chybovou hláškou zpět modelu a plynulý fallback na Stockfish + `pickFallbackTaunt()`.
  - **Statické vs. lokální volání:** v produkci (GitHub Pages) komunikuje přímo z prohlížeče (`anthropic-dangerous-direct-browser-access: true` pro Claude, přímé CORS endpointy pro Gemini/OpenAI/OpenRouter); v lokálním dev režimu může volitelně využít Vite middleware `POST /api/llm` a `POST /api/llm/models`. Podporuje živé načítání modelů (`fetchProviderModels`) a test spojení (`testApiConnection`).

### E. Zvuky, Ochrana autorství & GitHub nasazení
- `src/audio/soundEngine.ts` (`396` ř.)
  - `SoundEngine` čistě nad nativním Web Audio API (oscilátory, bílý/růžový šum, biquad filtry, společný `MasterGainNode`).
  - Líná inicializace při první interakci uživatele + `ctx.resume()` pro kompatibilitu s Autoplay Policy prohlížečů.
  - Efekty: `playMove()`, `playCastle()`, `playCapture()`, `playCheck()`, `playPromote()`, `playGameOver()`, `playChatMessage()`, ztlumení klávesou `M` s uložením do `localStorage`.
- `src/config/credits.ts` (`128` ř.)
  - Zmrazená metadata tvůrce a pomocníků (`Michal Stuchlík`, `majkstuchlik@gmail.com`, `Google Gemini & Antigravity CLI (agy)`, `Blender (headless 2.5D rendery)`, `chess.js & Stockfish WASM`, `MIT License`, `2026`).
  - 32bitový FNV-1a otisk (`EXPECTED_CREDITS_HASH = 'beb2e815'`) + `verifyCreditsIntegrity()` a `verifyDomCreditsIntegrity()`, které při startu i během renderovací smyčky ověřují přítomnost a viditelnost `[data-credits-anchor="footer"]`.
- **Dokumentace a GitHub Pages:**
  - `.gitignore`, `LICENSE` (MIT), `README.md` (`107` ř. — odkaz na živou hru, 36 figurek, 4 persony, návod na bezplatný Gemini klíč, *English Summary*), `AGENTS.md` (symlink `GEMINI.md`), `TASK.md`.
  - `.github/workflows/deploy.yml` — automatický CI/CD build (`npm ci`, `npm run build` na Node 22) a nasazení `./dist` na GitHub Pages při pushi do `main` nebo ručním spuštěním.

---

## 3. Technická pravidla & známé citlivé body (na co nesahat bez rozmyslu)

1. **Bezstavovost `REŽIM: TAH`:** Do LLM nikdy neposílat rostoucí historii uživatelských promptů se starými seznamy legálních tahů. Kontext partie nesou výhradně `recentSanMoves`, `recentTaunts` a čerstvý výstup `buildFieldIntelligence()`.
2. **Povinný reset `MultiPV` v `src/engine/snitchWorker.ts`:** Po dokončení `getCandidateMoves()` musí `snitchWorker.ts` vždy vrátit `setoption name MultiPV value 1`. Pokud zůstane `MultiPV > 1`, výrazně se zpomalí průběžné hodnocení tahů hráče v `evaluateMove()`.
3. **Kompatibilita se statickým GitHub Pages hostingem:**
   - V `vite.config.ts` ponechat `base: './'`.
   - Veškeré statické cesty k assetům a workerům řešit přes relativní cesty (`assets/...` v `manifest.json` a `resolveAssetUrl()` nad `import.meta.env.BASE_URL`).
   - Ponechat `useLocalProxy: false` jako výchozí hodnotu a přímé klientské `fetch` volání v `src/ai/llmClient.ts` (na GitHub Pages žádný Node backend neběží).
4. **Ochrana autorství v `src/config/credits.ts`:**
   - Neměnit hodnoty v `CREDITS` bez odpovídající aktualizace `EXPECTED_CREDITS_HASH`.
   - Neodstraňovat ani neskrývat patičku `[data-credits-anchor="footer"]` v `src/main.ts` / `src/style.css` — renderer záměrně zastaví Canvas a zobrazí chybovou obrazovku integrity.
5. **Regex pro třídění modelů (`classifyModelTier`):**
   - V `src/ai/settings.ts` i `vite.config.ts` zachovat hranice slov (`\b(?:flash|lite|mini|...)\b`), jinak podřetězec `mini` falešně zařadí modely `gemini-*` (např. `gemini-4-neon`) do lehké kategorie `fast`.
6. **Jediný zdroj pravdy pro persony a Blender 5.3 API:**
   - Texty a pravidla v `src/ai/personas.ts` neměnit ani nezjemňovat bez výslovného zadání.
   - V `scripts/generate_assets.py` nepoužívat odstraněné Blender 4.x/3.x konstrukce (`BLENDER_EEVEE_NEXT`, `ShaderNodeTexMusgrave`, `mesh.use_auto_smooth`).

---

## 4. Náměty na další vylepšení (Backlog pro příště)

- **Auto-save partie & PGN export:** Automatické ukládání rozehrané partie (FEN, historie tahů, chat log, aktivní pohled a konfigurace) do `localStorage` pro přežití refreshu stránky + tlačítko pro stažení/zkopírování partie ve formátu PGN.
- **Volitelný ukazatel výhody (Eval Bar):** Přepínatelný sloupcový indikátor hodnocení pozice napojený na Stockfish bonzáka (přepínatelný v horní liště se zachováním momentu překvapení při vypnutí).
- **Poslušnost AI vůči Polní rozvědce / editor vlastní persony:** Přepínač taktické disciplíny AI (např. *Taktik* vs. *Vyvážený* vs. *Volná ruka bez nápovědy*) a možnost nadefinovat si vlastní personu přímo v UI.
- **Šachové hodiny, kapitulace & TTS:** Volitelné tempo hry (např. 5+3, 10+0), možnost vzdát bitvu / nabídnout remízu a volitelné předčítání hlášek přes Web Speech API.
