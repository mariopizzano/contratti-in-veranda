# QA Report — Monopoly 3D, Fase 2 (HUD/3D/regia "Solo carte")

Data: 23 dicembre 2026
Agente: A4 (QA e verifica Fase 2)

## Ambiente

- OS: Windows (host di sviluppo), Node.js `v22.18.0`, npm workspaces.
- Browser E2E: Chromium di Playwright `1.66.1` con GPU hardware (`--use-angle=d3d11 --enable-gpu --ignore-gpu-blocklist`, config attuale); fallback SwiftShader solo su piattaforme non Windows o con `E2E_SWIFTSHADER=1`.
- Server E2E: `node scripts/e2e-server.mjs` avviato da Playwright su `http://localhost:3111`, dati puliti in `.e2e-data`, `AUTH_DEV_MODE=true`, nessun `DATABASE_URL` (account DB disabilitato, modalità ospite), `TRUST_PROXY=false`.
- Build web: `apps/web/dist` aggiornata dal lead (bundle `assets/index-CTMSVKM-.js`, CSS `assets/index-B_1nwikr.css`, timestamp 21:40:58 successivo alle ultime modifiche sorgente delle 21:40:48). Non è stato necessario ricostruire durante la QA.
- Server di debug del lead su `http://localhost:3000` non usato dalla suite.
- Nessuna modifica a codice di produzione, config o lockfile; nessun `npm install`, nessun commit. Modificati solo file in `tests/e2e/**` e questo report.

## Comandi esatti

```powershell
# Suite end-to-end (avvia da sola il server E2E pulito su :3111, 12 test)
npx playwright test

# Suite Vitest (motore, server, web, acceptance)
npm test

# Typecheck completo
npm run typecheck

# Test di carico Socket.IO (server dedicato su :3112)
$env:PORT='3112'; $env:HOST='127.0.0.1'; $env:TRUST_PROXY='true'; $env:AUTH_DEV_MODE='true';
$env:WEB_DIST=(Resolve-Path apps/web/dist).Path;
$env:DATA_DIR="$env:TEMP\opencode\monopoly-load-data";
node --import tsx apps/server/src/index.ts
# poi, in un'altra shell:
$env:LOAD_BASE_URL='http://127.0.0.1:3112'; $env:LOAD_ROOMS='12'; $env:LOAD_PLAYERS='2';
$env:LOAD_ACTIONS='8'; $env:LOAD_XFF='1'; $env:LOAD_CONCURRENCY='6';
node tests/load/socket-load.mjs
# secondo scenario: LOAD_ROOMS=20, LOAD_ACTIONS=12, LOAD_CONCURRENCY=20
```

## Risultati

### Playwright E2E — `npx playwright test`

Esecuzione completa finale: **12 passati, 0 falliti, 0 saltati** (`4.1m`).

| File | Test | Esito | Tempo (run finale) | Copertura |
|---|---|---|---|---|
| `tests/e2e/room-private.spec.ts` | Alice crea la stanza, Bob entra da invito con pedina, lobby e avvio partita con HUD e canvas | ✅ | 1.8s | Flusso 2 browser, top bar "Solo carte" |
| `tests/e2e/room-private.spec.ts` | kick dell’ospite e uscita volontaria aggiornano la lobby | ✅ | 1.1s | Kick/uscita |
| `tests/e2e/gameplay.spec.ts` | bot gioca più turni: acquisto, asta completa, carte, fine turno e galleria carte proprietà | ✅ | 1.3m* | Bot UI, acquisto/asta/carte, galleria a carte |
| `tests/e2e/gameplay.spec.ts` | privacy carte e lettura 3D: CardRevealed solo al pescatore, "Ho letto, continua" + testo solo sr-only, "sta pescando…" all’altro, nessun leak nei frame | ✅ | 42.9s* | Privacy WS + carta 3D senza modale |
| `tests/e2e/phase2-hud.spec.ts` | risultato dadi ritardato e camera Panoramica→Dinamica→Libera + drag | ✅ | 9.0s | Risultato dadi ritardato, camera |
| `tests/e2e/reconnect.spec.ts` | reload del giocatore attivo: rientro automatico con saldo/posizione/turno invariati, poi altra azione | ✅ | 23.3s | Rientro automatico |
| `tests/e2e/reconnect.spec.ts` | disconnessione del giocatore attivo: l’altro vede offline e "In attesa di …", poi rientro automatico e gioco che continua | ✅ | 2.4s | Offline/attesa + rientro |
| `tests/e2e/cc-mobile.spec.ts` | host mobile 390×844 e ospite desktop: lobby CC, HUD Solo carte senza overflow, galleria/menu e bottoni raggiungibili | ✅ | 6.6s | Tema CC + mobile |
| `tests/e2e/account.spec.ts` | form magic link e Google visibili, validazione email, errore gestito senza DB e banner `?error` | ✅ | 1.1s | `/account` ospite/DB disabilitato |
| `tests/e2e/gallery.spec.ts` | galleria "Le mie proprietà" a carte (opzione OFF): immagini contratto, dettaglio con azioni, messaggio gruppo incompleto, Esc | ✅ | 15.0s | Galleria + variante OFF |
| `tests/e2e/building.spec.ts` | costruzione senza monopolio ON: costruisce su strada senza gruppo completo dalla galleria, casa visibile e saldo ridotto | ✅ | 13.0s | Opzione `buildWithoutMonopoly` ON |
| `tests/e2e/trade.spec.ts` | scambio fisico 3D: bozza con disclosure DOM e cash, invio proposta, l’altro seleziona e accetta, offerta sparisce e gioco continua | ✅ | 47.7s | TradeBar + tavolo 3D |

\* I tempi di `gameplay.spec.ts` (e in parte degli altri test dopo il quinto) includono l'attesa di cadenza delle creazioni stanza: il server limita a 5 stanze/minuto per IP (`ROOM_CREATES_PER_MINUTE`) e `helpers.ts` registra i timestamp in `test-results/.room-create-timestamps.json`. La suite crea 11 stanze dallo stesso localhost.

Note sui test E2E:

- **Bot UI riscritto per la nuova UI**: `playGameWithBot` in `tests/e2e/helpers.ts` usa solo i controlli reali della barra comandi `.hud-dock-wrap` (`.phase-bar--purchase`, `.phase-bar--auction`, `.phase-bar--card`, `.phase-bar--debt`, `button.dock-primary`, `Fine turno`, `Conferma bancarotta`) e i frame WebSocket solo per osservare lo stato e sincronizzare le attese. Nessun selettore di vecchi modali/drawer.
- **HUD**: `readHudPlayers`/`expectHudToMatch` leggono i chip compatti (nome, saldo `€`, `data-active`, `is-me`, `is-offline`, flag prigione). La vecchia colonna `props` non esiste più nella top bar. La top bar espone 4 azioni (`Le mie proprietà`, `Scambia`, `Camera: …`, `Menu`).
- **Risultato dadi ritardato** (`phase2-hud.spec.ts`): dopo il click su `Lancia i dadi` viene atteso `.action-dock--busy` con `Azione in corso…`; durante tutto il periodo busy si campiona l'HUD visibile (`.hud-top`/`.hud-dock-wrap`/`.hud-feedback`, esclusi gli `.sr-only`): nessun `.roll-summary`, nessun testo `Totale`, nessuna espressione `d + d = d`, nessun pulsante nella dock, nessun `[role=dialog]`, nessun registro visibile. All'inizio del busy anche la live region sr-only non contiene ancora il risultato. A coda finita (risolti eventuali prompt di acquisto/carta/debito con la barra) `.roll-summary` compare con `aria-label` `Risultato dei dadi: d1 più d2, totale N` (più `, doppio` se doppio), testo `d1+d2=N` e badge `Doppio` solo se `DiceRolled.doubles`. La voce di registro del tiro è verificata nella schermata `Menu` → `Ultime azioni` (`.menu-log`), non nell'HUD.
- **Privacy carte e lettura 3D** (`gameplay.spec.ts`): per ogni pesca osservata, chi pesca riceve `CardRevealed` con `cardId`/`text`, vede la barra `.phase-bar--card` con **solo** il pulsante `Ho letto, continua` (unico bottone nella dock), nessun `[role=dialog]`, nessun testo della carta nell'HUD visibile, testo presente solo nella live region `.sr-only` (`Carta Probabilità/Imprevisti: …`). Gli altri ricevono la vista `pendingCard` filtrata `{ playerId, deck, cardId:null, text:null, effect:null }`, vedono `X sta pescando…`, non hanno `.phase-bar--card` né testo carta nel body/sr-only. Nessun frame dell'altro contiene `CardRevealed` o il contenuto prima di `CardResolved`; dopo la conferma il bot prosegue per ≥6 turni.
- **Galleria carte** (`gameplay.spec.ts` + `gallery.spec.ts`): `.gallery-screen` a schermo pieno con titolo `Carte contratto`, sezioni `Le mie proprietà` e `Gli altri giocatori`, nessun `.prop-item` (vecchia lista), tile `.deed-tile` con immagini reali `img.deed-card__img` (`data:image/png;base64,…`, `complete && naturalWidth>0`). Il dettaglio `.gallery-detail` mostra titolo, 4 pulsanti azione (`Costruisci casa/albergo`, `Vendi edificio`, `Ipoteca proprietà`, `Riscatta ipoteca`), `Chiudi dettaglio`, `Torna al gioco` e chiusura con Esc. Con opzione OFF la costruzione è disabilitata con motivo `Devi possedere tutte le strade del gruppo per costruire.` e nota `Per costruire devi possedere tutte le strade del gruppo.`.
- **Camera** (`phase2-hud.spec.ts`): default `Camera: Panoramica` (tabellone intero), ciclo `Panoramica → Dinamica → Libera → Panoramica` con canvas sempre presente/visibile; drag in Libera senza errori; drag da Panoramica passa a `Camera: Libera` (il test attende ~800 ms dopo il ritorno a Panoramica per lasciar finire il tween di rifit di ~600 ms durante il quale OrbitControls è disabilitato).
- **Costruzione senza monopolio ON** (`building.spec.ts`): switch `#create-build-without-monopoly` dentro `details.adv` (Opzioni avanzate), riflesso in lobby (`#lobby-build-without-monopoly` `aria-checked=true`) e nel riepilogo regole dell'ospite (`Attiva (variante non ufficiale)`), `game.options.buildWithoutMonopoly === true`. Il bot acquista finché il giocatore attivo possiede una strada in un gruppo **non** completo e fase `awaiting_end_turn`; dalla galleria il dettaglio mostra la nota `Variante attiva`, `Costruisci casa (€ X)` è abilitato; il click produce `BuildingBuilt`, `houses=1`, una casa in meno in banca, saldo ridotto del costo, badge `1 casa` e un pip casa acceso sia nel dettaglio sia nella tile in griglia. Nessuno skip nella run finale.
- **Scambio fisico 3D** (`trade.spec.ts`): il bot porta Alice e Bob a possedere almeno una proprietà ciascuno; Alice apre `Scambia`, sceglie Bob, verifica canvas visibile e nessun `[role=dialog]`, disclosure `Proprietà (N selezionate di M)` per entrambi i lati, controlli cash `-50/-10/-1/+1/+10/+50` (verifica `€ 59 → € 60`), seleziona una proprietà per lato dal disclosure DOM, invia. L'offerta appare nella barra di entrambi (`Inviata`/`In arrivo`, proprietà e `€ 60`); selezionandola compare lo stato selezionato e il canvas resta visibile; Bob vede `Accetta`/`Rifiuta` (Alice `Annulla`), accetta. L'offerta sparisce da entrambe le barre (`Nessuna offerta aperta.`), `TradeAccepted`, proprietà scambiate, cash Alice `-60` e Bob `+60`; chiusa la barra il gioco prosegue con il tiro/fine turno del giocatore attivo. Nessuno skip nella run finale.
- **Disconnessione** (`reconnect.spec.ts`, secondo test): chiusa la pagina del giocatore attivo, l'altro vede badge offline sul chip, `.action-dock--offline` con `In attesa di <nome>…`, `room:update` con `connected:false`. Riaprendo la pagina nello stesso contesto avviene il rientro automatico (nessun form, stesso nome, snapshot `reset:true` con saldi invariati); l'altro vede sparire offline e `Turno di <nome>`; il giocatore rientrato tira i dadi e entrambi convergono sullo stesso nuovo stato.
- **Riconnessione reload** (`reconnect.spec.ts`, primo test): invariato nella sostanza, aggiornati i selettori (`button.dock-primary`, attesa presentazione idle) e verificato `localStorage.mono_room`.
- **Mobile/CC** (`cc-mobile.spec.ts`): 390×844 senza overflow orizzontale su lobby, HUD, galleria, menu e dopo il tiro; bounding box dei 4 pulsanti top bar e del bottone primario dentro il viewport; tema `cc` nella lobby e nello stato; `Costruzione senza monopolio` visibile nel riepilogo e nel Menu; nessun `[role=dialog]` durante il gioco.
- **Diagnostica errori**: `pageerror` e `console.error` non attesi falliscono il test. Filtri ammessi ridotti a solo rumore GL/WebGL/SwiftShader (`SwiftShader`, `GL Driver Message`, `GPU stall due to ReadPixels`, `WebGL`). Il filtro `/favicon` è stato rimosso e non è più comparso alcun errore favicon; l'unico filtro aggiuntivo è il `503` atteso su `/api/auth/magic-link` nel test account senza DB.

### Vitest — `npm test`

- **42 file di test, 728 test passati, 0 falliti** (`9.41s`).
- Copre: motore (`packages/game-engine`), acceptance (`tests/acceptance`, 14 file), server HTTP/Socket/stanze/restart/validazione, auth e DB puri, director, theme-art layout, geometria 3D, desk (layout, wealth, banknotes), `HudBars`, `AccountPage`.
- `npm run typecheck`: pulito (protocol, themes, game-engine, server, web).

### Test di carico Socket.IO — `tests/load/socket-load.mjs`

Lo script è rimasto compatibile con la Fase 2 senza modifiche: `room:create` senza `settings` usa i default del server (incluso `buildWithoutMonopoly:false`), connessioni WebSocket con cookie ospite da `/api/me`, comandi reali (`ROLL_DICE`, `BUY/DECLINE_PROPERTY`, `RESOLVE_CARD`, `PAY_DEBT`, `PLACE_BID`/`PASS_BID`, `END_TURN`).

Server dedicato su `http://127.0.0.1:3112` con `TRUST_PROXY=true` e `X-Forwarded-For` distinto per stanza/giocatore:

| Scenario | Durata | Stanze create/avviate/completate | Socket | Azioni ok/fallite | Errori | Latenze comando (ms) |
|---|---|---|---|---|---|---|
| 12 stanze × 2 × 8 azioni (concorrenza 6) | 114 ms | 12/12/12 | 24 | 96 / 0 | 0 | avg 2.52 · p50 2.42 · p95 3.41 · p99 3.60 · max 3.60 |
| 20 stanze × 2 × 12 azioni (concorrenza 20) | 165 ms | 20/20/20 | 40 | 240 / 0 | 0 | avg 6.93 · p50 5.96 · p95 15.90 · p99 16.16 · max 16.22 |

Dettaglio 20 stanze (ms): `roomCreate` avg 2.52 / p95 3.32; `roomJoin` avg 3.53 / p95 4.00; `startGame` avg 5.27 / p95 7.09; primo `game:update` avg 5.17 / p95 6.98. `game:update` ricevuti (host): 260, eventi: 620. Dettaglio 12 stanze: `roomCreate` avg 1.87 / p95 3.90; `roomJoin` avg 2.19 / p95 3.71; `startGame` avg 2.74 / p95 3.97; primo `game:update` avg 2.54 / p95 3.52; `game:update` host 108, eventi 261.

## Copertura per requisito Fase 2

1. **Flusso stanza privata 2 browser** — `room-private.spec.ts`: Home, creazione, codice/URL, invito con pedina, lobby con opzione `Costruzione senza monopolio`, avvio, HUD "Solo carte" con 4 azioni, canvas 3D, nessun errore non atteso.
2. **Bot e partita reale** — `gameplay.spec.ts`: ≥8 turni, acquisto diretto con verifica saldo/evento, asta con ≥2 offerte/passo/vincitore, carte risolte con `Ho letto, continua`, `Fine turno`, HUD allineato, galleria carte del compratore con dettaglio.
3. **Risultato dadi ritardato** — `phase2-hud.spec.ts`: nessun totale/espressione/log visibile né modali durante `Azione in corso…`; risultato e badge `Doppio` (se doppio) a coda finita, coerenti con `DiceRolled`; registro nel Menu.
4. **Lettura carta 3D e privacy** — `gameplay.spec.ts`: `CardRevealed` solo al pescatore, testo solo sr-only per il pescatore, nessun testo visibile, `X sta pescando…` all'altro, nessun leak nei frame prima di `CardResolved`, nessuna modale.
5. **Galleria "Le mie proprietà" a carte** — `gameplay.spec.ts` + `gallery.spec.ts`: `.gallery-screen`, immagini contratto theme-art, dettaglio con 4 azioni, `Torna al gioco`, Esc, stato vuoto su mobile.
6. **Camera** — `phase2-hud.spec.ts`: default Panoramica, ciclo completo, canvas presente, drag in Libera e passaggio Panoramica→Libera senza errori.
7. **Scambio fisico 3D** — `trade.spec.ts`: bozza, disclosure DOM, cash, invio, offerta nella barra, selezione con canvas visibile, accettazione, rimozione offerta, cambio proprietà/saldi, gioco che continua.
8. **Costruzione senza monopolio** — `building.spec.ts` (ON: switch in Home, lobby, note variante, costruzione senza gruppo, casa/badge, saldo) e `gallery.spec.ts` (OFF: blocco e messaggio gruppo incompleto).
9. **Disconnessione** — `reconnect.spec.ts`: offline badge + `In attesa di …` sull'altro, rientro automatico, tiro successivo e stato convergente.
10. **Tema CC + mobile** — `cc-mobile.spec.ts`: 390×844 senza overflow, galleria/menu pieni, bottoni nel viewport, tema CC.
11. **Kick/uscita** — `room-private.spec.ts`; **`/account`** — `account.spec.ts`.
12. **Carico** — `tests/load/socket-load.mjs` (numeri sopra).

## Bug trovati e osservazioni

Nessun bug funzionale bloccante o critico dell'applicazione rilevato nella suite finale (12/12 E2E verdi).

Osservazioni non bloccanti (non corrette, come da mandato):

- **[Osservazione, accessibilità/regia] Annuncio sr-only del tiro durante il movimento**: quando i dadi 3D si fermano (`onRollSettled`), la regia emette `DiceRolled` come evento presentato; la live region `.sr-only` annuncia quindi `X lancia i dadi: d + d = N` e la voce entra in `store.log` mentre il segnaposto può ancora muoversi e la barra mostra `Azione in corso…`. L'HUD **visibile** resta comunque privo di totale/espressione/registro finché la coda non è finita e `.roll-summary` compare solo dopo `presentation.busy === false` (verificato campionando tutto il periodo busy). Se si desidera che anche l'annuncio sr-only/registro del tiro compaia solo a coda finita, va spostato l'aggiornamento oltre il batch di movimento; al momento è coerente con il contratto A8 (`onEventPresented` dopo l'animazione del singolo evento).
- **[Osservazione UX camera] Drag nei ~600 ms successivi al ritorno a Panoramica**: OrbitControls è disabilitato durante il tween di rifit (`tweening`), quindi un drag immediato dopo il click su `Camera: Panoramica` (o `Dinamica`) viene ignorato finché il tween non termina; dopo ~600 ms il drag passa regolarmente a `Libera`. Il test attende 800 ms prima del drag in Panoramica.
- **Favicon**: il 404 di `/favicon.ico` segnalato nella QA precedente non si è più verificato; il filtro è stato rimosso dalla diagnostica.

## Limiti della verifica

- Solo Chromium desktop/emulazione viewport mobile; nessun test su Firefox/WebKit, touch reale o GPU integrate differenti.
- Non coperti in E2E: login Google/SMTP/Postgres reali, timer di turno automatici, pausa/ripresa, ritorno alla lobby e fine partita/bancarotta via UI, partite con 3–8 giocatori, scambi con carte uscita di prigione o rifiuto/annullamento (coperti a livello motore/API da Vitest), audio, interazioni 3D via raycast (es. click sui contratti 3D nello scambio o sulla carta 3D) — la selezione nello scambio è verificata via disclosure DOM; la carta 3D è verificata indirettamente (nessun DOM carta, canvas presente, `presentCard` coperto da Vitest).
- `building.spec.ts`, `gallery.spec.ts` e `trade.spec.ts` dipendono dai dadi casuali per il setup; hanno una guardia di skip motivata (400 azioni) ma nella run finale sono passati tutti senza skip. Il test trade ha impiegato 47.7s per il setup.
- Privacy: verificati frame WebSocket e DOM dei browser, non i log del server.
- Test di carico eseguito in locale (stessa macchina, loopback) con `127.0.0.1:3112`, `TRUST_PROXY=true` e XFF distinto: numeri indicativi, non rappresentano rete reale o carico sostenuto. Non è stata ripetuta in questa sessione la verifica separata del rate limit senza XFF.
- La suite E2E dipende dal limite di 5 creazioni stanza/minuto per IP: la cadenza in `helpers.ts` allunga i tempi dei test oltre la quinta stanza.

## File modificati / creati

- `tests/e2e/helpers.ts` (riscritto per HUD "Solo carte", bot, privacy, galleria, camera, trade, owner property)
- `tests/e2e/room-private.spec.ts`
- `tests/e2e/gameplay.spec.ts`
- `tests/e2e/reconnect.spec.ts`
- `tests/e2e/cc-mobile.spec.ts`
- `tests/e2e/account.spec.ts`
- `tests/e2e/building.spec.ts`
- `tests/e2e/gallery.spec.ts` (nuovo)
- `tests/e2e/phase2-hud.spec.ts` (nuovo)
- `tests/e2e/trade.spec.ts` (nuovo)
- `docs/qa-report.md` (aggiornato)
- `tests/load/socket-load.mjs`: non modificato (verificato compatibile con la Fase 2)

## Verifica finale del lead — Fase 2 (23 dicembre 2026)

- **Vitest**: `npm test` → **42 file, 728 test passati, 0 falliti**.
- **Typecheck**: `npm run typecheck` pulito su tutti i workspace; `npm run build` verde.
- **Playwright locale** (`npx playwright test`, GPU D3D11): **12 passati, 0 falliti, 0 saltati** (5.6m), inclusi:
  risultato dadi ritardato, lettura carta 3D con `Ho letto, continua` e privacy, galleria carte,
  costruzione senza monopolio ON, scambio fisico 3D con bozza/offerta/accettazione, disconnessione e
  rientro automatico, tema CC + mobile.
- **Verifica visiva manuale**: screenshot reali di panoramica desktop (board intero, barra sottile, barra
  comandi, plance patrimonio con € e mazzette), carta Probabilità in lettura 1200×1800 senza overlay,
  contratto/asta in lettura 3D, bozza scambio 3D, galleria carte.
- **Deploy produzione**:
  - frontend pubblicato in modo soft (nuovi asset aggiunti senza rimuovere i vecchi, `index.html`
    sostituito atomicamente): `index-CTMSVKM-.js`, `index-B_1nwikr.css`;
  - server aggiornato e riavviato; la stanza attiva `ABC234` è sopravvissuta intatta (stessi giocatori,
    saldi, posizioni, 21 proprietà, `seq` 377, fase `awaiting_roll`), grazie a SQLite + snapshot;
  - **Playwright contro la produzione** (`E2E_BASE_URL=https://game.example.com`):
    `building.spec.ts` e `phase2-hud.spec.ts` → **2/2 passati** (26.3s), quindi valuta €, opzione
    `buildWithoutMonopoly` ON, risultato dadi ritardato e camera Panoramica→Dinamica→Libera funzionano
    live;
  - WebSocket produzione + `room:create` → ok; health 200; magic link SES già verificato in precedenza.
