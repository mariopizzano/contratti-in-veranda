# Fase 2 — Contratti per il blocco migliorie (congelati dal lead)

Questo documento integra `docs/contracts/architecture.md`. Valgono le stesse regole: ogni agente
scrive solo nelle proprie cartelle, non modifica `package.json`/lockfile/config, non fa git commit.
Le interfacce eseguibili sono in `packages/protocol/src/index.ts` e `apps/web/src/store/gameStore.ts`
(già aggiornati dal lead). In caso di dubbio vale il tipo TypeScript.

## 0. Riepilogo modifiche già fatte dal lead

- `packages/protocol/src/index.ts`:
  - `RoomOptions.buildWithoutMonopoly: boolean` (default `false` in `DEFAULT_ROOM_OPTIONS`).
  - `CameraMode = 'overview' | 'dynamic' | 'free'` (sostituisce `'director' | 'free'`).
  - `CameraPreset = 'overview' | 'myToken'`.
  - `PresentationModal = 'purchase' | 'auction' | 'card' | 'debt' | 'gameover'`.
  - `TradeDraftView`, `TradeClickAction`, `PresentationCallbacks`.
  - `StageApi`, dadi e zoom: `shakeDice(on)`, `setDiceSoundHandler(handler)`, `zoomCamera(factor)`.
  - `StageApi` ha in più: `openDeed(spaceIndex)`, `closeDeed()`, `userCameraPreset(preset)`,
    `setSelectedTrade(id|null)`, `setTradeDraft(draft|null)`, `setTradeClickHandler(handler|null)`.
  - `DirectorOptions.callbacks?: PresentationCallbacks` (`onBusy`, `onEventPresented`, `onRollSettled`,
    `onModalReady`, `onIdle`).
- `apps/web/src/store/gameStore.ts`: riscritto dal lead. Punti chiave per UI/3D/regia:
  - `presentation: { busy: boolean; readyModal: PresentationModal | null }`;
  - `presentedRoll: DiceRoll | null` (aggiornato solo da `presentationRoll`, quando il dado 3D si ferma);
  - `log` e `liveAnnouncement` vengono aggiornati solo dai callback della regia (non più all'arrivo del
    `game:update`); sul `reset` lo store ricostruisce il registro dagli eventi ricevuti;
  - `sendCommand` rifiuta con `{ok:false, code:'ANIMATING'}` se `presentation.busy`;
  - `cameraMode` default `'overview'` persistito in `localStorage` (`mono_settings_v2`);
  - `activeView: 'game' | 'properties' | 'menu' | 'trade'` per le schermate piene locali;
  - `tradeDraft`, `selectedTradeId` + azioni: `startTradeDraft(targetId)`, `cancelTradeDraft()`,
    `toggleTradeProperty(side, spaceIndex)`, `setTradeCash(side, amount)`, `setTradeJailCards(side, value)`,
    `handleTradeAction(action)`, `sendTradeDraft()`, `selectTrade(id|null)`, `respondTrade(id, accept)`,
    `cancelTrade(id)`;
  - callback per la regia: `presentationBusy()`, `presentationEvent(event)`, `presentationRoll(event)`,
    `presentationModal(modal, seq)`, `presentationIdle(seq)`;
  - helper esportati: `modalForPhase(game)`, `buildLogEntries`, `sortedTrades(trades, myId)`,
    `getRememberedRoom()`, `currentThemeId(state)`.
- `apps/web/src/app/App.tsx` verrà aggiornato dal lead per collegare i callback della regia allo store;
  **gli agenti non devono modificare `App.tsx`, `main.tsx`, `store/**`, `socket/**`, `stageBridge.ts`**.

## 1. E1 — Valuta € + opzione buildWithoutMonopoly + validazione server

File di proprietà: `packages/themes/**`, `packages/game-engine/**`, `apps/server/src/validation.ts`,
`apps/server/tests/validation.test.ts`, `tests/acceptance/**` (solo fixture/test che citano valuta o
`RoomOptions`), `docs/rules/**`.

1. **Valuta €**
   - `packages/themes/src/classic.ts` e `cc.ts`: `labels.currency = '€'`; riscrivere TUTTI gli importi nei
     testi delle carte da `M200`/`M 200` a `€ 200` (stesso formato `€ 50`, `€ 1.500`), senza cambiare
     numeri/effetti. Aggiornare intestazioni/commenti utili.
   - `packages/game-engine/src/theme.ts`: `validateTheme` deve pretendere `labels.currency === '€'`
     (errore chiaro se diverso). Il disclaimer classico resta invariato.
   - Fixture e test: `packages/game-engine/tests/fixture.ts`, `tests/acceptance/fixture-theme.ts`,
     `packages/game-engine/tests/setup.test.ts` (test valuta errata usa `'$'`), `tests/acceptance/14-theme-validation.test.ts`
     (attende `'€'`). I testi descrittivi dei test possono restare, ma le fixture devono compilare.
2. **buildWithoutMonopoly** in `RoomOptions` (nuovo campo boolean, default `false`):
   - **Motore** (`packages/game-engine/src/engine.ts` e `create.ts`):
     - default/back-compat: `options.buildWithoutMonopoly ?? false` (stanze vecchie senza campo = false).
     - `handleBuildHouse`: con opzione off comportamento attuale identico. Con opzione on:
       - si può costruire su una strada posseduta anche se non si possiede tutto il gruppo;
       - il sottoinsieme di riferimento è `ownedGroup = groupSpaces.filter(owner === playerId)`;
       - non si costruisce se una strada di `ownedGroup` è ipotecata (inclusa la target);
       - edificazione uniforme tra `ownedGroup`: `level <= min(levels of other ownedGroup streets)` (se non
         ci sono altre strade possedute nel gruppo, il minimo non vincola);
       - hotel (4→5), scorte banca, costo, `unlimitedBuildings`, eventi e fasi invariati.
     - `handleSellHouse`: con opzione on l'uniformità di vendita è tra `ownedGroup`
       (`level >= max(levels of other ownedGroup streets)`); con off invariato.
     - `handleMortgage`: con opzione on, prima di ipotecare una strada devono essere senza edifici tutte le
       strade del gruppo possedute dal giocatore (non quelle di altri); con off invariato.
     - `handleTrade` (controllo edifici nel gruppo) resta invariato in entrambi i casi.
     - `getGroup...`/helper esistenti: adattare senza rompere i test.
   - **Server** (`apps/server/src/validation.ts`): schema impostazioni stanza: `buildWithoutMonopoly`
     booleano opzionale con default `false`; `mergeRoomSettings` lo include; stanze/partite persistite
     senza il campo vengono normalizzate a `false` alla lettura (in `validation.ts`/merge; non toccare
     `rooms.ts`/`sockets.ts`, sono di E2) e `RoomSettings` completo lo contiene sempre.
   - **Test**: aggiungere test motore per opzione off/on (costruzione senza gruppo, uniformità tra
     possedute, hotel su strada singola, ipoteca, vendita, scambio invariato, default/legacy false);
     aggiornare fixture RoomOptions esistenti. Test acceptance nuovi in `tests/acceptance/` o dentro
     `packages/game-engine/tests/`.
   - `tests/acceptance/helpers.ts` e fixture: aggiungere `buildWithoutMonopoly:false` di default dove
     costruiscono `RoomOptions`/`RoomSettings`.
3. Eseguire `npm test` (o almeno `npx vitest run packages/game-engine tests/acceptance apps/server/tests/validation.test.ts`)
   e `npx tsc --noEmit -p packages/themes/tsconfig.json` + engine + server. Riferire esito.

## 2. E2 — Server: politiche di disconnessione

File di proprietà: `apps/server/src/rooms.ts`, `timers.ts`, `sockets.ts`, `app.ts` (solo se necessario),
`apps/server/tests/**` (escluso `validation.test.ts`), senza creare/modificare auth/db.

Obiettivi (testabili con scheduler manuale già esistente):
1. **Timer sospesi per giocatore attivo offline**: i timer di decisione (`pending_purchase`, `pending_card`)
   e il timer dell'asta non devono scattare se il giocatore richiesto è disconnesso. In particolare:
   - `pending_purchase`/`pending_card` dell'attivo: se l'attivo è disconnesso, il timer automatico è
     sospeso e riparte (da capo) quando si riconnette.
   - `auction`: i timer non devono auto-passare un offerente disconnesso se è l'unico rimasto o il miglior
     offerente.
2. **Asta con offerente offline**: dopo **30 secondi** di disconnessione (configurabile/costante
   `OFFLINE_AUCTION_PASS_MS = 30_000`, clock/scheduler iniettabili per i test), un offerente offline che
   NON sia l'attuale `highestBidder` viene automaticamente passato (`PASS_BID`). Se è il
   `highestBidder`, l'asta attende il rientro. Se l'offerta viene rilanciata, i timer degli offline
   vengono ripensati. Alla riconnessione l'offerente già passato non rientra nell'asta.
3. **Tutti offline = stanza congelata**: se nessun giocatore della stanza è connesso, nessun timer
   automatico scatta; alla prima riconnessione i timer necessari vengono ripianificati. Vale anche per
   timer già programmati.
4. **Host delegato**: in partita, se l'host si disconnette, `hostId` passa temporaneamente al primo
   giocatore connesso (in ordine di posto) e questi può usare `room:pause`/`room:returnToLobby`; quando
   l'host originale si riconnette, `hostId` torna a lui. In lobby il comportamento di uscita/kick resta
   quello attuale. Broadcast `room:update` a ogni cambio.
5. **Mai auto-trade / auto-bancarotta**: non aggiungere azioni automatiche su `trades`, `pending_debt`,
   `DECLARE_BANKRUPTCY`. I debiti restano in attesa del giocatore.
6. **Scambi pendenti**: restano nello stato (già così); nessuna scadenza automatica.
7. **Riconnessione**: resta `reset:true` con snapshot e ultimi 25 eventi; `connected` aggiornato e
   broadcast. Verificare che i timer sospesi/ripianificati siano coerenti dopo restart (persistenza).
8. **Test**: aggiornare/aggiungere test in `apps/server/tests/rooms.test.ts`, `sockets.test.ts`,
   `restart.test.ts` (o nuovi file) con `ManualScheduler`: attivo offline sospende/riprende; asta con
   offerente offline non-highest passato dopo 30s; highest offline attende; tutti offline nessun timer;
   host delegato e restituito; nessun auto-trade/bancarotta. Aggiornare `fakeEngine`/helper se il nuovo
   `RoomOptions` richiede il campo (arriva da E1; usare `?? false` dove serve).
   Eseguire `npx vitest run apps/server` e `npx tsc --noEmit -p apps/server/tsconfig.json`.
   Non modificare `validation.ts` né i test di validazione (E1).

## 3. A6 — Theme art: carte evento leggibili in 3D

File di proprietà: `apps/web/src/theme-art/**`.
- Le carte evento (Probabilità/Imprevisti) devono essere nitide quando mostrate grandi in 3D:
  - `renderEventCard(theme, card)` / `cardFront(card)` per le carte evento devono produrre una texture ad
    alta risoluzione (es. 1024×1536 o 1200×1800, proporzione 2:3) con testo grande, centrato e leggibile
    anche per i testi più lunghi (fino a ~154 caratteri) in entrambi i temi. I contratti (`deedCard`)
    restano 600×900 (o migliori se vuoi). I dorso restano 600×900.
  - Adattare `drawEventCard` a lavorare in unità 600×900 scalate sul canvas ad alta risoluzione (ctx.scale)
    oppure coordinate relative; aumentare il corpo del testo e lo spazio utile, evitando testo tagliato o
    troppo piccolo. Niente `shadowBlur` pesanti.
  - La valuta arriva da `theme.labels.currency` (`€`): verificare che i formati diventino `€ 200`,
    `€ 1.500` (eventuali helper `formatMoney` in `theme-art/layout.ts` possono restare `€ 1.500`).
  - Aggiornare `layout.test.ts` e altri test in `theme-art/**` per valuta `€` e per le nuove dimensioni.
- Verifica: `npx tsc --noEmit -p apps/web/tsconfig.json` (possono esserci errori transitori di altri
  agenti in file non tuoi: riportali ma concentrati sui tuoi), test `theme-art`.

## 4. A8 — Regia: presentazione, risultato dadi, camera, deed, scambio

File di proprietà: `apps/web/src/director/**`. (`audio/**` resta com'è salvo adattamenti minimi.)
- `createDirector(options)` accetta `DirectorOptions` con `callbacks` opzionali e `cameraMode`
  (`overview|dynamic|free`, default `overview`). Deve funzionare con `stage === null` (test).
- **Callback** (vedi `PresentationCallbacks` in protocol):
  - `handleUpdate(payload)` non-reset: chiama `callbacks.onBusy?.()` all'inizio.
  - Per ogni evento, DOPO che la sua animazione è completata, chiama `callbacks.onEventPresented?.(event)`.
    Per `CardDrawn` con `CardRevealed` consumato, chiama `onEventPresented` per entrambi (prima drawn, poi
    revealed). `CardRevealed` da solo idem.
  - `DiceRolled` / `CardDiceRolled`: dopo che `stage.rollDice(...)` è risolto (dadi fermi) chiama
    `callbacks.onRollSettled?.(event)` PRIMA di proseguire con il movimento/eventi successivi.
  - Apertura prompt di fase (dopo le animazioni che li precedono):
    - `PropertyOffered`: `stage.focusSpace` (no-op in overview) + pausa breve, poi `stage.openDeed(spaceIndex)`;
      quando risolto `callbacks.onModalReady?.('purchase', event.seq)`. Segnare deed aperto.
    - `AuctionStarted`: come sopra con `openDeed(spaceIndex)` → `onModalReady?.('auction', seq)`.
    - `CardDrawn`(+`CardRevealed`): `focusDeck` + `presentCard(deck, faceUp, cardId|null)`; quando risolto
      `onModalReady?.('card', maxSeq)`.
    - `PropertyBought`: chiudi il deed (`stage.closeDeed()`) prima/dopo `showDeed`? Usa: `closeDeed()` poi
      `showDeed(spaceIndex, playerId)`.
    - `AuctionEnded`: se nessun vincitore (`winnerId === null`) `closeDeed()`; se c'è vincitore lo chiude
      `PropertyBought` che segue. Traccia `deedOpen` per evitare chiamate inutili.
    - `DebtStarted`: focus/pausa → `onModalReady?.('debt', seq)`.
    - `GameEnded`: setSceneMode('gameover') + celebrate → `onModalReady?.('gameover', seq)`.
  - A coda vuota: `callbacks.onIdle?.(lastSeq)` (lo store mantiene `readyModal` se già impostato).
  - **Modalità istantanea** (`speed 0` o `reducedMotion`) per update non-reset: nessuna attesa; per ogni
    evento chiama in ordine `onEventPresented`, per i dadi `onRollSettled`; alla fine `stage.sync(game)` +
    `setSceneMode`; se la fase corrente è un modale (`game.phase` purchase/auction/card/debt/game_over)
    chiama `onModalReady(modal, game.seq)` altrimenti `onIdle(game.seq)`.
  - **Reset** (`payload.reset`): nessun callback (lo store lo gestisce già); svuota coda, `dismissCard`,
    `closeDeed`, `sync(game)`, `setSceneMode` in base a fase; nessuna animazione.
- **Camera**:
  - Nuovo default `overview`: il director continua a chiamare i metodi focus/reset dello Stage (che in
    overview/dynamic/free decidono se muovere), ma non deve farezooms propri. `createDirector` passa
    `stage.setCameraMode(cameraMode)` su ogni update e in `setCameraMode`.
  - In `dynamic` a fine batch senza modale, dopo `onIdle`, chiama `stage.resetCamera(1200)` (fire-and-forget)
    per tornare alla panoramica; in `overview`/`free` no.
  - Le chiamate camera esistenti (focusDice, focusSpace, focusPlayer, focusDeck, resetCamera) restano:
    in overview Stage le ignora; in dynamic Stage dà enfasi; in free Stage le ignora.
  - `TokenMoved` da dado: nessun focus aggiuntivo obbligatorio (in overview il tabellone è già tutto
    visibile; in dynamic Stage gestisce l'enfasi). Per carte/`goBack`: `focusSpace(to)` come ora.
  - `CardResolved`: `dismissCard()`, `focusPlayer`, pausa.
  - `GameStarted` non-reset: setSceneMode('playing') + sync + resetCamera.
- **humanize.ts**: fallback valuta `'€'`; assicurati che formatMoney usi `theme.labels.currency || '€'`.
- **Test** (`director.test.ts`): aggiornare fake Stage con i nuovi metodi; test callback: ordine
  `onBusy → onEventPresented(DiceRolled) → onRollSettled → onEventPresented(TokenMoved) → onModalReady? → onIdle`;
  `presentCard` prima di `onModalReady('card')`; `openDeed` prima di `onModalReady('purchase'/'auction')`;
  modalità istantanea; reset senza callback; cameraMode `'overview'` default e `'dynamic'` resetCamera a fine batch.
  Eseguire `npx vitest run apps/web/src/director` e `npx tsc --noEmit -p apps/web/tsconfig.json`.

## 5. A7-core — Three: camera, carte in lettura, dadi, pedine, evidenziazione, StageApi

File di proprietà: `apps/web/src/three/**` TRANNE `apps/web/src/three/desk/**` (di A7d) e la riga di
integrazione di `DeskLayer` in `Scene.tsx` (la aggiunge il lead; tu puoi lasciare `Scene.tsx` senza
DeskLayer). Se ti serve, esponi i dati per il lead.

1. **CameraMode**: `'overview' | 'dynamic' | 'free'`; default `'overview'`.
   - `overview`: `overviewPoseFor(viewport)` (fit HUD-aware già esistente, tabellone intero). `focus*` e
     `resetCamera` NON muovono la camera (no-op risolto). OrbitControls abilitati per il drag: al primo
     drag/pinch il componente chiama `props.onUserCameraControl?.()` (nuova prop opzionale di `Stage`), lo
     store passa a `free` e la camera diventa libera senza salti. Nessun drift automatico.
   - `dynamic`: tutta la board sempre in quadro. `focus*` applicano un'enfasi leggera: variazione di
     azimut (±0.10 rad) / elevazione (±0.03) ricalcolando `overviewPoseFor(viewport, {az, el})` (stesso fit,
     tutti gli angoli dentro l'area sicura), transizione ~600 ms; `resetCamera` torna alla posa standard.
     Nessun primo piano. (Aggiornato: con un bersaglio la camera ora si avvicina al ~70% della distanza
     e si sposta verso l'azione, vedi `dynamicPoseFor`; senza bersaglio resta la panoramica.) `setCameraMode('free')` annulla tween camera in corso.
   - `free`: OrbitControls liberi (con limiti), `focus*`/`resetCamera` no-op. `userCameraPreset('overview')`
     e `userCameraPreset('myToken')` funzionano anche in free (muovono camera/target, restano in free).
   - `Stage` prop `onUserCameraControl?: () => void`; callback su `OrbitControls.onStart` quando la mode
     non è già free (e assicurati che il drag continui).
   - Test geometria/pose per overview/dynamic: proiezione di tutti gli angoli del tabellone dentro l'area
     sicura su 1440×900, 1280×720, 1920×1080, 390×844.
2. **Slot di lettura carte/contratti**: `presentCard(deck, faceUp, cardId)` e `openDeed(spaceIndex)` /
   `closeDeed()` (persistente fino a closeDeed o presentCard):
   - posiziona la carta davanti alla camera, in uno slot calcolato sull'area sicura: su desktop ~65–70%
     dell'altezza viewport; su mobile ~80% della larghezza, centrata sopra la barra comandi (offset verso
     l'alto), mai sotto la barra superiore. Usa la stessa logica per carta evento e contratto.
   - testo leggibile: usa `art.cardFront(card)` (A6 lo rende ad alta risoluzione) / `art.deedCard(space)`;
     materiale luminoso/non riflettente (es. MeshBasicMaterial o Standard con emissive alto), texture
     anisotropa, niente glare; bordo/ombra morbidi.
   - su resize viewport mentre la carta/contratto è aperto, riposiziona/ridimensiona nello slot.
   - `dismissCard`/`closeDeed` riportano la carta al mazzo / nascondono il contratto.
   - In `free` la carta va davanti alla camera corrente (usa la vista attuale).
3. **Dadi smussati** (`Dice.tsx` + `materials.ts`): sostituire `BoxGeometry` con cubo arrotondato
   (`RoundedBoxGeometry` di three/examples o implementazione equivalente) lato 0.72, raggio ~0.10–0.12,
   4–5 segmenti, mantenendo i 6 gruppi/materiali e le facce opposte 1–6; adattare i pip (bordo più interno,
   pip poco più grandi/profondi) e materiale avorio lucido. Stesso risultato e stessa mappatura facce.
4. **Pedine** (`Tokens.tsx`, `materials.ts`, `geometry.ts`): redesign direzione A:
   - gettoni classici in rilievo, leggibili dall'alto: silhouette iconica (cappello, auto, cane, nave,
     stivale, ditale, ferro, carriola) in ottone/oro chiaro **sdraiata in rilievo** sulla base (non più
     estrusione laterale di taglio), volume 3D dove utile; base in peltro scuro/gunmetal; **anello esterno
     del colore del giocatore spesso e saturo** con alone per il turno attivo; scala token +~1.4×
     (aggiorna `TOKEN_BASE_RADIUS`/offset di conseguenza, evitando sovrapposizioni illeggibili).
   - deve essere distinguibile a colpo d'occhio nella vista panoramica 1440×900 e su mobile.
5. **Evidenziazione proprietà del giocatore** (`Board.tsx` + `controller.ts`): `BoardOverlays` riceve
   `myId` (da controller) e per le proprietà il cui owner === myId mostra cornice luminosa nel colore
   giocatore + velo traslucido sulla casella + badge con indice giocatore (numero 1..8) per accessibilità
   daltonici; per gli altri solo cornice sottile; ipotecate attenuate + targhetta IPOTECATA. Pulse leggero
   opzionale; nessuna copertura dei testi. Aggiornamento passivo da `game`/`myId`.
6. **Nuovi metodi StageApi**:
   - `openDeed`, `closeDeed`, `userCameraPreset` come sopra.
   - `setSelectedTrade(id|null)`, `setTradeDraft(draft|null)`, `setTradeClickHandler(fn|null)`: salva i valori
     nel controller ed esponi pubblicamente per il lead/A7d: `getMyId(): string`, `selectedTradeId`,
     `tradeDraft`, `tradeClickHandler`, e chiama `this.emit()` su setSelectedTrade/setTradeDraft così il
     wrapper del lead in `Scene.tsx` si aggiorna.
   - `setCameraMode` accetta i nuovi valori.
7. **Test**: aggiornare `geometry.test.ts` (fit, modalità, slot lettura, nessun primo piano) e
   `npx tsc --noEmit -p apps/web/tsconfig.json` + `npm run build` (possono esserci errori transitori di
   A7d/UI non ancora pronti: riportali).

## 6. A7d — Three: tavolo scambio, carte patrimonio, mazzette 3D

File di proprietà: `apps/web/src/three/desk/**` (nuova cartella). Non toccare file fuori da
`apps/web/src/three/desk/**`. Crea `apps/web/src/three/desk/index.tsx` con:

```ts
export interface DeskLayerProps {
  theme: Theme;
  game: GameView | null;
  myId: string;
  selectedTradeId: string | null;
  tradeDraft: TradeDraftView | null;
  onTradeAction: (action: TradeClickAction) => void;
}
export function DeskLayer(props: DeskLayerProps): JSX.Element | null;
```

Il lead lo monterà dentro `<Scene>` (che è dentro `<Canvas>` R3F, quindi puoi usare JSX three/R3F,
`useThree`, mesh, `useFrame`; puoi importare `theme-art` (`getCachedThemeArt`) e `three`/`@react-three/fiber`).
Deve funzionare anche con `game === null` (null) e con draft/selected null.

1. **Carte patrimonio giocatore + mazzette**:
   - Per ogni giocatore non fallito, una plancia/carta 3D sul bordo del tavolo (fuori dal tabellone, ben
     visibile nella vista panoramica; distribuisci i giocatori attorno al tavolo in slot stabili per seat,
     evitando di coprire board/token). Contenuto: nome, **Liquidità**, **Valore immobili** (somma
     `deed.price` delle proprietà + `houses * houseCost`, hotel = 5×), **Patrimonio totale**; valuta da
     `theme.labels.currency` (`€`), formattazione `€ 1.500`. Usa canvas texture elegante (avorio/oro/verde,
     font serif/sans di sistema) o `theme-art`. Evidenzia la plancia del giocatore locale (`myId`) con bordo
     oro/colore; le altre più compatte ma leggibili; per 8 giocatori resta ordinato.
   - Accanto alla plancia di ogni giocatore, **mazzette di banconote 3D** (colori/tagli da `theme.banknotes`,
     arte da `art.banknote(def)` o texture propria) calcolate con algoritmo greedy sulla liquidità (500,
     100, 50, 20, 10, 5, 1), con limite di banconote visibili e stack proporzionale; si aggiornano quando
     `game.players[].cash` cambia. (Animazioni di volo restano quelle di `controller.flyMoney`.)
   - Tutto passivo da `game`/`myId`; nessun metodo StageApi.
2. **Tavolo scambio 3D**:
   - **Buste delle offerte aperte**: per ogni `game.trades` non selezionata, una busta/carta 3D sul bordo
     del tavolo (o area libera) con badge “in arrivo”/“inviata” (colore del proponente/destinatario).
     Cliccandola → `onTradeAction`? Non c’è azione per selezionare: il lead gestisce la selezione dalla
     barra; rendile comunque cliccabili? `TradeClickAction` non include selectTrade: lascia la selezione
     alla barra. Mostra almeno le buste; se `selectedTradeId` punta a un’offerta, mostra il tavolo esteso.
   - **Offerta selezionata** (`selectedTradeId`): al centro/sopra il tabellone (senza coprire tutto),
     disposizione fisica: lato sinistro = ciò che dà il proponente, lato destro = ciò che dà il destinatario
     (o label chiare “Mario dà” / “Luca dà”); contratti 3D con immagine `deedCard` per le proprietà
     offerte, mazzette/banconote per il cash, piccole carte per le carte uscita di prigione; carta proposta
     al centro con i due lati e i nomi. Testi leggibili (`€`), colori dei giocatori. Nessun pulsante 3D
     necessario: accept/decline/cancel sono nella barra UI.
   - **Bozza in costruzione** (`tradeDraft`): mostra due lati (ciò che do `give` / ciò che chiedo `receive`),
     con TUTTI i contratti selezionabili del giocatore (lato give) e dell’altro (lato receive), disposti in
     due file/ventagli sopra il tabellone o attorno al centro; quelli già inclusi sono evidenziati (bordo
     oro/colore, rialzati), quelli non scambiabili (gruppo con edifici) mostrati spenti con targa
     “EDIFICI”; cliccandoli con R3F `onClick` chiama
     `onTradeAction({type:'toggleProperty', side:'give'|'receive', spaceIndex})`. Mostra anche cash
     selezionato (mazzette) e jail cards. Non serve drag&drop.
   - Performance: riusa texture/materiali/geometrie, niente luci nuove pesanti, nessun asset di rete.
3. Test: almeno test puri per il calcolo delle mazzette (denominazioni greedy) e per il calcolo patrimonio;
   verifica con `npx tsc --noEmit -p apps/web/tsconfig.json` e `npm run build` quando gli altri file sono pronti.
   Il lead farà screenshot reali e integrazione.

## 7. A9a — HUD “Solo carte”: barra comandi, niente overlay, scambio, presentazione

File di proprietà: `apps/web/src/ui/GameHud.tsx`, `ActionDock.tsx`, `GlobalOverlays.tsx`, `Feedback.tsx`,
`DiceFace.tsx`, `Modal.tsx`, `PurchaseModal.tsx`, `AuctionModal.tsx`, `CardModal.tsx`, `DebtPanel.tsx`,
`GameOverModal.tsx`, `PauseOverlay.tsx`, `LogPanel.tsx`, `TradePanel.tsx`, `SettingsPanel.tsx`,
`PropertiesPanel.tsx` (puoi lasciarli compilare o rimuoverli se non più importati), nuovi file sotto
`apps/web/src/ui/` per le barre, `ui/ui.css`, `ui/styles/hud.css`, `ui/styles/panels.css`, `ui/styles/base.css`.
NON modificare `HomeScreen.tsx`, `LobbyScreen.tsx`, `OptionsFields.tsx`, `ui/index.ts`, `ui/styles/home.css`,
`ui/styles/lobby.css` (di A9b) né file fuori da `ui/`. Puoi importare `PropertyCardsGallery` e `MenuScreen`
da `./PropertyCardsGallery` / `./MenuScreen` (li crea A9b con export nominato; firma:
`PropertyCardsGallery({ onClose }: { onClose: () => void })`, `MenuScreen({ onClose }: { onClose: () => void })`).

Requisiti:
1. **Nessun overlay informativo**: non renderizzare più PurchaseModal, AuctionModal, CardModal, DebtPanel,
   GameOverModal, PauseOverlay, né drawer (Proprietà/Scambio/Registro/Impostazioni). Solo:
   - **barra superiore sottile**: codice stanza, giocatori compatti (pallino colore/pedina, nome, saldo
     `€`, badge offline, turno attivo), pulsanti icona: `Le mie proprietà` (apre gallery), `Scambia`
     (apre modalità scambio), `Menu` (apre MenuScreen), camera quick toggle (apre/chiude un mini pannello
     camera? meglio: cicla o apre dentro Menu; nella barra un pulsante `Camera` che apre MenuScreen sezione
     camera, oppure tre pulsanti icona `Panoramica/Dinamica/Mia` accessibili; scegli tu, devono essere
     raggiungibili).
   - **barra comandi inferiore** (`ActionDock` riscritto) con SOLO i comandi contestuali del momento, e
     visibile solo quando `presentation.busy === false`:
     - `awaiting_roll` (mio turno): `Lancia i dadi` (+ in prigione: `Paga € 50`, `Usa carta`, `Tira per il
       doppio`); stato prigione come prima ma in forma compatta.
     - `awaiting_end_turn` (mio turno): `Fine turno`; nota gestione proprietà → apre gallery.
     - `presentation.busy`: mostra solo `Azione in corso…` (nessun totale dadi, nessun comando).
     - `presentation.readyModal === 'purchase'` (fase pending_purchase): per chi decide `Compra € X` /
       `Rifiuta` (o `Rifiuta e metti all'asta`); per gli altri `X sta decidendo su [nome]…`. Il contratto è
       mostrato in 3D dallo Stage (openDeed): nessun testo lungo nel DOM.
     - `readyModal === 'auction'`: barra asta per tutti: miglior offerta/offerente (può essere un testo breve
       in barra), se sei in `activeBidders` e non highest: `Offri € minBid`, pulsanti rapidi
       +incremento/+50/+100 e `Passa`; se highest: “Sei il miglior offerente”; se hai passato: “Hai passato”.
       Input libero accanto se serve. Niente modale.
     - `readyModal === 'card'`: chi pesca vede SOLO `Ho letto, continua` (nessun testo della carta nel DOM
       visibile; il testo va in un `<div className="sr-only" aria-live="polite">`); Invio/Spazio e click
       sulla carta 3D? (il click sulla carta 3D non c’è ancora: implementa Invio/Spazio + pulsante; se
       possibile aggiungi anche un listener canvas? no, resta su pulsante/tastiera). Per gli altri banner
       compatto `X ha pescato {mazzo} e sta leggendo…` (testo in 3D e in sr-only, come per chi pesca). `sendCommand({type:'RESOLVE_CARD'})`.
     - `readyModal === 'debt'`: per il debitore pannello compatto in basso: importo, creditore, `Paga € X`
       (abilita se cash basta), `Dichiara bancarotta` (doppio click/conferma inline), `Le mie proprietà`
       apre gallery per vendere/ipotecare; per gli altri `X deve pagare €…`.
     - `readyModal === 'gameover'`: celebrazione; barra `Vincitore: Nome` + `Nuova partita` (host) / `Esci`;
       niente modale classifica (le carte patrimonio sul tavolo mostrano i totali; opzionalmente un pulsante
       apre gallery).
     - `paused`: mostra `Partita in pausa` nella barra e `Riprendi` per l’host; gli altri attendono.
   - **Risultato dadi**: `RollSummary` legge SOLO `store.presentedRoll`, mai `game.lastRoll`; durante il
     lancio non mostrare totale né facce; quando arriva il risultato mostralo in modo sobrio (es. `4 + 3 = 7`
     con evidenza doppio) nella barra quando non è `busy`, oppure come pillola/badge non coprente. Non deve
     apparire prima della fine dell’animazione.
   - **Registro**: niente drawer; mostra solo `liveAnnouncement` in sr-only e, se vuoi, una riga scorrevole
     discreta sopra la barra comandi (non un pannello). Non reintrodurre overlay.
2. **Schermate piene**: in `GameHud`, se `activeView === 'properties'` renderizza
   `<PropertyCardsGallery onClose={() => setActiveView('game')} />`; se `activeView === 'menu'` renderizza
   `<MenuScreen onClose={() => setActiveView('game')} />`; se `activeView === 'trade'` mostra la
   **barra scambio** (sotto) e lascia il tavolo 3D visibile (Stage mostra draft/selected):
   - **Modalità scambio**: se nessuna bozza attiva: scegli avversario (bottoni giocatori non falliti),
     elenco offerte aperte (da `sortedTrades`) cliccabili per selezionarle (`selectTrade(id)`), con
     `Accetta`/`Rifiuta` se destinatario, `Annulla` se proponente. Se bozza attiva
     (`store.tradeDraft`): mostra i due lati (dai/ricevi), controlli cash: pulsanti `-10/-1/+1/+10/+50`
     (o simili) per lato e valore; carte prigione -/+; `Invia proposta` (`sendTradeDraft`), `Annulla`
     (`cancelTradeDraft`). I contratti si selezionano cliccandoli in 3D (Stage invia `toggleProperty`);
     la barra mostra il riepilogo breve. Errori inline.
   - Le viste piene devono permettere di tornare al gioco; il tasto Esc chiude gallery/menu (non la barra
     scambio).
3. **Accessibilità**: ruoli/aria, focus visibile, pulsanti reali, `aria-live` per annunci (sr-only),
   scorciatoie: Invio/Spazio per confermare carta quando `readyModal==='card'`. Su mobile barre compatte,
   niente overflow orizzontale.
4. **Offline**: badge “offline” sui giocatori; se il giocatore attivo è disconnesso e la partita è in attesa,
   mostra `In attesa di [nome]…` nella barra (fase senza comandi); se sei tu offline gestisce
   `ConnectionBanner` come ora.
5. Puoi rimuovere completamente i vecchi componenti modale se non più importati (o lasciarli non montati).
   Aggiorna `ui/ui.css` / `hud.css` con lo stile delle nuove barre (club premium, vetro scuro/oro, testi
   leggibili, responsive). Esegui `npx tsc --noEmit -p apps/web/tsconfig.json` e `npm run build` (errori
   transitori di A9b/A7 ok: riportali).

## 8. A9b — Gallery carte, Menu, Home/Lobby con nuova opzione

File di proprietà: `HomeScreen.tsx`, `LobbyScreen.tsx`, `OptionsFields.tsx`, `ui/index.ts`, `ui/theme.ts`,
`ui/styles/home.css`, `ui/styles/lobby.css`, nuovi `PropertyCardsGallery.tsx`, `MenuScreen.tsx`,
`DeedCardView.tsx`, `ui/styles/gallery.css`, `ui/styles/menu.css`. NON toccare `GameHud.tsx`/`ActionDock.tsx`/`hud.css`
(di A9a) né file fuori da `ui/`.

1. **PropertyCardsGallery** (export `{ PropertyCardsGallery }`, props `{ onClose: () => void }`):
   - Schermata piena (position fixed inset 0, z-index alto, sfondo club scuro scorrevole) con header,
     pulsante `Torna al gioco`, sezioni **Le mie proprietà** e **Gli altri giocatori**.
   - **Le mie proprietà**: niente lista; griglia responsive di **carte contratto** vere (immagine da
     `getCachedThemeArt(theme).deedCard(space).toDataURL()` o componente DOM equivalente; cache per
     space). Raggruppa per colore (ordine classico dei gruppi) e mostra su ogni carta: immagine contratto
     (leggibile: nome, affitti, costi), badge case/alberghi, timbro `IPOTECATA` se ipotecata, bordo oro se
     gruppo completo (o indicatore `Gruppo 2/3 — manca X` quando non completo), affitto attuale.
     Cliccando una carta si apre un pannello di dettaglio **a tutta carta** (ingrandita) con azioni:
     `Costruisci casa/albergo (€ X)`, `Vendi edificio (+€ X)`, `Ipoteca proprietà (+€ X)`,
     `Riscatta ipoteca (€ X)` — abilitate/disabilitate con motivi chiari (fase, uniformità, ipoteca,
     liquidità, scorte, gruppo completo **salvo `options.buildWithoutMonopoly`**). Spiegazioni:
     per Ipoteca: “Ricevi subito € X. La proprietà non incassa affitti finché non la riscatti pagando € Y
     (capitale + 10%).” Conferma in due passi per Ipoteca; `Riscatta ipoteca`. Nota variante se attiva:
     “Variante attiva: puoi costruire anche senza il gruppo completo; edificazione uniforme tra le tue
     strade del gruppo.” Usa le stesse regole del motore per i abilitanti (inclusa `buildWithoutMonopoly`).
     Pulsante `Chiudi dettaglio`.
   - **Gli altri giocatori**: griglia di carte più piccole raggruppate per giocatore (bordo nel colore),
     cliccabili per vederle in dettaglio senza azioni.
   - Stato vuoto “Non possiedi ancora proprietà”. Dati da `useGameStore` (`game`, `myId`, `theme`,
     `sendCommand`, `clearError`), live update. Accessibile (bottoni, focus, Esc per chiudere, aria).
   - Riusa `formatMoney` da `ui/theme.ts` (valuta `€` da theme). 
2. **MenuScreen** (export `{ MenuScreen }`, props `{ onClose }`): schermata piena con:
   - Camera: `Panoramica (consigliata)`, `Dinamica`, `Mia camera` (`store.cameraMode`, `setCameraMode`);
     pulsanti preset `Panoramica` e `Il mio pedone` (`applyCameraPreset`). Spiega che è locale e non
     influenza gli altri.
   - Animazioni: 1×, 2×, Istantanea (`animSpeed`); Qualità: Auto/Bassa/Media/Alta; Audio on/off; Riduci
     movimento.
   - Regole stanza: riepilogo (tema, capitale, asta, Free Parking, doppio VIA, edifici, timer,
     **Costruzione senza monopolio**).
   - Pausa/Riprendi per host (`paused`), `Esci dalla partita` (leaveRoom + navigate('/')), `Torna al gioco`.
   - Pulsante `Registro`? No: niente registro; eventualmente una sezione “Ultime azioni” con `store.log`
     in forma di elenco pulito dentro la schermata Menu (non overlay), facoltativa.
3. **Home/Lobby**:
   - Nuovo switch in `OptionsFields` per `buildWithoutMonopoly` (default off), label
     `Costruzione senza monopolio`, descrizione breve; appare in creazione e impostazioni host; riepilogo
     regole in lobby (`rulesSummaryItems`) con voce “Costruzione senza monopolio: attiva/disattiva (variante)”.
   - Aggiornare descrizioni es. “Solo carte: le informazioni si leggono dai contratti e dalle carte 3D”.
   - Assicurati che `buildWithoutMonopoly` sia incluso nei settings di default inviati (spread
     `DEFAULT_ROOM_SETTINGS` lo include già) e nelle patch host.
   - `ui/index.ts` esporta `HomeScreen`, `LobbyScreen`, `GameHud`, `GlobalOverlays` (esistenti) +
     `PropertyCardsGallery`, `MenuScreen` (nuovi). Eventuali nuovi export per A9a (`DeedCardView`).
4. `ui/theme.ts`: fallback valuta `'€'`; eventuali helper per gruppo (indici strade) già ci sono; aggiungi
   helper condiviso per abilità costruzione se utile.

## 9. QA finale (dopo integrazione)

Il lead integrerà e lancerà typecheck/build/test; poi A4 aggiornerà la suite E2E ai nuovi flussi (niente
modali contenuto, carta 3D + `Ho letto, continua`, risultato dadi ritardato, camera default full board,
`Le mie proprietà` a carte, costruzione senza monopolio, scambio 3D selezionabile, disconnessioni).
