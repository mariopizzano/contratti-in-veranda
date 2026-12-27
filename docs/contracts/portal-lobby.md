# Lobby del portale

Il gruppo si forma sul portale (`/r/CODICE`); questo server riceve la partita già composta e la avvia.
La lobby interna di Monopoly resta attiva per chi apre direttamente il gioco.

L'integrazione è spenta finché `PORTAL_SECRET` (almeno 32 caratteri) non è impostata, con lo stesso valore nel
servizio del portale. Codice: `apps/server/src/portal.ts`. La descrizione generale, valida per ogni gioco, è in
`docs/contratto-giochi.md` del repo del portale.

| Endpoint | Chi lo chiama | Cosa fa |
|---|---|---|
| `GET /api/portal/manifest` | chiunque | numero di giocatori, impostazioni, pedine e colori: il portale ne ricava il modulo |
| `GET /api/portal/identity` | portale | account collegato al cookie `mono_account` inoltrato; 503 se il database non risponde |
| `POST /api/portal/matches` | portale | crea e avvia la partita; con lo stesso `requestId` restituisce quella già creata |
| `GET /api/portal/matches/:id` | portale | `playing` o `finished`, vincitore, giocatori che possono ancora entrare |
| `DELETE /api/portal/matches/:id` | portale | chiude la partita e rimanda tutti alla lobby |
| `GET /api/portal/enter?t=…` | browser | scambia il biglietto firmato (60 s) con la sessione `mono_sid` e apre la partita |

Le chiamate del portale portano `Authorization: Bearer <PORTAL_SECRET>`.

## Differenze per le partite del portale

- `RoomState.portal.returnPath` è presente: uscita, espulsione, chiusura e fine partita riportano lì.
- Chi non ha un posto non può entrare: `room:join` risponde `PORTAL_ROOM` con `redirect` alla lobby.
- Un secondo dispositivo dello stesso giocatore prende il posto del primo, che riceve `room:closed` con `MOVED`.
- Finita la partita i giocatori restano nella stanza, così il portale può sempre leggere il risultato.
- Il magic link accetta `next` (solo `/` o `/r/CODICE`) e dopo l'accesso torna a quella pagina.

Una nuova impostazione di stanza va aggiunta anche a `OPTIONS` in `portal.ts`: un test confronta le chiavi.
