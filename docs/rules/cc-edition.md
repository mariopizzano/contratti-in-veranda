# Monopoly 3D — CC Edition

> **Aggiornamento Fase 2 (valuta e opzioni).** In gioco la valuta è mostrata come **€** (es. `€ 60`,
> `€ 1.500`): i valori numerici e gli effetti restano identici a quelli descritti sotto, dove il simbolo
> storico `M` va letto come `€`. È disponibile l’opzione stanza **Costruzione senza monopolio**
> (`buildWithoutMonopoly`, default `false`): se attiva si costruisce anche senza il gruppo completo,
> con edificazione/vendita uniformi tra le strade del gruppo possedute dal giocatore e blocco se una
> delle sue strade del gruppo è ipotecata. Con l’opzione disattivata valgono le regole classiche.
> Le carte evento sono lette direttamente sul modello 3D in alta risoluzione (1200×1800); non ci sono
> overlay con il testo.

> **Progetto fan privato non commerciale, non affiliato né sponsorizzato da Hasbro.**
> MONOPOLY è un marchio registrato di Hasbro. CC Edition: tributo al torneo fan di Conquer Club.

Questo documento descrive il tema `cc` (`ccTheme` in `packages/themes/src/cc.ts`):
mappatura delle caselle, contratti, gruppi, caselle speciali, mazzo carte e
assunzioni. I tipi di riferimento sono in `packages/protocol/src/index.ts`; i
contratti di architettura in `docs/contracts/architecture.md`.

## 1. Regole e principi

- **Stesse regole del Monopoly Classico** (edizione italiana C1009): nessuna
  regola di gioco nuova o modificata. Valgono tutte le opzioni della stanza
  (`auction`, `freeParkingJackpot`, `doubleGoSalary`, `unlimitedBuildings`,
  timer, taglio iniziale, ecc.) e le regole del motore (`docs/contracts/architecture.md`, §2).
- **Valuta: M.** Tutti gli importi sono numeri interi di M (es. `60`, `200`,
  `1500`): non c'è alcuna moltiplicazione o conversione rispetto ai valori del
  Classico. "M" è solo il simbolo della valuta (`labels.currency`).
- **28 contratti**: 22 strade, 4 stazioni ("Battle Ship") e 2 società
  ("Web Hosting" e "Ads"), disposti sul tabellone classico di 40 caselle.
- **Mazzi**: 16 Probabilità (`ch-01`…`ch-16`) e 16 Imprevisti (`cc-01`…`cc-16`),
  con effetti e distribuzione identici al Classico e testi riscritti a tema
  community/CC.
- **Tema grafico**: palette viola/oro/crema ispirata ai colori dei contratti;
  centro tabellone "CC EDITION" / "Community Board"; dorso carte "CC".
- **Nessuna modifica ai contratti**: il tema usa esattamente `Theme`,
  `ThemeSpace`, `Deed`, `GameCard`, `CardEffect`, `ThemeGroup`, `TokenDef`,
  `BanknoteDef`, `ThemeLabels`, `ThemeArt`.

### Verifica di coerenza dei dati trascritti

I 28 contratti trascritti dall'immagine sono coerenti:

- i prezzi delle strade crescono da M60 (Propile, Tomm) a M400 (Admins);
- l'ipoteca è esattamente metà del prezzo per ogni strada
  (60→30, 100→50, 120→60, 140→70, 160→80, 180→90, 200→100, 220→110,
  240→120, 260→130, 280→140, 300→150, 320→160, 350→175, 400→200);
- il costo casa è M50 (marrone, azzurro), M100 (rosa, arancio),
  M150 (rosso, giallo), M200 (verde, blu scuro);
- ogni gruppo ha 2 o 3 strade: 2+3+3+3+3+3+3+2 = 22;
- le 4 Battle Ship costano M200 (affitti 25/50/100/200, ipoteca M100);
- le 2 società costano M150 (moltiplicatori 4/10, ipoteca M75).

## 2. Mappatura del tabellone (indici 0..39)

| # | Casella | Tipo | Gruppo | Contratto / note |
|---:|---|---|---|---|
| 0 | **VIA!** | `go` | — | Stipendio M200 (M400 con `doubleGoSalary`); `shortName: "VIA!"` |
| 1 | **Propile** | `street` | brown | M60 · casa M50 · ipoteca M30 |
| 2 | **Imprevisti** | `community` | — | Mazzo `community` (16 carte) |
| 3 | **Tomm** | `street` | brown | M60 · casa M50 · ipoteca M30 |
| 4 | **Deadbeat Tax** | `tax` | — | Tassa fissa M200 (`taxAmount: 200`) |
| 5 | **Blue Battle Ship** | `station` | — | M200 · ipoteca M100 |
| 6 | **Score Board** | `street` | lightblue | M100 · casa M50 · ipoteca M50 |
| 7 | **Probabilità** | `chance` | — | Mazzo `chance` (16 carte) |
| 8 | **Score** | `street` | lightblue | M100 · casa M50 · ipoteca M50 |
| 9 | **Feedback** | `street` | lightblue | M120 · casa M50 · ipoteca M60 |
| 10 | **Multis** | `jail` | — | Prigione / "In visita" (`labels.jail: "Multis"`, `labels.justVisiting: "In visita"`) |
| 11 | **Assassin** | `street` | pink | M140 · casa M100 · ipoteca M70 |
| 12 | **Web Hosting** | `utility` | — | M150 · ipoteca M75 |
| 13 | **Terminator** | `street` | pink | M140 · casa M100 · ipoteca M70 |
| 14 | **Fog of War** | `street` | pink | M160 · casa M100 · ipoteca M80 |
| 15 | **Orange Battle Ship** | `station` | — | M200 · ipoteca M100 |
| 16 | **Private Messaging** | `street` | orange | M180 · casa M100 · ipoteca M90 |
| 17 | **Imprevisti** | `community` | — | Mazzo `community` |
| 18 | **Ignore List** | `street` | orange | M180 · casa M100 · ipoteca M90 |
| 19 | **Account Name** | `street` | orange | M200 · casa M100 · ipoteca M100 |
| 20 | **Freemium Parking** | `free` | — | Parcheggio gratuito (piatto con `freeParkingJackpot`) |
| 21 | **Cartos** | `street` | red | M220 · casa M150 · ipoteca M110 |
| 22 | **Probabilità** | `chance` | — | Mazzo `chance` |
| 23 | **Tourney Directors** | `street` | red | M220 · casa M150 · ipoteca M110 |
| 24 | **Hunters** | `street` | red | M240 · casa M150 · ipoteca M120 |
| 25 | **Red Battle Ship** | `station` | — | M200 · ipoteca M100 |
| 26 | **Help** | `street` | yellow | M260 · casa M150 · ipoteca M130 |
| 27 | **Rules** | `street` | yellow | M260 · casa M150 · ipoteca M130 |
| 28 | **Ads** | `utility` | — | M150 · ipoteca M75 |
| 29 | **FAQ** | `street` | yellow | M280 · casa M150 · ipoteca M140 |
| 30 | **Vai nei Multis!** | `gotojail` | — | Va in prigione (casella 10), senza stipendio |
| 31 | **Map Foundry** | `street` | green | M300 · casa M200 · ipoteca M150 |
| 32 | **Flame Wars** | `street` | green | M300 · casa M200 · ipoteca M150 |
| 33 | **Imprevisti** | `community` | — | Mazzo `community` |
| 34 | **General Discussion** | `street` | green | M320 · casa M200 · ipoteca M160 |
| 35 | **Pink Battle Ship** | `station` | — | M200 · ipoteca M100 |
| 36 | **Probabilità** | `chance` | — | Mazzo `chance` |
| 37 | **Mods** | `street` | darkblue | M350 · casa M200 · ipoteca M175 |
| 38 | **Shop Purchase** | `tax` | — | Tassa fissa M100 (`taxAmount: 100`) |
| 39 | **Admins** | `street` | darkblue | M400 · casa M200 · ipoteca M200 |

Riepilogo tipi: 1 `go`, 1 `jail`, 1 `free`, 1 `gotojail`, 3 `community`,
3 `chance`, 2 `tax`, 4 `station`, 2 `utility`, 22 `street` → 40 caselle.
I `shortName` delle caselle sono abbreviazioni per la resa 3D (es. `Blue Ship`,
`Orange Ship`, `Red Ship`, `Pink Ship`, `Private Msg`, `Account`,
`Freemium Park.`, `Tourney Dir.`, `General Disc.`); il nome completo resta in `name`.

## 3. Contratti

### 3.1 Strade (22)

Affitti: `[base, 1 casa, 2 case, 3 case, 4 case, albergo]`. Con gruppo completo
e senza edifici l'affitto base raddoppia (regola standard del motore).

| # | Nome | Gruppo | Prezzo | Base | 1 casa | 2 case | 3 case | 4 case | Albergo | Casa | Ipoteca |
|---:|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | Propile | brown | 60 | 2 | 10 | 30 | 90 | 160 | 250 | 50 | 30 |
| 3 | Tomm | brown | 60 | 4 | 20 | 60 | 180 | 320 | 450 | 50 | 30 |
| 6 | Score Board | lightblue | 100 | 6 | 30 | 90 | 270 | 400 | 550 | 50 | 50 |
| 8 | Score | lightblue | 100 | 6 | 30 | 90 | 270 | 400 | 550 | 50 | 50 |
| 9 | Feedback | lightblue | 120 | 8 | 40 | 100 | 300 | 450 | 600 | 50 | 60 |
| 11 | Assassin | pink | 140 | 10 | 50 | 150 | 450 | 625 | 750 | 100 | 70 |
| 13 | Terminator | pink | 140 | 10 | 50 | 150 | 450 | 625 | 750 | 100 | 70 |
| 14 | Fog of War | pink | 160 | 12 | 60 | 180 | 500 | 700 | 900 | 100 | 80 |
| 16 | Private Messaging | orange | 180 | 14 | 70 | 200 | 550 | 750 | 950 | 100 | 90 |
| 18 | Ignore List | orange | 180 | 14 | 70 | 200 | 550 | 750 | 950 | 100 | 90 |
| 19 | Account Name | orange | 200 | 16 | 80 | 220 | 600 | 800 | 1000 | 100 | 100 |
| 21 | Cartos | red | 220 | 18 | 90 | 250 | 700 | 875 | 1050 | 150 | 110 |
| 23 | Tourney Directors | red | 220 | 18 | 90 | 250 | 700 | 875 | 1050 | 150 | 110 |
| 24 | Hunters | red | 240 | 20 | 100 | 300 | 750 | 925 | 1100 | 150 | 120 |
| 26 | Help | yellow | 260 | 22 | 110 | 330 | 800 | 975 | 1150 | 150 | 130 |
| 27 | Rules | yellow | 260 | 22 | 110 | 330 | 800 | 975 | 1150 | 150 | 130 |
| 29 | FAQ | yellow | 280 | 24 | 120 | 360 | 850 | 1025 | 1200 | 150 | 140 |
| 31 | Map Foundry | green | 300 | 26 | 130 | 390 | 900 | 1100 | 1275 | 200 | 150 |
| 32 | Flame Wars | green | 300 | 26 | 130 | 390 | 900 | 1100 | 1275 | 200 | 150 |
| 34 | General Discussion | green | 320 | 28 | 150 | 450 | 1000 | 1200 | 1400 | 200 | 160 |
| 37 | Mods | darkblue | 350 | 35 | 175 | 500 | 1100 | 1300 | 1500 | 200 | 175 |
| 39 | Admins | darkblue | 400 | 50 | 200 | 600 | 1400 | 1700 | 2000 | 200 | 200 |

### 3.2 Stazioni — "Battle Ship" (4)

| # | Nome | Prezzo | Affitto 1 | 2 | 3 | 4 | Ipoteca |
|---:|---|---:|---:|---:|---:|---:|---:|
| 5 | Blue Battle Ship | 200 | 25 | 50 | 100 | 200 | 100 |
| 15 | Orange Battle Ship | 200 | 25 | 50 | 100 | 200 | 100 |
| 25 | Red Battle Ship | 200 | 25 | 50 | 100 | 200 | 100 |
| 35 | Pink Battle Ship | 200 | 25 | 50 | 100 | 200 | 100 |

### 3.3 Società — Servizi (2)

| # | Nome | Prezzo | Moltiplicatori (1 / 2 società) | Ipoteca |
|---:|---|---:|---|---:|
| 12 | Web Hosting | 150 | ×4 / ×10 sul totale dei dadi | 75 |
| 28 | Ads | 150 | ×4 / ×10 sul totale dei dadi | 75 |

## 4. Gruppi di colore

I nomi dei gruppi sono etichette tematiche per HUD/documentazione (non presenti
nell'immagine dei contratti); colori e `textColor` sono scelti per essere distinti
e leggibili (contrasto WCAG AA ≥ 4.5:1).

| Gruppo | Nome tema | Colore | Testo | Contrasto | Strade |
|---|---|---|---|---:|---|
| `brown` | Primi passi | `#8b5a2b` | `#ffffff` | 5.84 | Propile, Tomm |
| `lightblue` | Punteggi | `#7ec8e3` | `#20162b` | 9.30 | Score Board, Score, Feedback |
| `pink` | Opzioni di gioco | `#c7377a` | `#ffffff` | 4.93 | Assassin, Terminator, Fog of War |
| `orange` | Comunicazione | `#f08a24` | `#20162b` | 6.91 | Private Messaging, Ignore List, Account Name |
| `red` | Tornei | `#d62828` | `#ffffff` | 5.01 | Cartos, Tourney Directors, Hunters |
| `yellow` | Supporto | `#f2c230` | `#20162b` | 10.35 | Help, Rules, FAQ |
| `green` | Community | `#1f824c` | `#ffffff` | 4.82 | Map Foundry, Flame Wars, General Discussion |
| `darkblue` | Staff | `#2646a6` | `#ffffff` | 8.37 | Mods, Admins |

Note: `pink` (`#c7377a`) e `green` (`#1f824c`) sono leggermente più scuri
rispetto ai riferimenti `#d94f8a` e `#2a9d5c` per superare 4.5:1 con testo bianco.
`lightblue`, `orange` e `yellow` usano inchiostro scuro `#20162b`.

## 5. Caselle speciali (proposte)

L'immagine fornita contiene solo i 28 contratti; le caselle speciali sono
proposte coerenti con la disposizione e il funzionamento del tabellone classico:

| # | Casella | Tipo | Comportamento proposto |
|---:|---|---|---|
| 0 | **VIA!** | `go` | Si ritira lo stipendio M200 passando o atterrando (M400 se si atterra esattamente con l'opzione `doubleGoSalary`). L'icona di partenza è resa dal tipo `go` (il contratto `ThemeSpace` non ha un campo icona). |
| 2, 17, 33 | **Imprevisti** | `community` | Si pesca dal mazzo `community` (16 carte). |
| 4 | **Deadbeat Tax** | `tax` | Tassa fissa di M200 alla banca (o al piatto con `freeParkingJackpot`). `incomeTax` nelle etichette. |
| 7, 22, 36 | **Probabilità** | `chance` | Si pesca dal mazzo `chance` (16 carte). |
| 10 | **Multis** | `jail` | Prigione: chi è detenuto può pagare M50, usare una carta immunità o tirare i dadi (doppio per uscire; al terzo tentativo fallito paga M50 e muove). Chi transita è "In visita". |
| 12, 28 | **Web Hosting**, **Ads** | `utility` | Servizi: affitto = 4× o 10× il totale dei dadi in base alle società possedute; carta "società più vicina" = 10× con dadi dedicati. |
| 20 | **Freemium Parking** | `free` | Nessun effetto, salvo incassare il piatto quando `freeParkingJackpot` è attivo. `freeParking` nelle etichette. |
| 30 | **Vai nei Multis!** | `gotojail` | Porta direttamente alla casella 10 (senza passare dal VIA!, senza stipendio, senza tiro extra). `goToJail` nelle etichette. |
| 38 | **Shop Purchase** | `tax` | Tassa fissa di M100 alla banca (o al piatto con `freeParkingJackpot`). `luxuryTax` nelle etichette. |

## 6. Carte

Testi in italiano, a tema forum/community/CC (multi, moderazione, tornei, Map
Foundry, contest di grafica, ecc.). Ogni carta ha `deck` coerente con il mazzo e
`id` univoco. Gli effetti sono **esattamente** quelli del Classico (stessa
distribuzione e stessi importi); cambia solo la narrazione. Gli importi nei
testi corrispondono sempre all'effetto.

### 6.1 Probabilità (`chance`, 16 carte)

| ID | Testo | Effetto |
|---|---|---|
| `ch-01` | Avanza fino al VIA! e ritira M200. | `advance` to 0 (`collectGo` assente, come nel Classico) |
| `ch-02` | Avanza fino a Hunters. Se passi dal VIA!, ritira M200. | `advance` to 24 |
| `ch-03` | Avanza fino ad Assassin. Se passi dal VIA!, ritira M200. | `advance` to 11 |
| `ch-04` | Avanza fino alla società più vicina (Web Hosting o Ads): se è di un altro giocatore, paga 10 volte il totale dei dadi. | `advanceNearest` utility, `rentMultiplier: 10` |
| `ch-05` | Avanza fino alla Battle Ship più vicina: se è di un altro giocatore, paga il doppio dell’affitto. | `advanceNearest` station, `rentMultiplier: 2` |
| `ch-06` | Il tuo suggerimento viene premiato: ritira M50. | `collect` 50 |
| `ch-07` | Carta di immunità del torneo: esci dai Multis gratuitamente. Conservala finché ti serve. | `jailFree` |
| `ch-08` | Torna indietro di 3 caselle. | `goBack` 3 |
| `ch-09` | Sei stato beccato come multi: vai nei Multis! Non ritiri lo stipendio. | `goToJail` |
| `ch-10` | Riparazioni generali: paga M25 per ogni casa e M100 per ogni albergo. | `repairs` 25 / 100 |
| `ch-11` | Flood nel topic sbagliato: multa di M15. | `pay` 15 |
| `ch-12` | Avanza fino alla Blue Battle Ship. Se passi dal VIA!, ritira M200. | `advance` to 5 |
| `ch-13` | Avanza fino ad Admins. Se passi dal VIA!, ritira M200. | `advance` to 39 |
| `ch-14` | Eletto Moderatore del Giorno: paga M50 a ogni altro giocatore. | `payEach` 50 |
| `ch-15` | Vinci il torneo settimanale: ritira M150. | `collect` 150 |
| `ch-16` | Avanza fino alla Battle Ship più vicina (Blue, Orange, Red o Pink): se è di un altro giocatore, paga il doppio dell’affitto. | `advanceNearest` station, `rentMultiplier: 2` |

### 6.2 Imprevisti (`community`, 16 carte)

| ID | Testo | Effetto |
|---|---|---|
| `cc-01` | Taglia il traguardo: avanza fino al VIA! e ritira M200. | `advance` to 0 |
| `cc-02` | Vinci il contest: ritira M200. | `collect` 200 |
| `cc-03` | Quota di iscrizione al torneo: paga M50. | `pay` 50 |
| `cc-04` | Rimborso per l’hosting del server: ritira M50. | `collect` 50 |
| `cc-05` | Carta di immunità della community: esci dai Multis gratuitamente. Conservala finché ti serve. | `jailFree` |
| `cc-06` | Vai nei Multis! Non ritiri lo stipendio. | `goToJail` |
| `cc-07` | Rimborso per un bug segnalato: ritira M100. | `collect` 100 |
| `cc-08` | Rimborso fiscale: ritira M20. | `collect` 20 |
| `cc-09` | È il tuo anniversario sul forum: ogni altro giocatore ti regala M10. | `collectEach` 10 |
| `cc-10` | Un fondo del torneo è maturato: ritira M100. | `collect` 100 |
| `cc-11` | Upgrade del server: paga M100. | `pay` 100 |
| `cc-12` | Necropost in un topic archiviato: multa di M150. | `pay` 150 |
| `cc-13` | Consulenza per il Map Foundry: ritira M25. | `collect` 25 |
| `cc-14` | Riparazioni generali: paga M40 per ogni casa e M115 per ogni albergo. | `repairs` 40 / 115 |
| `cc-15` | Menzione d’onore al contest di grafica: ritira M10. | `collect` 10 |
| `cc-16` | Erediti un account storico: ritira M100. | `collect` 100 |

### 6.3 Distribuzione effetti (equivalenza col Classico)

- **Probabilità**: 1 `advance` a 0 (senza `collectGo`, quindi con stipendio);
  1 `advance` a 24; 1 a 11; 1 a 5; 1 a 39; 1 `advanceNearest` società (×10);
  **2** `advanceNearest` stazione (×2); 1 `collect` 50; 1 `collect` 150;
  1 `pay` 15; 1 `payEach` 50; 1 `goBack` 3; 1 `goToJail`; 1 `jailFree`;
  1 `repairs` 25/100.
- **Imprevisti**: 1 `advance` a 0; 1 `collect` 200; 1 `pay` 50; 1 `collect` 50;
  1 `jailFree`; 1 `goToJail`; 3 `collect` 100; 1 `collect` 20;
  1 `collectEach` 10; 1 `pay` 100; 1 `pay` 150; 1 `collect` 25;
  1 `repairs` 40/115; 1 `collect` 10.
- **Confronto con `classicTheme.cards`**: la distribuzione (multiset degli
  `effect`, con chiavi JSON canoniche) coincide esattamente con il Classico per
  entrambi i mazzi, sia nel confronto raw sia normalizzando `collectGo` su
  `advance` a 0. Nessuna carta `collect 100` in Probabilità e nessuna doppia
  `pay 50` in Imprevisti.

## 7. Token, banconote, etichette e arte

### 7.1 Token (8 classici)

| ID | Nome |
|---|---|
| `tophat` | Cappello a cilindro |
| `car` | Automobile |
| `dog` | Cane |
| `ship` | Nave da guerra |
| `boot` | Stivale |
| `thimble` | Ditale |
| `iron` | Ferro da stiro |
| `wheelbarrow` | Carriola |

### 7.2 Banconote

Tagli `1, 5, 10, 20, 50, 100, 500` con colori ispirati alle banconote classiche
e accenti coerenti con la palette del tema:

| Taglio | Colore | Accento | Ispirazione |
|---:|---|---|---|
| 1 | `#f4efe2` | `#8a7f6a` | bianco/crema |
| 5 | `#e98aa8` | `#9c2f57` | rosa |
| 10 | `#7fb8dc` | `#2a5f8a` | azzurro |
| 20 | `#62b07e` | `#1f6b42` | verde |
| 50 | `#9b72c2` | `#5a2a82` | viola |
| 100 | `#d9a05b` | `#8a5420` | arancio/tan |
| 500 | `#e8c95a` | `#8a6a12` | oro/giallo |

### 7.3 Etichette (`labels`)

| Campo | Valore |
|---|---|
| `currency` | `M` |
| `go` | `VIA!` |
| `jail` | `Multis` |
| `justVisiting` | `In visita` |
| `freeParking` | `Freemium Parking` |
| `goToJail` | `Vai nei Multis!` |
| `chance` | `Probabilità` |
| `communityChest` | `Imprevisti` |
| `incomeTax` | `Deadbeat Tax` |
| `luxuryTax` | `Shop Purchase` |
| `station` | `Battle Ship` |
| `utility` | `Servizio` |
| `salary` | `Stipendio` |

### 7.4 Arte (`art`)

- Palette: `board #e8e3ee`, `tile #f5f1f7`, `ink #20162b`, `accent #7b2d8e`,
  `ribbon #5a2a82` (viola/oro/crema).
- `centerTitle`: `CC EDITION`; `centerSubtitle`: `Community Board`.
- `cardBackMark`: `CC`.
- `disclaimer`: "Progetto fan privato non commerciale, non affiliato né
  sponsorizzato da Hasbro. MONOPOLY è un marchio registrato di Hasbro.
  CC Edition: tributo al torneo fan di Conquer Club."
- `credit`: "Omaggio al torneo fan «Monopoly: CC Edition» di Conquer Club."
- Nome tema: `CC Edition`; sottotitolo: `Community board`; `id`: `cc`.

## 8. Differenze e assunzioni

1. **Stesse regole del Classico.** Il tema è puramente dati: nessuna regola,
   importo o effetto differisce dal Classico. Prezzi, affitti, costi casa,
   ipoteche, stipendio, multa prigione (M50), costruzione/vendita, ipoteche,
   scambi, aste e bancarotta seguono il motore e il regolamento C1009.
2. **Prezzi narrati in M.** I numeri restano quelli del Classico (es. Propile
   M60, Admins M400, capitale iniziale M1500): "M" è solo il simbolo di valuta
   mostrato da HUD e banconote; non c'è ridenominazione né scala 1:10.
3. **Testi delle carte.** L'immagine non fornisce i testi: sono stati scritti ex
   novo in italiano con ambientazione community/CC, mantenendo effetti e
   distribuzione identici al Classico. "CC" è interpretato come Conquer Club
   (coerente con il disclaimer fornito), da cui i riferimenti a multi,
   moderazione, tornei, Map Foundry, Battle Ship, ecc.
4. **`collectGo` nelle carte "avanza fino al VIA!".** Sia `ch-01` sia `cc-01`
   omettono `collectGo` come nel Classico (`{ type: 'advance', to: 0 }`): per il
   motore `collectGo !== false` significa incassare lo stipendio, quindi entrambe
   le carte pagano M200. I testi "Se passi dal VIA!, ritira M200" sono coerenti
   col motore (stipendio quando `to <= from`).
5. **Colori dei gruppi.** `brown`, `lightblue`, `orange`, `red`, `yellow`,
   `darkblue` seguono i riferimenti indicati; `pink` e `green` sono stati
   leggermente scuriti per garantire contrasto AA con il testo bianco.
   `lightblue`, `orange` e `yellow` usano testo scuro `#20162b`.
6. **Nomi dei gruppi.** Non forniti dall'immagine: sono state scelte etichette
   tematiche ("Primi passi", "Punteggi", "Opzioni di gioco", "Comunicazione",
   "Tornei", "Supporto", "Community", "Staff"). Non incidono sulle regole.
7. **`shortName`.** Aggiunti per la resa sulle caselle 3D con abbreviazioni
   leggibili; `name` resta il nome completo mostrato in HUD e contratti.
8. **Icona partenza.** Il tipo `ThemeSpace` non ha un campo `icon`: la casella 0
   è `type: 'go'`, `name: 'VIA!'`, `shortName: 'VIA!'`; l'eventuale icona
   grafica (bandiera/freccia) è delegata alla resa 2D/3D.
9. **Caselle speciali.** Le tasse (`Deadbeat Tax` M200, `Shop Purchase` M100),
   `Freemium Parking`, `Vai nei Multis!` e i mazzi sono proposte basate sulla
   mappatura classica fornita (indici 4, 38, 20, 30, 2/17/33, 7/22/36).
10. **Banconote.** Palette ispirata ai tagli classici; i colori non hanno
    valenza regolamentare.
11. **Nessuna modifica ai contratti.** Non sono stati aggiunti campi a
    `ThemeSpace` o ad altri tipi di `@monopoly/protocol`.

## 9. Verifiche

- `npx tsc --noEmit -p packages/themes/tsconfig.json` → nessun errore.
- Script di verifica `tsx` (esterno al workspace) su `ccTheme`:
  - `spaces.length === 40`, indici 0..39 coerenti, tipi attesi per ogni indice;
  - 22 strade + 4 stazioni + 2 società = 28 `deed`, con tutti i valori
    (prezzi, affitti, costo casa, ipoteca, moltiplicatori) confrontati con la
    trascrizione; `taxAmount` 200 e 100; `deck` coerenti;
  - `cards.chance.length === 16`, `cards.community.length === 16`, id univoci
    `ch-01..16` e `cc-01..16`, `deck` coerenti, testi univoci e importi coerenti
    con gli effetti;
  - 8 gruppi con membri coerenti (2/3/3/3/3/3/3/2), colori distinti e contrasto
    testo/sfondo ≥ 4.5;
  - 8 token con id/nomi attesi, 7 banconote (1..500), etichette e arte
    confrontate con la specifica.
- Script di confronto `tsx` con `classicTheme.cards` (esterno al workspace):
  - distribuzione degli `effect` (multiset, JSON canonico) **identica** al
    Classico per `chance` (16 carte) e `community` (16 carte), sia raw sia
    normalizzando `collectGo` su `advance` a 0;
  - Probabilità: 2 × `advanceNearest station ×2`, 1 × `advanceNearest utility ×10`,
    1 × `advance` a 0/5/11/24/39, `collect` 50 e 150, `pay` 15, `payEach` 50,
    `goBack` 3, `goToJail`, `jailFree`, `repairs` 25/100;
  - Imprevisti: `pay` 50, 100 e 150 (una copia ciascuna), 3 × `collect` 100,
    `collect` 10/20/25/50/200, `collectEach` 10, `advance` a 0, `goToJail`,
    `jailFree`, `repairs` 40/115.
- Esito: tutti i controlli superati.
