# PLAN — migliorie UI e gioco

Branch: `feat/ui-luminosa`. Si lavora solo su `apps/` e `packages/`; `preview/` è lo staging dismesso
(commit `c507d1a`) e non viene toccato.

**Chi fa cosa** — 🐳 DeepSeek (via opencode): modifiche semplici e meccaniche, riviste da Claude.
🎨 Claude: design, UX e logica complessa.

| # | Richiesta | Intervento | Chi |
|---|-----------|------------|-----|
| 1 | “Ipotechate” | Refuso nel filtro della galleria → **Ipotecate** | 🐳 |
| 2 | Scritta “Monopoli completi” | Un monopolio è già completo per definizione → **Monopoli**; il filtro opposto “Gruppi incompleti” → **Da completare** | 🐳 |
| 3 | Unire X e “Torna al gioco” | Un solo pulsante **✕ Torna al gioco** in galleria e menu (Esc continua a funzionare) | 🐳 |
| 4 | Probabilità e Imprevisti leggibili da tutti | Motore: `viewFor` e `filterEventsForViewer` non nascondono più la carta pescata | 🐳 |
|   |  | Client: gli altri vedono la carta scoperta in 3D, “X ha pescato · sta leggendo”, testo anche per screen reader. Conferma solo chi ha pescato | 🎨 |
| 5 | Rate limit asta | Server: pausa minima tra due offerte dello stesso giocatore; “Passa” mai limitato. Client: pulsante Offri con attesa visibile | 🎨 |
| 6 | Banner del turno su mobile | Fuori dalla riga dei giocatori: posizione propria, centrata sotto la barra superiore | 🎨 |
| 7 | Tasto dadi centrato | “Lancia i dadi” / “Tira per il doppio” sull'asse centrale della pagina, desktop e mobile | 🎨 |
| 8 | Scambio da mobile | Pannello più alto, un lato alla volta con linguette, comandi da dito, elenco proprietà già aperto, riepilogo e invio sempre visibili | 🎨 |
| 9 | “Dai” e “Ricevi” | Etichette dal punto di vista di chi legge. Oggi chi riceve un'offerta vede “Dai” accanto a ciò che *riceverà*: è un errore, non solo una scritta | 🎨 |
| 10 | Comprare case per monopolio | Pannello **Costruisci** per ogni monopolio: tutte le carte del gruppo affiancate, si sceglie la carta, si vede costo e nuovo affitto, +/− per ogni strada | 🎨 |

## Interpretazioni

- **Rate limit asta**: inteso come freno alle offerte a raffica, non come timer dell'asta. Il limite
  generale di 10 comandi al secondo resta.
- **Carte pubbliche**: cambia una regola di privacy voluta nella Fase 2. Test e documentazione che la
  imponevano vanno aggiornati, non aggirati. L'ordine dei mazzi resta segreto.
- **Costruzione**: nessuna regola cambia (uniformità, ipoteche, scorte della banca, turno). Ogni casa
  resta un comando `BUILD_HOUSE`.

## Ordine

1. DeepSeek: 1–3 (interfaccia) e 4 (motore + test), in parallelo su file distinti.
2. Claude: 5, 6, 7, 9, 8, poi 10 sopra il lavoro di DeepSeek.
3. Revisione del diff di DeepSeek.
4. Verifica: typecheck, vitest, E2E Playwright, controllo visivo desktop e mobile, chiaro e scuro.
5. `DONE.md` con il resoconto.
