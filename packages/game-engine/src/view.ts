import type {
  GameEvent,
  GameState,
  GameView,
  PlayerId,
  PropertyState,
  Standing,
  Theme,
  TradeOffer,
} from '@monopoly/protocol';
import { cloneBundle, cloneEffect } from './internal';

/**
 * Patrimonio netto: cash + prezzi delle proprietà possedute + livello * houseCost delle strade.
 * Un'ipoteca è un prestito già incassato: il suo importo si sottrae, così ipotecare non arricchisce.
 */
export function netWorth(state: GameState, playerId: PlayerId, theme: Theme): number {
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return 0;
  let total = player.cash;
  for (const [key, prop] of Object.entries(state.properties)) {
    if (prop.owner !== playerId) continue;
    const index = Number(key);
    const space = theme.spaces[index];
    const deed = space?.deed;
    if (!deed) continue;
    total += deed.price - (prop.mortgaged ? deed.mortgage : 0);
    if (deed.kind === 'street') total += prop.houses * deed.houseCost;
  }
  return total;
}

/** Classifica: non falliti prima, poi netWorth decrescente, poi cash, poi ordine di seduta. */
export function computeStandings(state: GameState, theme: Theme): Standing[] {
  const rows = state.players.map((p) => ({
    playerId: p.id,
    cash: p.cash,
    netWorth: netWorth(state, p.id, theme),
    bankrupt: p.bankrupt,
    seat: p.seat,
  }));
  rows.sort((a, b) => {
    if (a.bankrupt !== b.bankrupt) return a.bankrupt ? 1 : -1;
    if (b.netWorth !== a.netWorth) return b.netWorth - a.netWorth;
    if (b.cash !== a.cash) return b.cash - a.cash;
    return a.seat - b.seat;
  });
  return rows.map((r) => ({ playerId: r.playerId, cash: r.cash, netWorth: r.netWorth }));
}

/**
 * Vista filtrata e sicura per un singolo giocatore.
 * Non contiene mai decks, rngState, resume o debtQueue; la carta pendente è
 * visibile in chiaro a tutti i viewer, incluso lo spettatore (null).
 */
export function viewFor(state: GameState, viewerId: PlayerId | null): GameView {
  const players = state.players.map((p) => ({
    ...p,
    jailCards: { chance: p.jailCards.chance, community: p.jailCards.community },
  }));

  const properties: Record<number, PropertyState> = {};
  for (const [key, prop] of Object.entries(state.properties)) {
    properties[Number(key)] = { owner: prop.owner, houses: prop.houses, mortgaged: prop.mortgaged };
  }

  const trades: TradeOffer[] = state.trades.map((t) => ({
    id: t.id,
    fromPlayerId: t.fromPlayerId,
    toPlayerId: t.toPlayerId,
    give: cloneBundle(t.give),
    receive: cloneBundle(t.receive),
  }));

  let pendingCard: GameView['pendingCard'] = null;
  if (state.pendingCard) {
    const pc = state.pendingCard;
    pendingCard = {
      playerId: pc.playerId,
      deck: pc.deck,
      cardId: pc.cardId,
      text: pc.text,
      effect: cloneEffect(pc.effect),
    };
  }

  return {
    gameId: state.gameId,
    themeId: state.themeId,
    options: { ...state.options },
    players,
    properties,
    phase: state.phase,
    activePlayerId: state.activePlayerId,
    turnNumber: state.turnNumber,
    doublesCount: state.doublesCount,
    lastRoll: state.lastRoll
      ? { dice: [state.lastRoll.dice[0], state.lastRoll.dice[1]], total: state.lastRoll.total, doubles: state.lastRoll.doubles }
      : null,
    rollAgain: state.rollAgain,
    pendingPurchase: state.pendingPurchase ? { ...state.pendingPurchase } : null,
    auction: state.auction
      ? {
          spaceIndex: state.auction.spaceIndex,
          highestBid: state.auction.highestBid,
          highestBidder: state.auction.highestBidder,
          activeBidders: [...state.auction.activeBidders],
          passed: [...state.auction.passed],
          minBid: state.auction.minBid,
        }
      : null,
    pendingCard,
    debt: state.debt ? { ...state.debt } : null,
    trades,
    pot: state.pot,
    buildings: { houses: state.buildings.houses, hotels: state.buildings.hotels },
    winnerId: state.winnerId,
    seq: state.seq,
    ...(state.finalTurn ? { finalTurn: true } : {}),
    ...(state.phase === 'game_over' && state.stats ? { stats: structuredClone(state.stats) } : {}),
  };
}

/** Restituisce una copia dell'array con tutti gli eventi, inclusi i CardRevealed. */
export function filterEventsForViewer(events: GameEvent[], _viewerId: PlayerId | null): GameEvent[] {
  return [...events];
}
