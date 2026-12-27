import type {
  CardEffect,
  DeckId,
  DebtReason,
  GameEvent,
  GameView,
  MoneyParty,
  PlayerId,
  Theme,
  TradeBundle,
} from '@monopoly/protocol';

/* -------------------------------------------------------------------------- */
/*                                 Formattazione                              */
/* -------------------------------------------------------------------------- */

/** Intero con separatore migliaia italiano (1500 -> "1.500"), senza dipendere da Intl. */
function formatInt(value: number): string {
  const n = Number.isFinite(value) ? Math.round(value) : 0;
  const digits = Math.abs(n).toString();
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return n < 0 ? `-${grouped}` : grouped;
}

function currencyOf(theme: Theme | null | undefined): string {
  const cur = theme?.labels?.currency;
  return typeof cur === 'string' && cur.trim() ? cur.trim() : '€';
}

function money(amount: number, theme: Theme | null | undefined): string {
  return `${currencyOf(theme)} ${formatInt(amount)}`;
}

function playerName(view: GameView | null, id: PlayerId): string {
  const players = view && Array.isArray(view.players) ? view.players : [];
  const found = players.find((p) => p && p.id === id);
  const name = typeof found?.name === 'string' ? found.name.trim() : '';
  return name || 'Giocatore';
}

function spaceName(theme: Theme | null | undefined, index: number | null | undefined): string {
  if (index === null || index === undefined) return 'una casella';
  const spaces = theme?.spaces;
  if (Array.isArray(spaces)) {
    const labelOf = (sp: (typeof spaces)[number] | undefined): string => {
      if (!sp) return '';
      const full = typeof sp.name === 'string' ? sp.name.trim() : '';
      if (full) return full;
      const short = typeof sp.shortName === 'string' ? sp.shortName.trim() : '';
      return short;
    };
    const direct = labelOf(spaces[index]);
    if (direct) return direct;
    const found = spaces.find((sp) => sp && sp.index === index);
    const label = labelOf(found);
    if (label) return label;
  }
  return `casella ${index}`;
}

function deckName(theme: Theme | null | undefined, deck: DeckId | string): string {
  if (deck === 'chance') {
    const label = theme?.labels?.chance;
    return typeof label === 'string' && label.trim() ? label.trim() : 'Probabilità';
  }
  if (deck === 'community') {
    const label = theme?.labels?.communityChest;
    return typeof label === 'string' && label.trim() ? label.trim() : 'Imprevisti';
  }
  return 'carte';
}

function isPlayerParty(party: MoneyParty | string): party is PlayerId {
  return party !== 'bank' && party !== 'pot';
}

function partySubject(view: GameView | null, party: MoneyParty | string): string {
  if (party === 'bank') return 'La banca';
  if (party === 'pot') return 'Il piatto';
  return playerName(view, party);
}

function aParty(view: GameView | null, party: MoneyParty | string): string {
  if (party === 'bank') return 'alla banca';
  if (party === 'pot') return 'al piatto';
  return `a ${playerName(view, party)}`;
}

function daParty(view: GameView | null, party: MoneyParty | string): string {
  if (party === 'bank') return 'dalla banca';
  if (party === 'pot') return 'dal piatto';
  return `da ${playerName(view, party)}`;
}

function conParty(view: GameView | null, party: MoneyParty | string): string {
  if (party === 'bank') return 'con la banca';
  if (party === 'pot') return 'con il piatto';
  return `con ${playerName(view, party)}`;
}

function formatList(items: string[]): string {
  if (items.length === 0) return 'nulla';
  if (items.length === 1) return items[0]!;
  if (items.length === 2) return `${items[0]} e ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}`;
}

function describeBundle(
  bundle: TradeBundle | null | undefined,
  theme: Theme | null | undefined,
): string {
  if (!bundle) return 'nulla';
  const parts: string[] = [];
  if (bundle.cash > 0) parts.push(money(bundle.cash, theme));
  const ids = Array.isArray(bundle.propertyIds) ? bundle.propertyIds : [];
  for (const id of ids) parts.push(spaceName(theme, id));
  if (bundle.jailCards > 0) {
    parts.push(
      bundle.jailCards === 1 ? '1 carta uscita di prigione' : `${bundle.jailCards} carte uscita di prigione`,
    );
  }
  return formatList(parts);
}

function describeEffect(effect: CardEffect | null | undefined, theme: Theme | null | undefined): string {
  if (!effect || typeof effect !== 'object') return '';
  switch (effect.type) {
    case 'advance':
      return `vai a ${spaceName(theme, effect.to)}`;
    case 'advanceNearest':
      return `vai ${effect.kind === 'utility' ? 'alla società' : 'alla stazione'} più vicina`;
    case 'goBack':
      return `torna indietro di ${effect.steps} ${effect.steps === 1 ? 'casella' : 'caselle'}`;
    case 'goToJail':
      return 'vai in prigione';
    case 'collect':
      return `ricevi ${money(effect.amount, theme)}`;
    case 'pay':
      return `paga ${money(effect.amount, theme)}`;
    case 'collectEach':
      return `ricevi ${money(effect.amount, theme)} da ogni altro giocatore`;
    case 'payEach':
      return `paga ${money(effect.amount, theme)} a ogni altro giocatore`;
    case 'repairs':
      return `paga ${money(effect.perHouse, theme)} per casa e ${money(effect.perHotel, theme)} per albergo`;
    case 'jailFree':
      return 'conserva la carta per uscire di prigione';
    default:
      return '';
  }
}

/* -------------------------------------------------------------------------- */
/*                                humanizeEvent                               */
/* -------------------------------------------------------------------------- */

/**
 * Frase italiana leggibile per il registro. Funziona anche con `view` null e
 * con temi parziali (guardie su `theme.spaces` e `theme.labels`).
 */
export function humanizeEvent(event: GameEvent, theme: Theme, view: GameView | null): string {
  if (!event || typeof event !== 'object') return 'Evento di gioco.';

  switch (event.type) {
    case 'GameStarted': {
      const count = Array.isArray(event.playerIds) ? event.playerIds.length : 0;
      const first = playerName(view, event.startingPlayerId);
      return count > 0
        ? `Partita avviata con ${count} giocatori: inizia ${first}.`
        : `Partita avviata: inizia ${first}.`;
    }

    case 'TurnStarted': {
      const name = playerName(view, event.playerId);
      if (event.rollAgain) return `Turno ${event.turnNumber}: ${name} lancia di nuovo i dadi.`;
      return `Turno ${event.turnNumber}: tocca a ${name}${event.inJail ? ' (in prigione)' : ''}.`;
    }

    case 'DiceRolled': {
      const name = playerName(view, event.playerId);
      const d1 = event.dice?.[0] ?? 0;
      const d2 = event.dice?.[1] ?? 0;
      const inJail = event.inJail ? ' per uscire di prigione' : '';
      const doubles = event.doubles ? ' (doppio!)' : '';
      return `${name} lancia i dadi${inJail}: ${d1} + ${d2} = ${event.total}${doubles}.`;
    }

    case 'TokenMoved': {
      const name = playerName(view, event.playerId);
      const from = spaceName(theme, event.from);
      const to = spaceName(theme, event.to);
      const steps = Array.isArray(event.path) ? event.path.length : 0;
      let sentence: string;
      if (steps === 0) {
        sentence = `${name} resta su ${to}`;
      } else {
        switch (event.reason) {
          case 'dice':
            sentence = `${name} avanza di ${steps} ${steps === 1 ? 'casella' : 'caselle'} da ${from} a ${to}`;
            break;
          case 'card':
            sentence = `${name} si sposta su ${to} per effetto di una carta`;
            break;
          case 'goBack':
            sentence = `${name} torna indietro di ${steps} ${steps === 1 ? 'casella' : 'caselle'} fino a ${to}`;
            break;
          case 'jailRelease':
            sentence = `${name} esce di prigione e si sposta su ${to}`;
            break;
          case 'goToJail':
            sentence = `${name} viene portato in prigione`;
            break;
          default:
            sentence = `${name} si sposta su ${to}`;
            break;
        }
      }
      if (event.salary > 0) {
        sentence += ` e incassa ${money(event.salary, theme)} di stipendio`;
      } else if (event.passedGo && steps > 0) {
        sentence += ' passando dal VIA';
      }
      return `${sentence}.`;
    }

    case 'RentCharged': {
      const payer = playerName(view, event.payerId);
      const owner = playerName(view, event.ownerId);
      let sentence = `${payer} paga ${money(event.amount, theme)} di affitto a ${owner} per ${spaceName(theme, event.spaceIndex)}`;
      if (event.fullGroup) sentence += ' (gruppo completo)';
      if (event.diceTotal !== undefined && event.multiplier !== undefined) {
        sentence += ` (dadi ${event.diceTotal} × ${event.multiplier})`;
      }
      return `${sentence}.`;
    }

    case 'MoneyTransferred': {
      const { from, to, amount: value, reason, spaceIndex } = event;
      const amount = money(value, theme);
      const space = spaceIndex !== undefined ? spaceName(theme, spaceIndex) : '';
      switch (reason) {
        case 'rent':
          return `${partySubject(view, from)} paga ${amount} di affitto a ${playerName(view, to)}${space ? ` per ${space}` : ''}.`;
        case 'purchase': {
          const buyer = isPlayerParty(from) ? playerName(view, from) : playerName(view, to);
          return `${buyer} acquista ${space || 'una proprietà'} per ${amount}.`;
        }
        case 'auction': {
          const winner = isPlayerParty(from)
            ? playerName(view, from)
            : isPlayerParty(to)
              ? playerName(view, to)
              : 'Un giocatore';
          return `${winner} si aggiudica ${space || 'la proprietà'} all'asta per ${amount}.`;
        }
        case 'tax':
          return `${partySubject(view, from)} paga ${amount} di tasse ${aParty(view, to)}.`;
        case 'jailFine':
          return `${partySubject(view, from)} paga ${amount} di multa per uscire di prigione.`;
        case 'card': {
          if (isPlayerParty(from) && isPlayerParty(to)) {
            return `${playerName(view, from)} paga ${amount} a ${playerName(view, to)} per effetto di una carta.`;
          }
          if (!isPlayerParty(from) && isPlayerParty(to)) {
            return `${playerName(view, to)} riceve ${amount} ${daParty(view, from)} per effetto di una carta.`;
          }
          if (isPlayerParty(from)) {
            return `${playerName(view, from)} paga ${amount} ${aParty(view, to)} per effetto di una carta.`;
          }
          return `${partySubject(view, from)} trasferisce ${amount} ${aParty(view, to)} per effetto di una carta.`;
        }
        case 'build':
          return `${partySubject(view, from)} paga ${amount} per costruire${space ? ` su ${space}` : ''}.`;
        case 'sellBuilding':
          return `${partySubject(view, to)} incassa ${amount} dalla vendita di un edificio${space ? ` su ${space}` : ''}.`;
        case 'mortgage':
          return `${partySubject(view, to)} riceve ${amount} ${daParty(view, from)} per l'ipoteca di ${space || 'una proprietà'}.`;
        case 'unmortgage':
          return `${partySubject(view, from)} paga ${amount} ${aParty(view, to)} per estinguere l'ipoteca di ${space || 'una proprietà'}.`;
        case 'trade':
          return `${partySubject(view, from)} paga ${amount} ${aParty(view, to)} nello scambio.`;
        case 'repairs':
          return `${partySubject(view, from)} paga ${amount} per le riparazioni${space ? ` su ${space}` : ''}.`;
        case 'pot':
          return isPlayerParty(to)
            ? `${playerName(view, to)} incassa ${amount} dal piatto del Parcheggio Gratuito.`
            : `${partySubject(view, from)} trasferisce ${amount} ${aParty(view, to)}.`;
        case 'debt':
          return `${partySubject(view, from)} paga ${amount} ${aParty(view, to)} per saldare un debito.`;
        case 'other':
        default:
          return `${partySubject(view, from)} trasferisce ${amount} ${aParty(view, to)}.`;
      }
    }

    case 'PropertyOffered':
      return `${playerName(view, event.playerId)} può acquistare ${spaceName(theme, event.spaceIndex)} per ${money(event.price, theme)}.`;

    case 'PropertyBought':
      return `${playerName(view, event.playerId)} acquista ${spaceName(theme, event.spaceIndex)} per ${money(event.price, theme)}${event.viaAuction ? " all'asta" : ''}.`;

    case 'PropertiesGranted': {
      const name = playerName(view, event.playerId);
      const spaces = Array.isArray(event.spaceIndices) ? event.spaceIndices.map((index) => spaceName(theme, index)).join(', ') : '';
      return `${name} riceve il monopolio${spaces ? `: ${spaces}` : ''}.`;
    }

    case 'AuctionStarted': {
      const bidders = Array.isArray(event.bidders) ? event.bidders.length : 0;
      const who = bidders > 0 ? `, ${bidders} ${bidders === 1 ? 'partecipante' : 'partecipanti'}` : '';
      return `Asta per ${spaceName(theme, event.spaceIndex)}: offerta minima ${money(event.minBid, theme)}${who}.`;
    }

    case 'BidPlaced':
      return `${playerName(view, event.playerId)} offre ${money(event.amount, theme)} per ${spaceName(theme, event.spaceIndex)}.`;

    case 'BidPassed':
      return `${playerName(view, event.playerId)} passa per ${spaceName(theme, event.spaceIndex)}.`;

    case 'AuctionEnded':
      if (event.winnerId) {
        return `${playerName(view, event.winnerId)} vince l'asta per ${spaceName(theme, event.spaceIndex)} a ${money(event.amount, theme)}.`;
      }
      return `Nessuna offerta per ${spaceName(theme, event.spaceIndex)}: la proprietà resta alla banca.`;

    case 'CardDrawn':
      return `${playerName(view, event.playerId)} pesca una carta (${deckName(theme, event.deck)}).`;

    case 'CardRevealed': {
      const name = playerName(view, event.playerId);
      const text = typeof event.text === 'string' && event.text.trim() ? event.text.trim() : `carta ${event.cardId}`;
      const effect = describeEffect(event.effect, theme);
      return `${name} scopre una carta ${deckName(theme, event.deck)}: «${text}»${effect ? ` — ${effect}` : ''}.`;
    }

    case 'CardResolved': {
      const name = playerName(view, event.playerId);
      const text = typeof event.text === 'string' && event.text.trim() ? event.text.trim() : `carta ${event.cardId}`;
      const effect = describeEffect(event.effect, theme);
      return `${name} applica la carta ${deckName(theme, event.deck)}: «${text}»${effect ? ` — ${effect}` : ''}.`;
    }

    case 'CardDiceRolled': {
      const name = playerName(view, event.playerId);
      const d1 = event.dice?.[0] ?? 0;
      const d2 = event.dice?.[1] ?? 0;
      return `${name} lancia i dadi per la carta: ${d1} + ${d2} = ${event.total}.`;
    }

    case 'JailRelease': {
      const name = playerName(view, event.playerId);
      switch (event.method) {
        case 'fine':
          return `${name} paga la multa ed esce di prigione.`;
        case 'card':
          return `${name} usa una carta per uscire di prigione.`;
        case 'doubles':
          return `${name} esce di prigione con un doppio!`;
        case 'thirdFail':
          return `${name} paga la multa dopo il terzo tentativo ed esce di prigione.`;
        default:
          return `${name} esce di prigione.`;
      }
    }

    case 'Jailed': {
      const name = playerName(view, event.playerId);
      switch (event.reason) {
        case 'goto':
          return `${name} va in prigione!`;
        case 'card':
          return `${name} finisce in prigione per effetto di una carta.`;
        case 'doubles':
          return `${name} finisce in prigione: tre doppi di fila!`;
        default:
          return `${name} finisce in prigione.`;
      }
    }

    case 'BuildingBuilt': {
      const what = event.level === 5 ? 'un albergo' : event.level === 1 ? 'una casa' : `${event.level} case`;
      return `${playerName(view, event.playerId)} costruisce ${what} su ${spaceName(theme, event.spaceIndex)}.`;
    }

    case 'BuildingSold': {
      const name = playerName(view, event.playerId);
      const space = spaceName(theme, event.spaceIndex);
      const what = event.level === 4 ? "l'albergo" : 'una casa';
      let left = '';
      if (event.level === 4) left = ' (restano 4 case)';
      else if (event.level > 0) left = ` (restano ${event.level} ${event.level === 1 ? 'casa' : 'case'})`;
      return `${name} vende ${what} su ${space}${left} e incassa ${money(event.refund, theme)}.`;
    }

    case 'PropertyMortgaged':
      return `${playerName(view, event.playerId)} ipoteca ${spaceName(theme, event.spaceIndex)} e incassa ${money(event.amount, theme)}.`;

    case 'PropertyUnmortgaged':
      return `${playerName(view, event.playerId)} estingue l'ipoteca su ${spaceName(theme, event.spaceIndex)} pagando ${money(event.cost, theme)}.`;

    case 'RepairsAssessed': {
      const name = playerName(view, event.playerId);
      const houses = `${event.houses} ${event.houses === 1 ? 'casa' : 'case'}`;
      const hotels = `${event.hotels} ${event.hotels === 1 ? 'albergo' : 'alberghi'}`;
      return `${name} paga ${money(event.amount, theme)} di riparazioni per ${houses} e ${hotels}.`;
    }

    case 'TradeProposed': {
      const from = playerName(view, event.fromPlayerId);
      const to = playerName(view, event.toPlayerId);
      return `${from} propone a ${to} uno scambio: dà ${describeBundle(event.give, theme)} e riceve ${describeBundle(event.receive, theme)}.`;
    }

    case 'TradeAccepted': {
      const from = playerName(view, event.fromPlayerId);
      const to = playerName(view, event.toPlayerId);
      return `${to} accetta lo scambio proposto da ${from}: affare fatto!`;
    }

    case 'TradeDeclined': {
      const from = playerName(view, event.fromPlayerId);
      const to = playerName(view, event.toPlayerId);
      return `${to} rifiuta lo scambio proposto da ${from}.`;
    }

    case 'TradeCancelled': {
      const from = playerName(view, event.fromPlayerId);
      const to = playerName(view, event.toPlayerId);
      return `${from} annulla la proposta di scambio fatta a ${to}.`;
    }

    case 'DebtStarted': {
      const debtor = playerName(view, event.debtorId);
      const reasons: Record<DebtReason, string> = {
        rent: ' di affitto',
        tax: ' di tasse',
        repairs: ' per le riparazioni',
        card: ' per una carta',
        jailFine: ' per la multa',
        other: '',
      };
      const suffix = reasons[event.reason] ?? '';
      return `${debtor} deve ${money(event.amount, theme)} ${aParty(view, event.creditorId)}${suffix}: raccolta fondi in corso.`;
    }

    case 'DebtPaid':
      return `${playerName(view, event.debtorId)} salda il debito di ${money(event.amount, theme)} ${conParty(view, event.creditorId)}.`;

    case 'Bankrupt': {
      const name = playerName(view, event.playerId);
      if (event.withdrawn) return `${name} ha lasciato la partita: le sue proprietà tornano alla banca.`;
      if (isPlayerParty(event.creditorId)) {
        return `${name} è in bancarotta: le sue proprietà passano a ${playerName(view, event.creditorId)}.`;
      }
      return `${name} è in bancarotta: le sue proprietà tornano alla banca.`;
    }

    case 'TurnEnded':
      return `${playerName(view, event.playerId)} chiude il turno; ora tocca a ${playerName(view, event.nextPlayerId)}.`;

    case 'TimeExpired':
      return 'Tempo scaduto: finito questo turno vince il patrimonio più alto.';

    case 'GameEnded': {
      const winner = playerName(view, event.winnerId);
      const first = Array.isArray(event.standings) ? event.standings[0] : undefined;
      if (first && first.playerId === event.winnerId && typeof first.netWorth === 'number') {
        return `${winner} vince la partita con ${money(first.netWorth, theme)} di patrimonio!`;
      }
      return `${winner} vince la partita!`;
    }

    default: {
      const type = (event as { type?: unknown }).type;
      return `Evento di gioco${typeof type === 'string' ? `: ${type}` : ''}.`;
    }
  }
}
