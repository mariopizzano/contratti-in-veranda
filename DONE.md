# DONE — migliorie UI e gioco

Tutti i 10 punti di `PLAN.md` sono fatti. Niente è stato committato.

🐳 DeepSeek (via opencode), rivisto da Claude · 🎨 Claude

| # | Richiesta | Cosa è cambiato | Chi |
|---|-----------|-----------------|-----|
| 1 | “Ipotechate” | Il filtro ora dice **Ipotecate** | 🐳 |
| 2 | “Monopoli completi” | Ora **Monopoli**; “Gruppi incompleti” è diventato **Da completare** | 🐳 |
| 3 | X e “Torna al gioco” | Un solo pulsante **✕ Torna al gioco** in galleria e menu | 🐳 |
| 4 | Probabilità e Imprevisti | Le carte sono pubbliche: tutti le vedono scoperte in 3D. Conferma solo chi ha pescato; agli altri la carta resta almeno 4 secondi | 🐳 motore, 🎨 client |
| 5 | Rate limit asta | Dopo un'offerta accettata lo stesso giocatore aspetta 2 secondi (controllo sul server, per giocatore e stanza). Il pulsante mostra “Attendi N s”. Offerte respinte e “Passa” non contano | 🎨 |
| 6 | Banner del turno su mobile | Riga propria, centrata sotto i giocatori; nascosto durante lo scambio | 🎨 |
| 7 | Tasto dei dadi | Centrato sulla pagina, anche in prigione. Prima era fuori asse di 69 px su desktop e 100 px su mobile | 🎨 |
| 8 | Scambio da mobile | Linguette Offri/Chiedi, cursore per il denaro, elenco proprietà già aperto, invio sempre visibile | 🎨 |
| 9 | “Dai” e “Ricevi” | **Offri a / Chiedi a** nella bozza, **Ti offre / Ti chiede** nelle offerte ricevute. Prima chi riceveva un'offerta leggeva le etichette al contrario | 🎨 |
| 10 | Case per monopolio | Pulsante **Costruisci** su ogni monopolio: carte affiancate, +/− per strada, affitto prima e dopo, “Uno su ogni strada”, totale e conferma unica | 🎨 |

## Difetti trovati lungo la strada

- **Barra bloccata su “Azione in corso…”**: se un giocatore era indietro con le animazioni, un prompt
  ormai superato poteva restare aperto. Era un difetto latente, reso più probabile dai 4 secondi di
  lettura. Corretto in `gameStore.ts`, con un test che lo riproduce.
- **Testo scuro sui pulsanti verdi** dopo un tocco su mobile: corretto.
- **Carta pescata non mostrata** a chi rientra in partita o usa la modalità istantanea: ora compare.

## Verifiche

| Controllo | Esito |
|-----------|-------|
| Typecheck | pulito |
| Test unitari e di accettazione | 761 su 761 (prima erano 748) |
| E2E Playwright | tutti i 14 passano; quello delle carte ripetuto 3 volte dopo la correzione |
| Schermate | desktop 1440×900 e mobile 390×844, senza scorrimento orizzontale. Tema scuro guardato solo sulla vista Costruisci |

I test che imponevano le carte segrete sono stati riscritti per la regola nuova, non tolti.
README e `docs/contracts/` sono aggiornati. `docs/qa-report.md` è il resoconto di una verifica
passata: non è stato toccato e descrive ancora la regola vecchia.

## Da sapere

- **Rate limit** è stato inteso come freno alle offerte a raffica, non come timer dell'asta. La durata è
  `AUCTION_BID_COOLDOWN_MS` in `packages/protocol/src/index.ts`.
- Chi guarda una carta altrui può restare qualche secondo indietro rispetto a chi gioca veloce. In
  modalità istantanea o con movimento ridotto il minimo di 4 secondi non vale.
- La costruzione invia un comando per edificio. Se uno fallisce, o si preme “Ferma”, quelli già
  costruiti restano.
- La vendita degli edifici resta nel dettaglio della singola carta.
- DeepSeek: il modello `deepseek/deepseek-flash` ha risposto “Insufficient Balance”; è stato usato
  `opencode-go/deepseek-v4.1-flash`.

---

# Seconda tornata — casa, giardino, dadi e camera

Il tabellone (grafica, caselle, carte, pedine) non è stato modificato.

## Ambiente

- Il tavolo è ora in legno caldo con gli angoli tondi, su una **veranda** con ringhiera bianca, sedie con
  cuscini, panca, piante, sgabello con libri e tazza. Oltre c'è il **giardino**: prato fiorito, lavanda,
  cespugli, vialetto, staccionata, alberi e case.
- Tema chiaro = pomeriggio di sole; tema scuro = sera con lucine e finestre accese.
- È tutto generato dal codice in `three/home/`, senza file esterni. La luce è precalcolata nei colori e il
  dettaglio segue la qualità grafica.
- Anche l'interfaccia passa a colori crema e legno (`styles/palette.css`).

## Cartellini dei giocatori

- Sul tavolo: testata nel colore del giocatore con la sua pedina, liquidità in grande, immobili e
  patrimonio sotto, su un vassoio di legno con le banconote davanti.
- Nell'interfaccia: riquadri sfumati nel colore del giocatore, cifra e pedina più grandi.

## Dadi

- **Un solo tasto**: premendo, i dadi salgono vicino allo schermo e si agitano; al rilascio partono verso
  il tabellone. Basta anche un clic veloce o Invio. Rilasciando fuori dal tasto si annulla.
- Il risultato resta deciso dal server. Suoni e polvere seguono i rimbalzi.
- I dadi si fermano circa un'unità più al centro, così i rimbalzi non toccano le caselle.

## Camera

| | Desktop | Mobile |
|---|---|---|
| Panoramica | più inclinata, con il giardino dietro | dall'alto, per leggere le caselle |
| Zoom | rotella verso il puntatore, tasti + e − | pizzico |
| Girare | trascinamento | un dito a tabellone intero, due dita da vicino |
| Spostarsi | tasto destro | un dito, da vicino |
| Avvicinarsi | doppio clic | doppio tocco |
| Tornare al tabellone | tasto 0, pulsante o doppio clic | pulsante o doppio tocco |

- La Dinamica si avvicina di più sugli schermi verticali.
- Non si può più perdere di vista il tavolo, e ciò che coprirebbe il tabellone (alberi, pergolato, lucine)
  si nasconde.

## Verifiche della seconda tornata

| Controllo | Esito |
|-----------|-------|
| Typecheck | pulito |
| Test unitari e di accettazione | 769 su 769 |
| E2E Playwright | tutti i 14 passano sulla build finale |
| Gesti camera | mouse, rotella, tastiera e tocco simulati nel browser, senza errori in console |
| Fluidità | circa 60 fps in qualità alta, sul PC di sviluppo (anche la vista mobile è emulata lì) |

Due test sono stati adattati a scelte volute: i colori di sfondo in `theme-mode.spec.ts` e le attese
sull'inclinazione della camera in `geometry.test.ts`. Non è stato provato su un telefono vero.

---

# Terza tornata — esperienza mobile

- **Verticale**: navigazione in basso con etichette; stanza, turno e tutti i giocatori (fino a 8) in alto,
  senza scorrimento.
- **Orizzontale**: layout proprio, con giocatori a sinistra, comandi a destra e tabellone a tutta altezza.
  Prima il tabellone restava minuscolo tra barra e comandi.
- **Scheda giocatore** (anche su desktop, cliccando il riquadro): liquidità, immobili, patrimonio, contratti
  e "Proponi uno scambio".
- **Scheda casella**: su telefono si apre dal basso e si chiude trascinandola; da lì si gestisce una
  proprietà propria o se ne chiede una altrui in uno scambio.
- **Camera**: su telefono la Dinamica è l'impostazione iniziale, se non se n'è scelta un'altra.
- **Telefono**: vibrazione per dadi e turno (solo dove il browser la supporta, spenta con l'audio
  disattivato), schermo che resta acceso durante la partita, bersagli più grandi.
- Le misure stanno in `ui/luxe-hud/hud-mobile.css` e, per l'inquadratura, in `overviewSafeInsets`.
