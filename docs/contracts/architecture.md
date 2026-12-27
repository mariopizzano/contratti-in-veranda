# Monopoly 3D — Contratti di architettura (Ondata 0, congelati)

Questo documento è la fonte di verità per tutti gli agenti. I tipi TypeScript in
`packages/protocol/src/index.ts` sono il contratto executabile: in caso di dubbio vale il tipo.

Regole di collaborazione:

- Ogni agente scrive **solo** nelle cartelle di cui è proprietario (vedi tabella sotto).
- Nessuno modifica `package.json`, `package-lock.json`, `tsconfig*.json`, `vitest.config.ts`,
  `packages/protocol/**` o questo documento. Le dipendenze sono già installate dal lead.
- Per cambiare un contratto: scrivere una nota nel riepilogo finale al lead.
- Comandi di verifica: `npm run typecheck`, `npm test`, `npm run build`.
- Il workspace è condiviso: non fare `git reset`, `git checkout`, `npm install` o pulizie globali.

## Proprietà delle cartelle

| Agente | Cartelle/file di proprietà |
|---|---|
| Lead | root config, `packages/protocol/**`, `apps/web/src/app/**`, `apps/web/src/store/**`, `apps/web/src/socket/**`, `apps/web/src/stageBridge.ts`, `docs/contracts/**` |
| A1 Dati Classico | `packages/themes/src/classic.ts`, `docs/rules/c1009.md` |
| A2 Dati CC | `packages/themes/src/cc.ts`, `docs/rules/cc-edition.md` |
| A3 Motore | `packages/game-engine/**` (tranne `tests/acceptance` top-level) |
| A4 QA | `tests/acceptance/**`, `tests/unit/**`, `tests/e2e/**`, `tests/load/**`, `docs/qa-report.md` |
| A5 Server | `apps/server/**` (tranne `src/auth/**`, `src/db/**`, `migrations/**`) |
| A6 Arte 2D | `apps/web/src/theme-art/**` |
| A7 Scena 3D | `apps/web/src/three/**` |
| A8 Regia | `apps/web/src/director/**`, `apps/web/src/audio/**` |
| A9 HUD | `apps/web/src/ui/**`, `apps/web/src/styles/**` |
| A10 Account | `apps/server/src/auth/**`, `apps/server/src/db/**`, `apps/server/migrations/**`, `apps/web/src/features/account/**` |
| A11 Infra | `Dockerfile`, `docker-compose.yml`, `.dockerignore` |

`packages/themes/src/index.ts` è del lead e importa `classicTheme` da `./classic` e `ccTheme` da `./cc`.

## Stack

- TypeScript strict, ESM, Node 22, npm workspaces.
- `packages/protocol`: tipi condivisi (nessuna dipendenza runtime).
- `packages/themes`: dati dei due temi (`classicTheme`, `ccTheme`).
- `packages/game-engine`: motore puro e deterministico.
- `apps/server`: Node 22 + Fastify + Socket.IO + `node:sqlite` (stanze) + `pg` (account/storico) + `nodemailer`.
- `apps/web`: React 19 + Vite + React Three Fiber/Three.js + GSAP + Zustand + Tailwind NON usato (CSS custom in `apps/web/src/styles` e `src/ui`).

## 1. Tema (`Theme`)

- `spaces`: **sempre 40**, indici 0..39 nella disposizione classica:
  - 0 VIA (go), 2/17/33 community, 4/38 tax, 5/15/25/35 station, 7/22/36 chance,
    10 jail, 12/28 utility, 20 free, 30 gotojail.
  - Le 22 strade hanno `group` + `deed.kind === 'street'` e gruppi 2/3/3/3/3/3/3/2.
  - `deed` presente per street/station/utility. `taxAmount` per le tasse. `deck` per le carte.
- `cards.chance` e `cards.community`: **16 carte ciascuno**, id univoci (`ch-01`.., `cc-01`..),
  `deck` coerente, `text` italiano, `effect` in `CardEffect`.
- `groups`: 8 gruppi con colori legati al tema. `tokens`: 8 token classici. `banknotes`: tagli 1,5,10,20,50,100,500.
- `labels.currency`: `"M"`; i prezzi sono numeri interi (es. 60, 1500).
- `art`: palette + testi per il centro tabellone e disclaimer. Il disclaimer classico deve dire:
  "Progetto fan privato non commerciale, non affiliato né sponsorizzato da Hasbro. MONOPOLY è un marchio registrato di Hasbro."

## 2. Motore di gioco (`@monopoly/game-engine`)

API pubblica (obbligatoria):

```ts
import type { Theme, RoomOptions, GameState, GameEvent, GameView, GameCommand, PlayerId, TokenId } from '@monopoly/protocol';

export interface NewGamePlayer { id: PlayerId; name: string; tokenId: TokenId; color: string; }
export interface CreateGameInput {
  gameId: string;
  theme: Theme;
  options: RoomOptions;
  players: NewGamePlayer[];
  seed: string;
}
export interface CommandOk { ok: true; state: GameState; events: GameEvent[]; }
export interface CommandErr { ok: false; code: string; message: string; }
export type CommandResult = CommandOk | CommandErr;

export function createGame(input: CreateGameInput): { state: GameState; events: GameEvent[] };
export function applyCommand(state: GameState, playerId: PlayerId, command: GameCommand, theme: Theme): CommandResult;
export function viewFor(state: GameState, viewerId: PlayerId | null): GameView;
export function filterEventsForViewer(events: GameEvent[], viewerId: PlayerId | null): GameEvent[];
export function validateTheme(theme: Theme): string[]; // array di errori, vuoto se valido
export function netWorth(state: GameState, playerId: PlayerId, theme: Theme): number;
```

Regole di implementazione:

- Deterministico: PRNG mulberry32; `state.rngState` è l'unico stato casuale. Nessun `Math.random`, `Date.now`, I/O.
- `createGame`: giocatori 2..8, id univoci, token univoci; `cash = options.startingCash`, `position = 0`,
  `properties` con una entry per ogni casella con `deed` (owner null, houses 0, mortgaged false);
  mazzi mescolati dal seed; `buildings = { houses: 32, hotels: 12 }`; `activePlayerId` scelto con RNG;
  `turnNumber = 1`; `pot = 0`; `trades = []`; `nextTradeSeq = 1`; `seq` incrementato per ogni evento.
  Eventi iniziali: `GameStarted`, `TurnStarted`.
- `applyCommand` è puro: non muta `state` di input; in caso di errore restituisce `{ ok:false, code, message }`
  senza eventi. Ogni evento emesso ha `seq` progressivo (`++state.seq`). `state.seq` = seq dell'ultimo evento.
- `viewFor`: rimuove `decks`, `rngState`, `resume`, `debtQueue`; `pendingCard` è pubblica: contenuto completo per
  tutti, spettatore compreso.
- `filterEventsForViewer`: restituisce una copia di tutti gli eventi (`CardRevealed` compreso: le carte sono pubbliche).
- Errori: `code` stringa stabile in MAIUSCOLO (es. `WRONG_PHASE`, `NOT_YOUR_TURN`, `INSUFFICIENT_FUNDS`,
  `INVALID_COMMAND`, `NOT_OWNER`, `ILLEGAL_BUILD`, `ILLEGAL_SELL`, `CANNOT_MORTGAGE`, `CANNOT_UNMORTGAGE`,
  `BID_TOO_LOW`, `NOT_ACTIVE_BIDDER`, `INVALID_TRADE`, `TRADE_NOT_FOUND`, `NOT_TRADE_RECIPIENT`,
  `NO_PENDING_CARD`, `NO_DEBT`, `CANNOT_PAY`, `NOT_IN_JAIL`, `NO_JAIL_CARD`, `INVALID_SPACE`).

### 2.1 Fasi e comandi

Fasi (`GamePhase`): `awaiting_roll`, `awaiting_end_turn`, `pending_purchase`, `auction`, `pending_card`,
`pending_debt`, `game_over`.

- `ROLL_DICE`: solo fase `awaiting_roll`, solo giocatore attivo.
- `END_TURN`: solo fase `awaiting_end_turn`, solo giocatore attivo. Emette `TurnEnded` + `TurnStarted`
  (nuovo `turnNumber`, `doublesCount = 0`, `rollAgain = false`, fase `awaiting_roll`).
- Dopo ogni azione che conclude un tiro (dadi o carta), se non ci sono stati pendenti:
  se il tiro corrente era doppio (e non si è finiti in prigione) → fase `awaiting_roll`, stesso giocatore,
  `rollAgain = true`, nessun nuovo `TurnStarted`; altrimenti → fase `awaiting_end_turn`, `rollAgain = false`.
- **Dadi normali** (non in prigione): `doublesCount++` se doppio. Se arriva a 3 → `DiceRolled` (doppio),
  `Jailed { reason:'doubles' }`, posizione 10, `inJail=true`, `jailTurns=0`, `doublesCount=0`,
  nessun movimento, fase `awaiting_end_turn`. Altrimenti muove del totale.
- **Movimento**: `TokenMoved` con `from`, `to`, `path` (caselle percorse in ordine, senza la casella di partenza),
  `passedGo`, `salary` (0 o importo), `reason`. Lo stipendio si incassa passando o atterrando sul VIA
  (`from + steps >= 40`, o carta che fa il giro avanzando). `doubleGoSalary`: se si atterra esattamente
  sulla casella 0 con stipendio dovuto, `salary = 400` invece di 200. Nessuno stipendio per `goBack`,
  `goToJail`, o carte con `collectGo:false`. Lo stipendio viene accreditato direttamente e NON genera
  un `MoneyTransferred`.
- **Atterraggio** (`landOn`), in ordine:
  - `street`/`station`/`utility` libera → `PropertyOffered` + `pendingPurchase` (fase `pending_purchase`).
  - di altro giocatore, non ipotecata → affitto (`RentCharged` + pagamento o debito).
  - `tax` → importo `space.taxAmount` alla banca (o piatto se `freeParkingJackpot`).
  - `chance`/`community` → pesca: `CardDrawn` (pubblico, senza contenuto), `CardRevealed` (pubblico, con
    contenuto), `pendingCard`, fase `pending_card`.
  - `gotojail` → `Jailed { reason:'goto' }`, posizione 10, `inJail=true`, `jailTurns=0`,
    `doublesCount=0`; niente `TokenMoved`; fase `awaiting_end_turn`.
  - `free` → se `freeParkingJackpot` e `pot > 0`: `MoneyTransferred { from:'pot', to:player, reason:'pot' }`,
    `pot = 0`; altrimenti nulla.
  - `go`/`jail` (in visita) → nulla.
- **Acquisto**: `BUY_PROPERTY` (fase `pending_purchase`, attivo, cash >= prezzo) → `MoneyTransferred`
  (player→bank, `purchase`), `PropertyBought { viaAuction:false }`, proprietà al giocatore, poi finalize.
  `DECLINE_PROPERTY`: se `options.auction` → `AuctionStarted` e fase `auction`; altrimenti proprietà resta
  alla banca e finalize.
- **Asta**: `AuctionState` con `highestBid`, `highestBidder`, `activeBidders`, `passed`, `minBid`.
  - `PLACE_BID`: offerente in `activeBidders`, importo intero >= `minBid` e <= cash; aggiorna highest,
    `minBid = amount + auctionMinIncrement`, `BidPlaced`. Se `activeBidders` contiene solo il miglior
    offerente → chiusura.
  - `PASS_BID`: offerente in `activeBidders`; lo rimuove, lo aggiunge a `passed`, `BidPassed`.
    Se non ci sono più offerte possibili (activeBidders vuoto, oppure resta solo highestBidder) → chiusura.
  - Il miglior offerente corrente NON può passare (`CANNOT_PASS_AS_HIGHEST`) né offrire di nuovo
    (`ALREADY_HIGHEST`); resta in `activeBidders` finché gli altri non passano o rilanciano.
  - Chiusura: `AuctionEnded { winnerId, amount }`; se c'è un vincitore: `MoneyTransferred` (winner→bank,
    `auction`), `PropertyBought { viaAuction:true }`, proprietà al vincitore. Poi finalize (il turno è
    sempre del giocatore che aveva rifiutato). Nessuna offerta → proprietà alla banca.
- **Carte**: `RESOLVE_CARD` (fase `pending_card`, solo attivo) applica `pendingCard.effect`:
  - Emette `CardResolved` (pubblico, con contenuto) per primo.
  - Le carte non `jailFree` tornano in fondo al mazzo (prima di eventuali pescate a catena).
  - `jailFree`: aggiunge una carta al conteggio `jailCards[deck]` del giocatore, NON torna nel mazzo
    finché non viene usata (con `USE_JAIL_CARD` torna in fondo al mazzo corretto).
  - `advance`: muove in avanti fino a `to` (giro completo se `to <= from`), `collectGo !== false` →
    stipendio; atterra come da regole (con `passedGo`/`salary` in `TokenMoved`).
  - `advanceNearest`: prossima stazione/società in avanti (distanza positiva, con wrap e stipendio).
    Se libera → normale `pendingPurchase`. Se di un altro: stazione → affitto normale × `rentMultiplier`
    (2); società → lancia 2 dadi (`CardDiceRolled`), affitto = totale × `rentMultiplier` (10), a
    prescindere dal numero di società possedute.
  - `goBack`: `steps` caselle indietro lungo il percorso (nessuno stipendio), poi atterra.
  - `goToJail`: `Jailed { reason:'card' }` (posizione 10, inJail, jailTurns 0, doublesCount 0, niente TokenMoved).
  - `collect`: `MoneyTransferred` bank→player (`card`).
  - `pay`: somma alla banca (o al piatto con jackpot); se cash insufficiente → `pending_debt`.
  - `collectEach`: per ogni altro giocatore non fallito, trasferisce `amount`; chi non ha cash sufficiente
    finisce in un `debtQueue` (creditor = giocatore della carta, `toPot=false`). I debiti vengono risolti
    uno alla volta in fase `pending_debt`; ogni pagamento/fallimento riprende la coda; quando la coda è
    vuota la carta è conclusa e si finalizza.
  - `payEach`: totale = `amount × altri giocatori non falliti`. Se cash basta: un `MoneyTransferred` per
    ogni creditore (`card`). Se non basta: `pending_debt` verso `bank` per l'intero totale con
    `resume = { type:'payEach', recipients, amount }`. Al pagamento del debito il motore distribuisce
    `amount` a ogni destinatario; in caso di bancarotta il debito si estingue senza distribuire.
  - `repairs`: conta case (livelli 1..4 = `houses` case) e alberghi (livello 5 = 1 albergo) di tutte le
    proprietà del giocatore; `RepairsAssessed`; importo = case*perHouse + alberghi*perHotel; paga banca/piatto.
  - Dopo la risoluzione (se non ci sono nuovi stati pendenti) finalize secondo il tiro corrente.
    Una carta può portare su un'altra casella carta: si pesca a catena.
- **Prigione**: all'inizio del turno in prigione il giocatore può:
  - `PAY_JAIL_FINE`: cash >= 50; paga M50 (banca/piatto), `JailRelease { method:'fine' }`, `inJail=false`,
    `jailTurns=0`, resta fase `awaiting_roll` (deve ancora tirare). Se cash < 50 → `INSUFFICIENT_FUNDS`.
  - `USE_JAIL_CARD`: se ha una carta (usa `deck` se indicato, altrimenti chance poi community); la carta
    torna in fondo al mazzo; `JailRelease { method:'card' }`, `inJail=false`, `jailTurns=0`, resta `awaiting_roll`.
  - `ROLL_DICE` mentre `inJail`:
    - doppio → `JailRelease { method:'doubles' }`, esce, muove del totale (`reason:'jailRelease'`),
      atterra e finalizza SENZA tiro extra (fase `awaiting_end_turn`);
    - non doppio e `jailTurns < 2` → `jailTurns++`, nessun movimento, fase `awaiting_end_turn`;
    - non doppio e `jailTurns === 2` (terzo tentativo) → deve pagare M50 e muovere del totale:
      se cash >= 50 paga (banca/piatto), `JailRelease { method:'thirdFail' }`, muove e atterra;
      se cash < 50 → `pending_debt` (creditor bank, amount 50, reason `jailFine`, `toPot` secondo opzione)
      con `resume = { type:'jailMove', total }`; dopo `PAY_DEBT` si paga, si rilascia (`thirdFail`), si muove
      del totale e si atterra. In caso di bancarotta il movimento non avviene.
  - I doppi in prigione non danno mai tiro extra.
- **Debiti** (`pending_debt`): si crea quando un pagamento dovuto (affitto, tassa, carta, riparazioni,
  multa) supera il cash. Si emette `DebtStarted`; `debt = { debtorId, creditorId, amount, reason, toPot }`.
  - Durante `pending_debt` il debitore può: `SELL_HOUSE`, `MORTGAGE_PROPERTY` (e `UNMORTGAGE_PROPERTY`/
    `BUILD_HOUSE` sono rifiutati), comandi trade (proposta/risposta/cancellazione), `PAY_DEBT`,
    `DECLARE_BANKRUPTCY`. Gli altri giocatori possono solo rispondere a trade (e cancellare i propri).
  - `PAY_DEBT`: cash >= amount; trasferisce al creditore (player, oppure banca/piatto), emette `MoneyTransferred`
    e `DebtPaid`. Applica `resume` se presente (`jailMove` o `payEach`). Poi, se non ci sono altri debiti in
    coda né stati pendenti, finalize. Se c'è un `debtQueue`, il prossimo debitore diventa `debt` e si emette
    `DebtStarted`; la fase resta `pending_debt`. (Il coda può esistere solo dopo `collectEach`.)
  - `DECLARE_BANKRUPTCY`: azzera il debito (e la coda). Tutte le case/alberghi del debitore vengono venduti
    alla banca a metà prezzo; il ricavato e il cash residuo vanno al creditore se è un giocatore, altrimenti
    alla banca. Se il creditore è un giocatore: tutte le proprietà passano a lui (ipoteche invariate, case 0),
    le carte uscita di prigione passano a lui. Se il creditore è la banca: proprietà tornano libere e non
    ipotecate, case 0; carte uscita di prigione tornano in fondo ai rispettivi mazzi. `bankrupt = true`,
    `cash = 0`, `inJail = false`. Evento `Bankrupt { playerId, creditorId }` (unico evento; lo stato nella
    view mostra già tutto). Se resta un solo giocatore non fallito → `winnerId`, fase `game_over`,
    `GameEnded { winnerId, standings }`. Altrimenti il turno passa al prossimo giocatore non fallito:
    `TurnEnded` + `TurnStarted`, `turnNumber++`, fase `awaiting_roll`.
  - Adattamento digitale: nessun interesse del 10% immediato sulle ipoteche trasferite al creditore.
- **Affitti**:
  - Strada: ipotecata → 0. Con edifici → `rent[houses]` (1..4 case, 5 albergo). Senza edifici →
    `rent[0] * 2` se il proprietario possiede tutte le strade del gruppo (anche se un'altra è ipotecata),
    altrimenti `rent[0]`. `RentCharged { fullGroup }`.
  - Stazione: `rent[numero stazioni possedute dal proprietario - 1]` (conteggia anche le ipotecate).
  - Società: `multipliers[numero società possedute - 1] * totale dadi del tiro corrente` (conteggia anche
    le ipotecate). Con carta `advanceNearest` a società: moltiplicatore della carta e dadi dedicati.
  - L'affitto si riscuote automaticamente all'atterraggio (non si applica la regola fisica del "chiedilo
    prima del prossimo tiro").
- **Costruzione** (`BUILD_HOUSE`, `SELL_HOUSE`, `MORTGAGE_PROPERTY`, `UNMORTGAGE_PROPERTY`):
  consentite solo al proprietario, non fallito, nelle fasi `awaiting_roll`, `awaiting_end_turn`,
  `pending_purchase` (solo se è il giocatore attivo) e `pending_debt` (solo se è il debitore).
  - `BUILD_HOUSE { spaceIndex }`: strada in gruppo completo del giocatore, nessuna ipoteca nel gruppo,
    livello attuale <= minimo livello degli altri membri del gruppo (edificazione uniforme), livello < 5.
    Da 4 a 5 serve un albergo in banca (se `!unlimitedBuildings`) e 4 case tornano in banca; da 0 a 4 serve
    una casa in banca. Costo = `deed.houseCost`; cash >= costo. Eventi: `MoneyTransferred` (build) +
    `BuildingBuilt { level }`.
  - `SELL_HOUSE { spaceIndex }`: strada, livello > 0, livello >= massimo livello degli altri membri del gruppo
    (vendita uniforme). Rimborso = `floor(houseCost / 2)`. 5→4: +1 albergo in banca, -4 case in banca
    (se la banca ha meno di 4 case, `houses = max(0, houses - 4)`); 4..1: +1 casa in banca, livello -1.
    Eventi: `MoneyTransferred` (sellBuilding) + `BuildingSold { level, refund }`.
  - `MORTGAGE_PROPERTY { spaceIndex }`: proprietà del giocatore non ipotecata; se strada, nessuna casa in
    tutto il gruppo. Accredita `deed.mortgage`, imposta `mortgaged = true`. Eventi: `MoneyTransferred` +
    `PropertyMortgaged`.
  - `UNMORTGAGE_PROPERTY { spaceIndex }`: proprietà ipotecata del giocatore; costo =
    `Math.round(deed.mortgage * 1.1)`, cash >= costo. Eventi: `MoneyTransferred` (unmortgage) +
    `PropertyUnmortgaged`.
- **Scambi** (`TradeOffer`, bundle `{ cash, propertyIds, jailCards }`):
  - `PROPOSE_TRADE { toPlayerId, give, receive }`: consentito in `awaiting_roll`, `awaiting_end_turn`,
    `pending_purchase`, `pending_debt` (non in `pending_card`, `auction`, `game_over`). `give` è ciò che
    l'attore dà, `receive` ciò che riceve. Validazione: destinatario diverso, esistente, non fallito;
    importi interi >= 0; proprietà uniche e possedute da chi le dà; nessuna proprietà coinvolta (in give o
    receive) può appartenere a un gruppo con edifici (case>0) in quel momento; carte uscita di prigione
    disponibili; bundle non entrambi vuoti. Crea l'offerta con id `t{nextTradeSeq++}`, la aggiunge a
    `trades`, emette `TradeProposed`.
  - `RESPOND_TRADE { tradeId, accept }`: solo il destinatario, stesse fasi della proposta. Rivalida tutto
    al momento della risposta. Se accetta: trasferisce cash (eventi `MoneyTransferred` per i versi > 0),
    proprietà (case restano 0, ipoteca invariata) e carte (sceglie chance poi community), rimuove l'offerta,
    emette `TradeAccepted`; la fase non cambia. Se rifiuta: rimuove l'offerta, emette `TradeDeclined`.
  - `CANCEL_TRADE { tradeId }`: solo il proponente, in qualsiasi fase tranne `game_over`; rimuove, emette
    `TradeCancelled`.
- **Free Parking jackpot** (`options.freeParkingJackpot`): le somme pagate alla banca per `tax`,
  `jailFine`, `card`, `repairs` vanno a `pot` invece che alla banca; atterrando su `free` il giocatore
  incassa il piatto. Non vanno al piatto: acquisti, aste, affitti, costruzioni, ipoteche, interessi,
  scambi, `payEach` (che va ai giocatori), bancarotta.
- **Fallimento e fine partita**: coperchiato sopra; `netWorth` = cash + somma `deed.price` delle proprietà
  possedute (meno `deed.mortgage` se ipotecate) + somma `livello * houseCost` delle strade (livello 5 = 5 × houseCost). `standings` in
  `GameEnded` ordinate per netWorth decrescente (vincitore primo, falliti in fondo).
- **Durata**: con `options.turnLimit` la partita finisce alla chiusura del turno `turnLimit × giocatori iniziali`;
  con `startFinalTurn(state)` (chiamata dal server a tempo scaduto, evento `TimeExpired`) finisce alla chiusura
  del turno in corso. Vince il primo di `computeStandings`; `GameEnded` porta `byLimit: true`.
- **Statistiche**: `GameState.stats` (patrimoni per turno, al massimo 200 campioni; affitti per casella; affitto più
  caro) compare nella vista solo a partita finita.
- **Bot**: `chooseBotCommand(state, playerId, theme, { canPropose })` è pura, usa solo informazioni pubbliche e
  restituisce un comando già verificato, oppure `null` se non tocca a quel giocatore.
- `turnTimerSeconds` NON è gestito dal motore: è il server a inviare comandi automatici.

### 2.2 Note per la regia (A8) sugli eventi

- `Jailed` (tutti i motivi): il token va teletrasportato in prigione (`teleportToken(playerId, 10)`) e
  mostrato dentro la cella. Non esiste `TokenMoved` per "vai in prigione".
- `DiceRolled` con `inJail:true`: dado mostrato in modalità prigione; poi può seguire `JailRelease` +
  `TokenMoved { reason:'jailRelease' }` oppure `JailRelease { method:'thirdFail' }` + `TokenMoved` o solo
  `TurnEnded` (tentativo fallito).
- `CardDrawn`: per tutti è seguito (nello stesso batch) da `CardRevealed`.
  Mostrare carta scoperta solo se `CardRevealed` è presente; altrimenti dorso. Al `CardResolved` chiudere
  la carta (`dismissCard`) e poi animare gli eventi successivi.
- `PropertyBought`: animazione contratto; `BuildingBuilt` fa cadere casa/albergo; `BuildingSold` toglie.
- `MoneyTransferred`: `from`/`to` possono essere playerId, `'bank'`, `'pot'`; gli stipendi NON generano
  `MoneyTransferred` (sono in `TokenMoved.salary`).
- `Bankrupt`: il token scompare (`vanishToken`); la view aggiorna automaticamente i proprietari.

## 3. Server (`apps/server`)

### 3.1 Avvio e configurazione

Variabili d'ambiente (con default per sviluppo):

- `PORT` (default 3000), `HOST` (default `0.0.0.0`), `NODE_ENV`.
- `DATA_DIR` (default `apps/server/data`), `DATABASE_URL` (opzionale; se assente, account/storico disabilitati
  ma magic link in modalità dev può restituire il link).
- `SESSION_SECRET` (default di sviluppo), `PUBLIC_URL` (default `http://localhost:5173` in dev,
  `https://game.example.com` in prod), `WEB_DIST` (default `apps/web/dist`).
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` (per magic link; se assenti e
  `AUTH_DEV_MODE=true`, l'endpoint magic-link restituisce `devLink` nella risposta).
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (se assenti, `/api/auth/google` risponde 503 `google_not_configured`).
- `AUTH_DEV_MODE` (`true` in sviluppo), `TRUST_PROXY` (`true` in produzione dietro NPM).

L'app Fastify serve:
- file statici di `WEB_DIST` (se esiste) con fallback SPA su `/r/*` e altre route non-API;
- `/api/*` HTTP;
- Socket.IO sullo stesso server HTTP, path `/socket.io` (CORS same-origin; in dev il proxy Vite inoltra).

`GET /api/health` → `{ ok:true, name:'monopoly-3d', version, time, rooms: n }`.
`GET /api/me` → `SessionInfo` (crea/legge cookie di sessione ospite firmato `mono_sid`).
`PATCH /api/me { name }` → aggiorna il nome della sessione (2..20 caratteri, sanitizzato).
`session:updateName` socket fa la stessa cosa.

### 3.2 Sessioni e stanze

- Sessione ospite: cookie firmato HttpOnly/SameSite=Lax/Secure in produzione, contiene `{ uid, name }`.
  `uid` è stabile (`crypto.randomUUID()`); `playerId` = `uid`. Nome default "Giocatore XXXX".
- Stanze in memoria + persistenza immediata su SQLite (`node:sqlite`, file `DATA_DIR/rooms.sqlite`):
  tabella `rooms(code TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL)`. Al riavvio
  ricaricare le stanze; riconnessioni e partite in corso devono sopravvivere al restart. Pulizia:
  lobby vuote da 30 min, stanze finite/inattive da 7 giorni.
- `RoomState` pubblica + `GameState` completo lato server. La vista inviata a ogni socket è filtrata con
  `viewFor(state, playerId)` e `filterEventsForViewer(events, playerId)`.
- Codici stanza: 6 caratteri dall'alfabeto `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, univoci.
- Socket.IO: all'handshake risolvere la sessione dal cookie. Ogni socket entra in una sola stanza.
  - `room:create`: crea stanza `lobby`, host = chiamante, applica `settings` validati (maxPlayers 2..8,
    startingCash 500..5000 multiplo di 50, timer 0/15/30/60/120, `auctionStartBid>=1`,
    `auctionMinIncrement>=1`, `themeId` valido), token scelto o primo libero. Ack `{ok:true,data:{code}}`.
  - `room:join`: lobby → aggiunge se c'è posto e il nome non è già usato (case-insensitive, max 20);
    se il giocatore è già in stanza → riconnessione (aggiorna socket e `connected:true`); partita in corso →
    solo se il giocatore è già nella stanza; stanza finita → solo partecipanti. Stanze piene/lobby in corso
    → errore. Ack con `code`.
  - `room:leave`: in lobby/lobby finita rimuove il giocatore; in partita mantiene il posto (disconnesso).
    Se l'host lascia una lobby, l'host passa al primo giocatore rimasto; se la lobby si svuota, viene chiusa.
  - `room:updateSettings`: solo host in lobby; applica patch validata; broadcast.
  - `room:chooseToken`: solo in lobby, token fra i 8 e non usato da altri.
  - `room:setReady`: aggiorna ready (solo lobby).
  - `game:withdraw { playerId }`: con il proprio id è un ritiro; con l'id di un altro è riservato all'host e
    vale solo se quel giocatore è offline da almeno `OFFLINE_REMOVE_MS` (60 s). Ammesso in ogni fase e in
    pausa. I beni tornano alla banca; un debito aperto verso un giocatore viene prima saldato per quanto
    possibile. Emette `Bankrupt` con `withdrawn: true`; il posto in stanza resta.
  - `room:addBot`: host in lobby, se c'è posto. I bot (`isBot`) sono sempre pronti, mai host, e non contano come
    persone: senza persone connesse la partita si congela, una lobby di soli bot si chiude.
  - `room:setAutopilot { playerId }`: host in partita, su un giocatore offline; un bot gioca al suo posto finché
    non rientra. Le mosse dei bot partono dopo un'attesa stimata dagli ultimi eventi (`botDelayFor`).
  - `room:react { kind, targetId? }`: in partita o a partita finita; inoltrata a tutti come `room:reaction`, non
    salvata, al massimo una ogni `REACTION_COOLDOWN_MS` per giocatore. `bump` richiede un altro giocatore.
  - Partite a tempo (`timeLimitMinutes`): l'orologio è del server, scorre solo con partita attiva e almeno una
    persona connessa, sopravvive al riavvio; `RoomState.clock` espone il tempo rimasto.
  - `room:kickPlayer`: host in lobby; rimuove il giocatore (non host) e notifica con `room:kicked`.
  - `room:startGame`: host in lobby con 2..maxPlayers giocatori; assegna token mancanti, crea partita con
    `createGame` (seed `crypto.randomUUID()`), status `playing`, fase iniziale. Invia a tutti
    `game:update { game: view filtrata, events: filtrati, reset: true }` e `room:update`.
  - `game:command`: valida input, chiama `applyCommand`; se errore risponde `{ok:false, code, message}`;
    se ok salva, e per ogni giocatore connesso invia `game:update { game: view filtrata, events: filtrati,
    reset:false }`; ack `{ok:true}`. Se lo stato diventa `game_over`: status `finished`, evento
    `game:update` con gli ultimi eventi (incluso `GameEnded`), salvataggio risultato per account (A10).
    In pausa (`paused:true`): solo `room:pause {paused:false}` dell'host è accettato; gli altri comandi
    rispondono `ROOM_PAUSED`.
  - `room:pause`: solo host, solo in partita; broadcast `room:update`.
  - `room:returnToLobby`: chiunque sia nella stanza, solo a partita finita; riporta la stanza in lobby (stessi giocatori
    presenti, ready false tranne i bot, token conservati, `game:null`), broadcast `room:update`.
  - Broadcast dopo ogni modifica: `room:update` con `RoomState` filtrata (game view filtrata).
  - `room:update` va inviato anche a chi si connette/riconnette.
- Riconnessione: su `room:join` di un giocatore già in stanza, invia `room:update` + `game:update` con
  `reset:true` e gli ultimi 25 eventi filtrati (per il registro, non da animare). `connected` aggiornato
  e broadcast; alla disconnessione `connected:false` + broadcast.
- Timer opzionali (`turnTimerSeconds > 0`, solo in partita e non in pausa): il server programma azioni
  automatiche dopo N secondi:
  - `pending_purchase` del giocatore attivo → `DECLINE_PROPERTY` (se non connesso o inattivo);
  - `auction` → per ogni giocatore in `activeBidders` diverso da `highestBidder`, `PASS_BID` automatico
    a scadenza (un solo timer per asta, rinnovato a ogni offerta); se resta solo il miglior offerente
    l'asta si chiude;
  - `pending_card` → `RESOLVE_CARD` automatico del giocatore attivo;
  - nessun timer per debiti e turni di gioco normali.
  Il timer si annulla su pausa, game over o cambio fase. Implementazione semplice (setTimeout con
  riconvalida dello stato) è sufficiente.
- Rate limit: minimo 10 comandi gioco al secondo per socket e 5 creazioni stanza al minuto per IP;
  payload massimo 16 KB.
- Logging: `pino` (logger Fastify) senza segreti; errori con codice.

### 3.3 Account (A10)

- Postgres via `DATABASE_URL`; migrazioni SQL in `apps/server/migrations/`. Se assente, endpoint account
  rispondono 503 `accounts_disabled` ma il gioco ospite funziona.
- Magic link: `POST /api/auth/magic-link { email }` (rate limit 3/15min per IP): genera token monouso
  (hash in DB, scadenza 15 min), invia email con link `${PUBLIC_URL}/api/auth/magic-link/verify?token=...`;
  se `AUTH_DEV_MODE=true` e SMTP assente, risponde `{ ok:true, devLink }`.
  `GET .../verify?token=` consuma il token, crea/trova account, collega la sessione corrente (mantiene
  `uid` e storico ospite), imposta cookie account, redirect a `${PUBLIC_URL}/account?linked=1`.
- Google OAuth: `GET /api/auth/google` → redirect Google (state firmato in cookie); callback scambia code,
  crea/collega account, redirect a `/account?linked=1`. Se non configurato → 503 JSON.
- `POST /api/auth/logout` scollega l'account ma conserva la sessione ospite.
- `GET /api/account/stats` → `AccountStats` con storico partite dell'account (match salvati dal server
  a fine partita; A5 chiama `recordMatch` esportato da A10, se disponibile).
- Cookie: `mono_sid` (sessione/uid) e `mono_account` (sessione account firmata), HttpOnly, SameSite=Lax,
  Secure in produzione. Gli altri giocatori vedono solo `name`, mai l'email.
- UI account: `apps/web/src/features/account/**` esporta componenti per pagina `/account` e piccolo
  box account. Il lead monta le route; A10 fornisce `AccountPage`, `AccountBadge` e `LinkAccountPanel`.

## 4. Web (`apps/web`)

### 4.1 Struttura

- `src/main.tsx` (lead): monta `<App/>`, importa CSS globali (`styles/global.css` di A9 e `ui/ui.css`).
- `src/app/**` (lead): router (`react-router-dom`), rotte `/` (home/lobby), `/r/:code` (stanza),
  `/account` (account), `App.tsx`; monta HUD, Stage e collega director.
- `src/store/**` (lead): Zustand store.
- `src/socket/**` (lead): wrapper Socket.IO tipizzato.
- `src/stageBridge.ts` (lead): `setStage(api: StageApi | null)`, `getStage(): StageApi | null`.
- `src/theme-art/**` (A6): generazione texture 2D.
- `src/three/**` (A7): scena 3D e implementazione `StageApi`.
- `src/director/**`, `src/audio/**` (A8): regia animazioni.
- `src/ui/**`, `src/styles/**` (A9): componenti HUD/lobby/modali + CSS.
- `src/features/account/**` (A10): componenti account.
- `src/theme-art/index.ts` (A6) deve esportare:
  ```ts
  export interface ThemeArtBundle {
    themeId: ThemeId;
    boardTexture: HTMLCanvasElement;      // 4096x4096 (o 2048 mobile)
    boardTextureMobile: HTMLCanvasElement;
    cardFront(card: GameCard): HTMLCanvasElement;
    cardBack(deck: DeckId): HTMLCanvasElement;
    banknote(denomination: BanknoteDef): HTMLCanvasElement;
    boardTextureDataUrl?: string;
  }
  export function createThemeArt(theme: Theme, opts?: { size?: 2048 | 4096 }): ThemeArtBundle;
  export function getCachedThemeArt(theme: Theme, size?: 2048 | 4096): ThemeArtBundle;
  ```
  Deve funzionare sia in browser (canvas DOM) sia in vitest/node? In node non c'è canvas: usare
  `document.createElement('canvas')` solo quando disponibile; in tre usare `getCachedThemeArt(theme)`.
  A6 può aggiungere test con `// @vitest-environment jsdom` solo se jsdom è disponibile (non installato):
  meglio test puri sulle funzioni di layout/dati esportate.
- `src/three/index.tsx` (A7) esporta `<Stage theme={theme} game={gameView|null} myId={myId} quality=... cameraMode=... />`:
  monta `<Canvas>` e registra l'implementazione di `StageApi` con `setStage(api)`; la scena riceve
  `game` solo per dati passivi (proprietari, ipoteche, mazzi); token/case/dadi/carte/money sono pilotati
  da `StageApi`. In assenza di partita mostra il tavolo in modalità lobby (camera ampia, board col tema).
- `src/director/index.ts` (A8) esporta `createDirector(options): AnimationDirector` e la funzione
  `humanizeEvent(event, theme, view): string` (testo italiano per il registro).

### 4.2 Store (lead, API stabile per A9)

`apps/web/src/store/gameStore.ts` esporta `useGameStore`. Stato:

```ts
interface GameStoreState {
  connection: 'connecting' | 'connected' | 'reconnecting' | 'offline';
  session: SessionInfo | null;
  room: RoomState | null;
  game: GameView | null;
  myId: string;
  error: { code: string; message: string } | null;
  log: { id: string; seq: number; text: string; ts: number; kind: string }[];
  animSpeed: AnimationSpeed; // default 1
  quality: 'auto' | QualityLevel; // default 'auto'
  cameraMode: CameraMode; // default 'director'
  muted: boolean;
  reducedMotion: boolean; // default da prefers-reduced-motion
  paused: boolean;
}
```

Azioni: `connect()`, `createRoom(name, tokenId, settings?)`, `joinRoom(code, name?, tokenId?)`,
`leaveRoom()`, `updateSettings(patch)`, `chooseToken(tokenId)`, `setReady(ready)`, `kickPlayer(id)`,
`startGame()`, `returnToLobby()`, `setPaused(paused)`, `sendCommand(command)` (Promise<Ack>),
`setAnimSpeed`, `setQuality`, `setCameraMode`, `setMuted`, `setReducedMotion`, `clearError`,
`dismissLog?`. Le azioni chiamano `getSocket()`. Il store aggiorna `room`/`game` su `room:update` e
`game:update` (quest'ultimo notificherà il director tramite callback registrata dal lead; A8 non deve
importare lo store). Per A9: usare solo selettori e azioni sopra; non modificare lo store.
`session` viene caricata da `GET /api/me` in `connect()`.

### 4.3 Director e StageApi

- `StageApi` e `AnimationDirector` sono in `@monopoly/protocol`.
- A7 registra `setStage(api)` quando la scena è pronta e `setStage(null)` allo smontaggio.
- L'App (lead) crea il director con `createDirector({ speed, reducedMotion, muted, cameraMode })` e lo
  aggiorna quando cambiano le opzioni; su `game:update` chiama `director.handleUpdate(payload)`; quando
  parte una nuova scena/partita chiama `director.clear()` e lascia che sia `reset:true` a sincronizzare.
- Il director deve funzionare anche se `getStage()` è `null` (es. test): in tal caso risolve subito.
- `AnimationSpeed`: 0 = istantaneo (nessuna attesa; chiama comunque i metodi `stage.*`? per speed 0 il
  director può chiamare solo `stage.sync(game)` a fine batch e saltare le animazioni; scelta di A8).
  Speed 2 = animazioni a metà durata; speed 1 = normali. `reducedMotion` = come speed 0.
- Il director mostra la faccia della carta quando riceve `CardRevealed`. Per chi non ha pescato la carta resta
  scoperta almeno 4 secondi, anche se la conferma arriva subito (non in modalità istantanea).
- `humanizeEvent` deve produrre testi italiani leggibili per ogni tipo di evento.

### 4.4 HUD/UI (A9)

- Tutto in italiano. Deve essere utilizzabile con mouse, touch e tastiera; ARIA label sui bottoni chiave;
  focus visibile; contrasto AA. Font locali (nessuna CDN): usare `@fontsource/cormorant-garamond` e
  `@fontsource/inter` (già installati) importandoli in `src/ui/ui.css` o `src/styles/global.css`.
- Layout partita: `Stage` a tutto schermo dietro; HUD a overlay:
  - barra superiore: codice stanza, giocatori con saldo/token/stato turno, pausa/aiuto;
  - pannello giocatore attivo e azioni contestuali in basso:
    - `awaiting_roll`: pulsante "Lancia i dadi" (o in prigione: "Paga M50", "Usa carta", "Tira per il doppio");
    - `awaiting_end_turn`: "Fine turno" + gestione proprietà;
    - `pending_purchase`: modale "Compra [nome] a M..." / "Rinuncia" (disabilitato se cash < prezzo);
    - `auction`: modale asta con offerta minima, +10/+50/+100, offerta libera, "Passa", miglior offerente;
    - `pending_card`: per chi pesca modale con testo carta e "Continua" (invia RESOLVE_CARD); per gli
      altri banner "X ha pescato {mazzo} e sta leggendo…";
    - `pending_debt`: pannello "Raccolta fondi: devi M... a ..." con vendi/ipoteca/scambia/paga/fallisci;
    - `game_over`: classifica, "Torna alla lobby" per l'host.
  - pulsanti "Proprietà" (pannello con contratti, case, ipoteche, costruisci/vendi), "Scambia" (builder
    offerta + lista offerte in arrivo/in uscita), "Registro" (log), impostazioni (velocità animazioni,
    qualità, camera, audio, riduci movimento), "Esci".
  - Lobby: creazione stanza (nome, pedina, tema, regole, max giocatori), ingresso con codice, lista
    giocatori con host/ready/token, impostazioni host, avvia partita. Home: titolo, descrizione,
    disclaimer, bottoni Crea/Entra, link account. Pagina `/r/:code` gestisce ingresso diretto.
  - Componenti principali esportati da `src/ui/index.ts` (nomi indicativi, il lead li monta):
    `HomeScreen`, `LobbyScreen`, `GameHud`, `AccountMenuSlot` (per A10), `UiOverlays`.
    Il lead nell'App passerà solo `theme` via store/hook; i componenti leggono lo store.
- A9 non importa nulla da `three/` né da `director/`. Per la UI 3D non serve: la scena è dietro.

## 5. Infra (A11)

- `Dockerfile` multi-stage: build web (`npm run build`) + immagine Node 22 che esegue `npm start`
  (`tsx apps/server/src/index.ts`) con `WEB_DIST=/app/apps/web/dist`, `DATA_DIR=/data`, utente non root,
  healthcheck su `/api/health`. `docker-compose.yml` con volume `monopoly-data:/data`, env file `.env`,
  porta `3000:3000`, `restart: unless-stopped`.
- `.env.example` con tutte le variabili.

## 6. Criteri di accettazione globali

- `npm run typecheck`, `npm test`, `npm run build` verdi.
- Partita completa online con due browser: creazione stanza, ingresso con codice, partita, ricarica e
  ripresa, fine partita, nuova partita.
- Nessun contenuto di carta pescata finisce nei payload pubblici o nei log di chi non pesca.
- Tutte le regole e opzioni della sezione 2 sono coperte dai test di accettazione A4.
- Scena 3D godibile su desktop e mobile (qualità automatica), animazioni richieste presenti e
  disattivabili con "riduci animazioni"/velocità istantanea.
