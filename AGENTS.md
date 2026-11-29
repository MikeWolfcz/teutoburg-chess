# AGENTS.md – Pravidla vývoje pro Teutoburg Chess (2.5D Isometric AI Chess)

## 1. Prostředí a Headless Blender (`bpy`)
- Před psaním nebo spuštěním `scripts/generate_assets.py` VŽDY nejprve ověř nainstalovanou verzi příkazem `blender --version`.
- Přizpůsob Python API konkrétní verzi Blenderu (např. Blender 4.x používá `BLENDER_EEVEE_NEXT` místo `BLENDER_EEVEE` a v `Principled BSDF` má `Specular IOR Level` místo `Specular`).
- Skript musí běžet plně headless: `blender --background --python scripts/generate_assets.py`.
- Renderuj s `film_transparent = True`, ortografickou izometrickou kamerou a konzistentním osvětlením, aby deska i všechny figurky měly stejný směr stínů a tón.
- **Zákaz ručního odhadování souřadnic:** Pro desku i každou figurku vypočítej přesné normalizované 2D souřadnice (středy a rohy všech 64 políček + kotvicí bod středu podstavce každé figurky) pomocí `bpy_extras.object_utils.world_to_camera_view` a ulož je do `public/assets/manifest.json`.
- Při generování assetů vždy vyrenderuj také přehledový `public/assets/preview_sheet.png` se všemi 24 figurkami vedle sebe pro rychlou vizuální kontrolu.
- **Ověřené prostředí (2026-11):** `Blender 5.3.0`, `Node v22.22.1`. V Blenderu 5.x používej `CYCLES` (CPU + OpenImageDenoise) se skutečným `is_shadow_catcher = True` při `film_transparent = True` (nebo `BLENDER_EEVEE`, protože `BLENDER_EEVEE_NEXT` v 5.x neexistuje). Nepoužívej odstraněné `ShaderNodeTexMusgrave` ani `mesh.use_auto_smooth`; v `Principled BSDF` používej `Specular IOR Level` / `Coat Weight`.

## 2. Architektura a Frontend
- Použij **Vite + čistý TypeScript (nebo ES Modules JS) + HTML5 Canvas** bez zbytečně těžkých 3D knihoven (žádné Three.js – vše je čistý 2.5D pre-render).
- Pravidla šachů řídí výhradně knihovna `chess.js`. LLM NIKDY nekontroluje legalitu tahu ani neudržuje stav šachovnice.
- **Stockfish (Tajný bonzák):** Použij single-threaded WASM variantu Stockfishe v samostatném Web Workeru, aby aplikace nevyžadovala `SharedArrayBuffer` ani speciální COOP/COEP hlavičky.
- **LLM API Proxy:** Ve `vite.config.js` implementuj lokální server middleware na endpointu `POST /api/llm`, který přeposílá požadavky na vybraného poskytovatele (Gemini, OpenAI, Anthropic, OpenRouter / Custom). Zabráníš tím CORS chybám v prohlížeči. API klíče se ukládají lokálně v `localStorage` (nikdy je nehardcoduj do kódu ani necommituj).

## 3. Jazyk, Persony a Robustnost AI
- Veškeré UI, hlášky, komentáře a system prompty jsou v přirozené, jadrné **češtině**.
- Zakazuj modelům korporátní slušnost, klišé typu „Zajímavý tah!“ a používání cizích abeced (sanitizuj případné zatoulané znaky).
- Vždy vynucuj strukturovanou JSON odpověď: `{"move": "<legální UCI tah>", "taunt": "<1–2 úderné věty>"}`.
- Pokud LLM vrátí neplatný JSON nebo nelegální tah, proveď automaticky až 3 pokusy (s chybovou hláškou zpět modelu). Pokud všechny selžou, zahraj fallback tah ze Stockfishe (omezená hloubka) a vypiš stylovou záložní hlášku v roli persony, aby hra nikdy nezamrzla.

## 4. Verifikace před dokončením
- Po vygenerování assetů ověř existenci `board.png`, všech 24 PNG figurek, `preview_sheet.png` a validního `manifest.json`.
- Ověř `npm run build` bez TypeScript/bundler chyb.
- Otestuj pohyb figurek, otočení desky (hra za bílé i černé), vyhodnocení Stockfish workeru a validaci JSON parseru včetně fallbacku.