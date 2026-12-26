# Test di accettazione — Monopoly 3D (agente A4)

Suite black-box del motore `@monopoly/game-engine` (contratto:
`docs/contracts/architecture.md` §2). I test importano solo l'API pubblica
(`createGame`, `applyCommand`, `viewFor`, `filterEventsForViewer`, `netWorth`,
`validateTheme`) e usano il tema sintetico `fixtureTheme`
(`fixture-theme.ts`), conforme a §1 e indipendente dai temi reali.

Esecuzione:

```bash
npx vitest run tests/acceptance
```

## Struttura

| File | Copertura |
|---|---|
| `fixture-theme.ts` | Tema Classico sintetico: 40 caselle, 28 deed, 16+16 carte con i 10 effetti, 8 gruppi/token, banconote, etichette, art e disclaimer. |
| `helpers.ts` | Creazione partite (`startGame`), setup white-box (`own`, `setProperty`, `putCardOnTop`, `sendToJail`, …), comandi con assert su purezza/seq/errori (`ok`, `err`, `errOneOf`), tiro forzato tramite ricerca di `rngState` (`roll`), utility su eventi e viste. |
| `01-create-game.test.ts` | `createGame`: 2..8 giocatori, id/token univoci, cash, 28 proprietà, mazzi 16+16 deterministici, giocatore attivo via RNG, eventi `GameStarted`/`TurnStarted`, purezza, input non validi. |
| `02-dice-movement.test.ts` | Tiro, `path`, passaggio VIA (+200), atterraggio esatto sul VIA, `doubleGoSalary` (dado e carta), doppi (`rollAgain`, `awaiting_roll`, nessun `TurnStarted`), terzo doppio → prigione, casella 30 `gotojail` (anche con doppio), `END_TURN`, errori fase/giocatore. |
| `03-jail.test.ts` | `PAY_JAIL_FINE` (banca/piatto), `USE_JAIL_CARD` (scelta chance→community, ritorno in fondo al mazzo), uscita con doppio senza tiro extra, tentativi falliti 1‑2, terzo tentativo con multa o debito (`resume jailMove`), `PAY_DEBT`, raccolta fondi, bancarotta durante debito, errori (`INSUFFICIENT_FUNDS`, `NO_JAIL_CARD`, `NOT_IN_JAIL`). |
| `04-properties-rent.test.ts` | `PropertyOffered`/`pending_purchase`, `BUY_PROPERTY`, `DECLINE_PROPERTY` (con/senza asta), affitti strada (base, monopolio ×2 anche con altra via ipotecata, case/albergo, ipotecata = 0), stazioni 1..4 (con ipotecate), società 4×/10×, debito da affitto, `netWorth`. |
| `05-auction.test.ts` | Avvio asta, offerta minima/incremento/interi/cash, passaggio, divieto di passare/rilanciare per il miglior offerente, chiusura quando resta solo il miglior offerente, nessuna offerta → banca, asta con 3 giocatori, ritorno a `awaiting_end_turn` o `awaiting_roll`/`rollAgain` dopo doppio, errori. |
| `06-tax-free-parking.test.ts` | Tasse 200/100, debito da tassa, `freeParkingJackpot` (tasse/multe al piatto, incasso atterrando, azzeramento, opzione off, debito `toPot`), acquisti/affitti/ipoteche non alimentano il piatto. |
| `07-cards.test.ts` | `CardDrawn` pubblico senza contenuto, `CardRevealed` privato, `RESOLVE_CARD`, i 10 effetti (advance con/senza VIA e `collectGo:false`, `advanceNearest` stazione ×2 e società 10× con `CardDiceRolled`, `goBack`, `goToJail`, `collect`, `pay` con debito, `collectEach` con coda `debtQueue`, `payEach` con `resume` anche in bancarotta, `repairs` case/albergo, `jailFree`), pescata a catena, ritorno in fondo al mazzo, finalize con doppio, legalità fasi. |
| `08-building.test.ts` | Monopolio necessario, niente ipoteche nel gruppo, edificazione/vendita uniforme, 4 case → albergo (ritorno 4 case in banca, consumo albergo), scorte 32/12 e `unlimitedBuildings`, rimborsi (`floor(houseCost/2)`), 5→4 con clamp case, divieto su stazioni/società, cash insufficiente, fasi consentite (`awaiting_roll`, `awaiting_end_turn`, `pending_purchase` attivo, `pending_debt` debitore) e vietate (`pending_card`, `auction`, `game_over`). |
| `09-mortgage.test.ts` | `MORTGAGE_PROPERTY` (metà prezzo, vietata con edifici nel gruppo, non doppia), `UNMORTGAGE_PROPERTY` (costo `Math.round(mortgage*1.1)`, fondi insufficienti), nessun affitto su ipotecata, raddoppio di gruppo su altra via, fasi consentite/vietate, piatto non alimentato. |
| `10-trades.test.ts` | `PROPOSE_TRADE` (bundle vuoti, proprietà non proprie/duplicate/inesistenti, cash non valido o insufficiente, carte non disponibili, gruppo con edifici, destinatario non valido, fasi), accettazione con trasferimento cash/proprietà/ipoteche/carte (chance prima), rivalidazione alla risposta, rifiuto, cancellazione (solo proponente, fasi), destinatario sbagliato, più offerte, conservazione del cash. |
| `11-debt-bankruptcy.test.ts` | `DebtStarted`, raccolta fondi (case/ipoteche), `PAY_DEBT`, bancarotta verso giocatore (edifici a metà, cash/proprietà/carte al creditore, ipoteche invariate, turno successivo), bancarotta verso banca (proprietà libere non ipotecate, carte in fondo ai mazzi, piatto escluso), fine partita 2 e 3 giocatori (`GameEnded`, standings/`netWorth`, `game_over`, comandi rifiutati). |
| `12-privacy-views.test.ts` | `viewFor` senza `decks`/`rngState`/`resume`/`debtQueue`/`nextTradeSeq`, `pendingCard` filtrata per i non pescatori, `filterEventsForViewer` (CardRevealed altrui rimosso), nessun evento/vista pubblica con contenuti di carte non risolte, `seq` monotono e uguale a `state.seq`. |
| `13-determinism-fuzz.test.ts` | Due partite con stesso seed e stessi comandi → stati/eventi identici; fuzz con bot pseudo-casuale (8 scenari, opzioni diverse, 2..8 giocatori) su centinaia di passi: purezza, `seq`, cash ≥ 0, proprietà valide, case 0..5, uniformità di gruppo, ipoteche senza edifici, conservazione case/alberghi (tollerando la conversione albergo), mazzi 16+16, viste e `netWorth`; partita che raggiunge `game_over`. |
| `14-theme-validation.test.ts` | `validateTheme` sul tema fixture, sui temi reali `classicTheme`/`ccTheme`, controlli negativi strutturali e test sui gap noti di validazione (valuta `M`, importi interi, disclaimer esatto); dati di contratto dei temi reali. |

## Gap noti del motore rilevati

- `validateTheme` (`packages/game-engine/src/theme.ts`) non rifiuta:
  - `labels.currency` diverso da `"M"` (verifica solo stringa non vuota);
  - importi non interi in `deed.price`, `deed.mortgage`, `taxAmount`;
  - un disclaimer del tema `classic` diverso dal testo richiesto in §1 (verifica solo non vuoto).
  I test corrispondenti in `14-theme-validation.test.ts` falliscono di proposito e
  vanno rimossi solo quando il motore sarà allineato al contratto.
