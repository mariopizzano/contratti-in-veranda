# @monopoly/game-engine

Motore di gioco **puro e deterministico** per Monopoly 3D. Implementa il contratto della
sezione 2 di `docs/contracts/architecture.md` e i tipi di `@monopoly/protocol`.

Nessuna dipendenza da DOM/Node, nessun `Math.random`/`Date.now`, nessun I/O: tutto lo stato
è serializzabile in JSON e l'unica sorgente casuale è `state.rngState` (PRNG mulberry32).

## API pubblica (`src/index.ts`)

```ts
createGame(input: CreateGameInput): { state: GameState; events: GameEvent[] }
applyCommand(state, playerId, command, theme): CommandResult
viewFor(state, viewerId): GameView
filterEventsForViewer(events, viewerId): GameEvent[]
validateTheme(theme): string[]
netWorth(state, playerId, theme): number
```

Tipi: `NewGamePlayer`, `CreateGameInput`, `CommandOk`, `CommandErr`, `CommandResult`.

### Struttura

| File | Contenuto |
|---|---|
| `src/types.ts` | tipi pubblici dell'API |
| `src/rng.ts` | hash FNV-1a del seed, mulberry32 (`nextRandom`, `nextDie`, `randomIndex`, `shuffleWithRng`) |
| `src/theme.ts` | `validateTheme` |
| `src/create.ts` | `createGame` |
| `src/engine.ts` | `applyCommand` e tutte le regole di gioco |
| `src/view.ts` | `viewFor`, `filterEventsForViewer`, `netWorth`, `computeStandings` |
| `src/internal.ts` | `EngineError`, `emit` (assegna `seq`), clonazione, helper giocatori |

## Test

```bash
npx vitest run packages/game-engine
npx tsc --noEmit -p packages/game-engine/tsconfig.json
```

I test usano un tema sintetico (`tests/fixture.ts`) che rispetta il contratto e non dipende
dai temi reali. `tests/fuzz.test.ts` esegue partite pseudo-casuali deterministiche verificando
invarianti (contanti mai negativi, proprietà conservate, scorte, mazzi, privacy, `seq`, purezza).

## Scelte di implementazione (punti lasciati aperti dal contratto)

### Determinismo e RNG

- Seed stringa → hash FNV-1a 32-bit con avalanche → `rngState` iniziale.
- Ordine di consumo dell'RNG in `createGame`: shuffle `chance` (Fisher-Yates), shuffle
  `community`, scelta del giocatore iniziale (`floor(rand * n)`). Ogni tiro di 2 dadi consuma
  2 passi; anche `CardDiceRolled` (carta società) consuma 2 passi.
- `createGame` valida il tema con `validateTheme` e lancia `Error` (con messaggio) se il tema
  non è valido, se `options.themeId` non corrisponde a `theme.id`, se i giocatori non sono
  2..8, se id/token sono duplicati o il token non è nel tema. `state.themeId = theme.id`.
- `state.resume` e `state.debtQueue` sono sempre presenti nello stato (`null` / `[]`) e non
  compaiono mai in `GameView`.

### Doppi, tiro extra e `doublesCount`

- `doublesCount` = numero di doppi consecutivi nel turno corrente. Viene incrementato solo
  dai tiri **non** in prigione, azzerato su un tiro non doppio, su `Jailed`, sul terzo doppio
  e in `TurnStarted`.
- I tiri in prigione non incrementano mai `doublesCount`. `finalize` concede il tiro extra
  sse `lastRoll.doubles && doublesCount > 0 && !inJail && !bankrupt`. In questo modo anche
  dopo stati pendenti (acquisto, asta, carta, debito) un doppio in prigione non dà mai tiro
  extra, mentre un doppio normale lo dà anche se la carta/atterraggio ha aperto stati pendenti.
- `lastRoll` resta il tiro del turno attraverso gli stati pendenti; viene azzerato in
  `TurnStarted` e quando si esce di prigione con multa o carta. I dadi della carta
  `advanceNearest` società (`CardDiceRolled`) non modificano `lastRoll`.

### Eventi e denaro

- `emit` assegna `seq = ++state.seq`; `state.seq` è l'ultimo `seq` emesso. Dopo `createGame`
  `state.seq === 2` (`GameStarted` = 1, `TurnStarted` = 2).
- `MoneyTransferred`:
  - stipendi: **nessun** evento (sono in `TokenMoved.salary`);
  - `spaceIndex` è incluso per affitto, acquisto, asta, tassa, costruzione, vendita edificio,
    ipoteca, riscatto; omesso per carte, multa prigione, scambi, piatto e pagamenti di debiti;
  - pagamento di un debito (`PAY_DEBT`): `reason` = motivo originale del debito (`rent`, `tax`,
    `repairs`, `card`, `jailFine`; `other` → `debt`); `to` = creditore, `'bank'` o `'pot'`
    secondo `debt.toPot`;
  - distribuzione `payEach` dopo il debito: `from:'bank'`, `to:creditore`, `reason:'card'`.
- `RentCharged`: per le strade `fullGroup` è calcolato sempre (anche con edifici); l'affitto
  è doppio solo con `houses === 0 && fullGroup`. Per le stazioni `multiplier` è presente solo
  con `advanceNearest`; per le società `diceTotal` e `multiplier` sono sempre presenti.
- `advanceNearest`: stazione → affitto normale (in base alle stazioni possedute dal
  proprietario, ipotecate incluse) × `rentMultiplier`; società → `CardDiceRolled` (2 dadi) e
  affitto = totale × `rentMultiplier`, a prescindere dal numero di società possedute.
- `advance` con `to <= from` fa il giro; `to === from` = giro completo di 40 caselle (atterra
  di nuovo sulla stessa casella carta → pescata a catena). Con `collectGo:false`, `passedGo`
  resta `true` (geometria) ma `salary` è 0.
- `goBack`: `path` in ordine di percorrenza all'indietro, `passedGo:false`, `salary:0`.
  Atterrare sulla casella 30 dà `Jailed { reason:'goto' }`; la carta `goToJail` dà
  `Jailed { reason:'card' }`. In entrambi i casi nessun `TokenMoved` verso la cella 10.
- `MoneyTransferred` da `PAY_DEBT` con `resume: jailMove`: `MoneyTransferred`, `DebtPaid`,
  `JailRelease { method:'thirdFail' }`, `TokenMoved { reason:'jailRelease' }`, atterraggio.
- `payEach` con debito: `toPot:false` anche con `freeParkingJackpot`; il pagamento va alla
  banca e la distribuzione avviene con un `MoneyTransferred` per destinatario. In caso di
  bancarotta il debito si estingue senza distribuire.
- `collectEach`: i pagamenti diretti emettono `MoneyTransferred` subito; i debitori senza
  fondi finiscono in `debtQueue`. Il primo della coda diventa `debt` con `DebtStarted`; ogni
  pagamento/fallimento passa al successivo con un nuovo `DebtStarted`. La bancarotta del
  debitore corrente azzera anche il resto della coda.
- `repairs`: `RepairsAssessed` è sempre emesso (anche con importo 0); con importo 0 non c'è
  `MoneyTransferred` né debito.
- `freeParkingJackpot`: vanno al piatto solo tassa, multa prigione, carta `pay`/`repairs`
  (diretti o tramite debito con `toPot:true`). Mai acquisti, aste, affitti, costruzioni,
  ipoteche, riscatti, scambi, `payEach`, `collectEach`, bancarotta.

### Prigione

- Multa fissa M50; stipendio fisso M200/M400 (`doubleGoSalary`).
- `PAY_JAIL_FINE` e `USE_JAIL_CARD` lasciano la fase `awaiting_roll` (si deve ancora tirare),
  azzerano `jailTurns`, `rollAgain=false` e `lastRoll=null`.
- `USE_JAIL_CARD`: con `deck` indicato usa quel mazzo (errore `NO_JAIL_CARD` se vuoto),
  altrimenti chance poi community. La carta `jailFree` tornata in fondo al mazzo è scelta tra
  le carte `jailFree` del tema non già presenti nel mazzo (altrimenti la prima).
- Terzo tentativo fallito con fondi insufficienti: debito verso banca (`reason:'jailFine'`,
  `toPot` secondo opzione) con `resume = { type:'jailMove', total }`; il giocatore resta in
  prigione finché non paga o fallisce. Dopo `PAY_DEBT` si rilascia con `thirdFail` e muove.
- Se l'atterraggio dopo `resume: jailMove` crea un nuovo stato pendente (proprietà, carta,
  altro debito), il nuovo stato prevale e `resume` è già stato consumato.

### Proprietà, costruzioni, ipoteche

- Autorizzazione gestione proprietà: `awaiting_roll` e `awaiting_end_turn` consentono a
  **qualsiasi** proprietario non fallito (lettura letterale del contratto: nessuna restrizione
  al giocatore attivo); `pending_purchase` solo al giocatore attivo; `pending_debt` solo al
  debitore e solo `SELL_HOUSE`/`MORTGAGE_PROPERTY` (`BUILD_HOUSE`/`UNMORTGAGE_PROPERTY`
  rispondono `WRONG_PHASE`). In `pending_card`, `auction`, `game_over` → `WRONG_PHASE`.
- Ordine dei controlli: fase/attore → validità spazio (`INVALID_SPACE`) → proprietario
  (`NOT_OWNER`) → legalità (`ILLEGAL_BUILD`/`ILLEGAL_SELL`/`CANNOT_MORTGAGE`/
  `CANNOT_UNMORTGAGE`) → fondi (`INSUFFICIENT_FUNDS`).
- `unlimitedBuildings`: nessun controllo e nessuna modifica a `state.buildings` (restano
  32/12). Con scorte finite, i resi alla banca sono limitati a 32 case / 12 alberghi.
- Costruzione hotel (4→5): `hotels -= 1`, `houses = min(32, houses + 4)`. Vendita hotel
  (5→4): `hotels = min(12, hotels + 1)`, `houses = max(0, houses - 4)`.
- `SELL_HOUSE` rimborsa `floor(houseCost / 2)` per livello; un albergo (livello 5) vale un
  livello (5→4) e restituisce 4 case alla proprietà.
- `MORTGAGE_PROPERTY` vieta se una strada del gruppo ha edifici; stazioni e società sono
  sempre ipotecabili se non già ipotecate. `UNMORTGAGE_PROPERTY` costa
  `Math.round(mortgage * 1.1)`.

### Scambi

- `PROPOSE_TRADE`: consentito in `awaiting_roll`, `awaiting_end_turn`, `pending_purchase` a
  qualsiasi giocatore non fallito; in `pending_debt` solo al debitore (gli altri rispondono o
  annullano i propri). Validazione completa di entrambi i bundle già alla proposta (contanti
  disponibili, proprietà possedute e uniche, nessun gruppo con edifici, carte disponibili,
  bundle non entrambi vuoti, destinatario diverso/esistente/non fallito).
- `RESPOND_TRADE`: solo il destinatario, stesse fasi. All'accettazione l'offerta viene
  rivalidata per intero; se non è più valida si restituisce `INVALID_TRADE` **senza** rimuovere
  l'offerta (che potrà essere rifiutata o annullata). Eventi: `MoneyTransferred` per i versi
  > 0 (prima il `give`, poi il `receive`), trasferimento silenzioso di proprietà (case 0,
  ipoteca invariata) e carte (prima chance poi community), rimozione offerta, `TradeAccepted`.
  La fase non cambia.
- `CANCEL_TRADE`: solo il proponente, in qualsiasi fase tranne `game_over` (anche durante
  `pending_card` o `auction`).
- La bancarotta rimuove silenziosamente le offerte che coinvolgono il fallito.

### Bancarotta e fine partita

- Edifici venduti a metà prezzo: `livello * floor(houseCost / 2)` (livello 5 = 5 × metà
  `houseCost`); le scorte della banca vengono ripristinate (1 albergo + 4 case per un livello
  5, `livello` case per 1..4), con cap 32/12, solo se `!unlimitedBuildings`.
- Cash residuo + ricavato edifici: al creditore giocatore (silenziosamente, nessun
  `MoneyTransferred`) oppure alla banca (mai al piatto, anche con jackpot).
- Creditore giocatore: proprietà con `owner = creditore`, `houses = 0`, `mortgaged` invariato,
  nessun interesse; carte prigione sommate al creditore.
- Creditore banca: proprietà `owner = null`, `houses = 0`, `mortgaged = false`; carte prigione
  rimesse in fondo ai rispettivi mazzi.
- Eventi: `Bankrupt` e poi `GameEnded` (se resta un solo non fallito) oppure `TurnEnded` +
  `TurnStarted` (altrimenti). Il turno passa al prossimo giocatore non fallito **dopo il
  giocatore attuale** (`TurnEnded.playerId` = attuale `activePlayerId`); se il fallito era
  l'attivo viene saltato. Anche la bancarotta di un giocatore non attivo (coda `collectEach`)
  fa passare il turno secondo questa regola.
- In `game_over`: `activePlayerId` resta quello corrente, `winnerId` è l'unico non fallito,
  stati pendenti azzerati; ogni comando successivo risponde `WRONG_PHASE`.
- `standings`: non falliti prima, poi `netWorth` decrescente, poi `cash` decrescente, poi
  `seat` crescente (i falliti hanno cash 0 e netWorth 0 e finiscono in fondo).

### Errori

Codici usati: `WRONG_PHASE`, `NOT_YOUR_TURN`, `INVALID_COMMAND`, `INVALID_SPACE`,
`NOT_OWNER`, `ILLEGAL_BUILD`, `ILLEGAL_SELL`, `CANNOT_MORTGAGE`, `CANNOT_UNMORTGAGE`,
`INSUFFICIENT_FUNDS`, `CANNOT_PAY`, `NO_DEBT`, `NO_PENDING_CARD`, `NOT_IN_JAIL`,
`NO_JAIL_CARD`, `NOT_ACTIVE_BIDDER`, `ALREADY_HIGHEST`, `CANNOT_PASS_AS_HIGHEST`,
`BID_TOO_LOW`, `INVALID_TRADE`, `TRADE_NOT_FOUND`, `NOT_TRADE_RECIPIENT`,
`NOT_TRADE_PROPOSER`, `PLAYER_BANKRUPT`, `CARD_NOT_FOUND` (solo tema incoerente).

- `RESOLVE_CARD` fuori da `pending_card` → `NO_PENDING_CARD`.
- `PAY_DEBT`/`DECLARE_BANKRUPTCY` fuori da `pending_debt` → `NO_DEBT`.
- `PAY_DEBT`/`DECLARE_BANKRUPTCY` da un non debitore → `NOT_YOUR_TURN`.
- `CANCEL_TRADE` da un non proponente → `NOT_TRADE_PROPOSER`.
- Comandi di proprietà da un fallito → `PLAYER_BANKRUPT`.
- `PLACE_BID`: importo non intero → `INVALID_COMMAND`; `< minBid` → `BID_TOO_LOW`;
  `> cash` → `INSUFFICIENT_FUNDS`; miglior offerente → `ALREADY_HIGHEST`.
- `PASS_BID`: miglior offerente → `CANNOT_PASS_AS_HIGHEST`; non in `activeBidders` →
  `NOT_ACTIVE_BIDDER`.
- Errori imprevisti in `applyCommand` vengono convertiti in `INVALID_COMMAND` (difensivo).

### `validateTheme`

Controlla: `id` (`classic`/`cc`), `name`; 40 caselle con `index` allineato alla posizione,
tipi e disposizione classica (0 via, 2/17/33 imprevisti, 4/38 tasse, 5/15/25/35 stazioni,
7/22/36 probabilità, 10 prigione, 12/28 società, 20 parcheggio, 30 vai in prigione), 22 strade
con gruppo canonico per posizione e dimensioni 2/3/3/3/3/3/3/2, 4 stazioni, 2 società, 28 deed
totali con campi numerici validi (`rent` 6/4 valori, `multipliers` 2, `houseCost`, `mortgage`,
`price`), `taxAmount` positivo sulle tasse, `deck` coerente su probabilità/imprevisti, nessun
`deed`/`group`/`taxAmount`/`deck` improprio; 8 gruppi completi e coerenti; 16+16 carte con id
univoci globalmente, `deck` coerente, testo non vuoto ed `effect` valido per ogni variante;
8 token (esattamente gli 8 `TOKEN_IDS`, univoci, con nome); 7 banconote esatte
(1,5,10,20,50,100,500) senza duplicati e con colori; `labels` completi con `labels.currency`
esattamente `"M"`; `art` con palette, titoli, dorso e disclaimer non vuoti. Tutti gli importi
(`deed.price`, `deed.mortgage`, `houseCost`, `rent`, `multipliers`, `taxAmount`,
`banknotes.value`, importi degli effetti carta, `rentMultiplier`) devono essere interi finiti
(non negativi o positivi secondo il campo). Per il tema `classic` `art.disclaimer` deve
contenere il testo esatto del contratto (`CLASSIC_DISCLAIMER`); per `cc` è richiesto non vuoto.
Anche `createGame` richiede `options.startingCash` intero >= 0, `auctionStartBid` intero >= 0
e `auctionMinIncrement` intero >= 1. I messaggi includono il percorso (es. `spaces[5]`,
`cards.chance[3]`, `groups.brown`).

### Privacy

- `viewFor` costruisce un oggetto nuovo con soli campi di `GameView`, clonando le parti
  mutabili; `pendingCard` è in chiaro solo se `viewerId === pendingCard.playerId`, altrimenti
  `{ playerId, deck, cardId:null, text:null, effect:null }`. Mai `decks`, `rngState`, `resume`,
  `debtQueue`, seed.
- `filterEventsForViewer` restituisce un nuovo array senza `CardRevealed` se
  `viewerId === null` o `event.playerId !== viewerId`; `CardDrawn` e `CardResolved` restano
  pubblici come da contratto.
