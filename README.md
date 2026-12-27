# Contratti in Veranda

Fan edition 3D di Monopoly da giocare in veranda con gli amici: interamente nel browser con tabellone 3D, stanze private, due temi
(**Classico italiano C1009** e **CC Edition**) e animazioni coreografate dagli eventi del server.

## Esperienza di gioco (Fase 2)

- **Solo carte, niente overlay**: tutte le informazioni si leggono da contratti, carte, banconote e
  plance 3D. In gioco restano solo una barra superiore sottile e una barra comandi contestuale in basso;
  “Le mie proprietà” è una galleria di carte contratto e il Menu (camera, audio, pausa, regole) è una
  schermata piena.
- **Carte lette in 3D**: le carte Probabilità/Imprevisti volano davanti alla camera in alta risoluzione
  (1200×1800); la carta è pubblica e la leggono tutti; solo chi l’ha pescata conferma con
  “Ho letto, continua”. Agli altri resta visibile per almeno 4 secondi.
- **Costruzione per monopolio**: da “Le mie proprietà”, “Costruisci” affianca le carte del gruppo; si sceglie
  dove mettere ogni edificio vedendo affitto e spesa, poi si conferma tutto insieme.
- **Asta senza raffiche**: dopo un’offerta accettata lo stesso giocatore attende 2 secondi (controllo sul server).
- **Presentazione sincronizzata**: il risultato dei dadi compare solo quando i dadi 3D si fermano, i
  comandi solo dopo dado → pedina → casella/carta. Durante le animazioni la barra mostra “Azione in corso…”.
- **Camera per giocatore**: *Panoramica* (default, tabellone intero sempre visibile, regia ferma),
  *Dinamica* (si avvicina e segue l’azione, poi torna al tabellone intero), *Mia camera*
  (passaggio automatico al primo gesto: rotella verso il puntatore, tasto destro per spostarsi, + − 0 da
  tastiera; su touch pizzico, un dito per scorrere da vicino, doppio tocco per avvicinarsi).
- **Veranda e giardino** procedurali attorno al tavolo (`three/home/`): giorno col tema chiaro, sera con le
  lucine col tema scuro.
- **Dadi in mano**: tenendo premuto il tasto si agitano vicino allo schermo, al rilascio partono.
  La scelta è locale e salvata.
- **Mie proprietà evidenziate**: cornice luminosa nel colore del giocatore, velo e badge numerato sulle
  caselle possedute; cornice sottile per gli avversari; ipotecate attenuate con targhetta.
- **Soldi visibili**: carte patrimonio 3D con Liquidità, Valore immobili e Patrimonio totale, più mazzette
  di banconote 3D per ogni giocatore.
- **Scambio fisico 3D**: offerte come buste sul tavolo; l’offerta selezionata si apre al centro con
  contratti, banconote e carte immunità; la bozza si costruisce cliccando i contratti in 3D o l’elenco
  accessibile in barra.
- **Modelli e animazioni 3D**: otto pedine in metallo modellate per intero su piedistallo del colore
  del giocatore, ognuna con il proprio modo di muoversi; case e alberghi con finestre accese;
  tabellone a tessere smussate con cornice laccata; dadi con lancio simulato (il risultato resta
  deciso dal server); cifre che salgono sulle pedine a ogni pagamento.
- **Valuta €** in entrambi i temi, etichette ipoteca chiare (`Ipoteca`, `Riscatta ipoteca`), messaggi del
  gruppo con avanzamento (`Gruppo 1/3 — mancano …`) e opzione stanza **Costruzione senza monopolio**
  (disattivata di default).
- **Ritiro e assenti**: dal Menu ci si può ritirare in qualsiasi momento; se un giocatore è offline da
  60 secondi, l’host può continuare senza di lui. In entrambi i casi le proprietà tornano alla banca.
- **Durata a scelta**: finché ne resta uno, 30/45/60/90 minuti oppure 10/20/30 turni a testa. Al limite vince il
  patrimonio più alto (le ipoteche si sottraggono). L’orologio si ferma in pausa e quando non c’è nessuno.
- **Bot**: l’host li aggiunge in lobby, anche per giocare da solo; in partita un bot può sostituire chi è offline
  finché non rientra.
- **Risultati**: classifica, grafico dei patrimoni, casella più redditizia e affitto più caro; chiunque nella stanza
  può avviare la rivincita.
- **Reazioni e dispetti**: faccine, saltelli e pedine fatte cadere; si spengono dal Menu.
- **Disconnessioni**: timer sospesi per il giocatore attivo offline, auto-pass dopo 30 s degli offerenti
  offline non miglior offerente nelle aste, host delegato temporaneo, stanza congelata se tutti offline,
  nessuna azione automatica su scambi/debiti; rientro automatico dopo reload.
- **Deploy soft del frontend**: i nuovi asset versionati vengono aggiunti senza rimuovere i vecchi e
  `index.html` viene sostituito atomicamente; chi è in partita continua senza disconnessioni.

Si gioca subito come ospiti. Gli account sono facoltativi: magic link via email (SMTP) e Google OAuth, con
PostgreSQL per lo storico delle partite.

> **Disclaimer** — Progetto fan non commerciale, non affiliato né sponsorizzato da Hasbro.
> MONOPOLY è un marchio registrato di Hasbro. CC Edition è un tributo al vecchio torneo fan di
> Conquer Club. Le stanze sono accessibili solo tramite link/codice.

## Struttura

```
packages/protocol      contratti condivisi (tipi, comandi, eventi, protocollo socket)
packages/themes        dati dei temi: classic (C1009) e cc (CC Edition)
packages/game-engine   motore puro e deterministico (regole, aste, carte, scambi, bancarotta)
apps/server            Node 22 + Fastify + Socket.IO + SQLite + PostgreSQL (account)
apps/web               React 19 + Vite + Three.js/React Three Fiber + GSAP + Zustand
tests/                 test di accettazione, unitari, E2E, carico
docs/                  contratti di architettura, regole, QA
```

## Comandi

```bash
npm install          # dipendenze 
npm run dev          # server (porta 3000) + web Vite (porta 5173, proxy /api e /socket.io)
npm run build        # build di produzione del frontend in apps/web/dist
npm start            # server Fastify che serve API, Socket.IO e frontend buildato
npm run typecheck    # tsc --noEmit su tutti i workspace
npm test             # vitest: test di motore, server, regia, 3D, UI, accettazione
npm run test:e2e     # build + Playwright E2E (server pulito su :3111)
```

## Configurazione

Vedi `.env.example`; con Docker basta `docker compose up -d` dopo aver creato `.env`. In sviluppo il server funziona senza variabili;
per gli account opzionali (magic link / Google OAuth) servono PostgreSQL, SMTP e/o credenziali Google.

- `GET /api/health` — stato del server
- `GET /api/me` — sessione ospite/account
- `POST /api/auth/magic-link` — invio magic link (in dev con `AUTH_DEV_MODE=true` restituisce `devLink`)
- `GET /api/auth/google` — login Google (se configurato)

## Documentazione

- `docs/contracts/architecture.md` — contratti base, regole del motore, protocollo, confini tra moduli
- `docs/contracts/phase2.md` — contratti della Fase 2 (Solo carte, camera, scambio 3D, disconnessioni, €)
- `docs/rules/c1009.md` — regolamento Classico C1009 trascritto + adattamenti digitali
- `docs/rules/cc-edition.md` — mappatura e contenuti CC Edition
- `docs/qa-report.md` — esiti delle verifiche
