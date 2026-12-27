import type { ColorGroupId, GameCommand, GameState, PlayerId, PlayerState, Theme, TradeBundle } from '@monopoly/protocol';
import { applyCommand } from './engine';

/** Contanti che il bot preferisce non toccare per comprare e offrire. */
const BUY_RESERVE = 60;
/** Riserva più alta prima di costruire, riscattare ipoteche o proporre scambi. */
const INVEST_RESERVE = 220;

export interface BotOptions {
  /** false = in questo turno ha già proposto uno scambio. */
  canPropose?: boolean;
}

/**
 * Prossima mossa di un giocatore controllato dal computer, o null se non tocca a lui.
 * Usa solo informazioni pubbliche: mai l'ordine dei mazzi o il generatore dei dadi.
 * Ogni comando restituito è già stato provato sul motore, quindi è sempre valido.
 */
export function chooseBotCommand(
  state: GameState,
  playerId: PlayerId,
  theme: Theme,
  options: BotOptions = {},
): GameCommand | null {
  const me = state.players.find((p) => p.id === playerId);
  if (!me || me.bankrupt || state.phase === 'game_over') return null;

  for (const command of candidates(state, me, theme, options)) {
    if (applyCommand(state, playerId, command, theme).ok) return command;
  }
  return null;
}

/** Mosse in ordine di preferenza. */
function* candidates(state: GameState, me: PlayerState, theme: Theme, options: BotOptions): Generator<GameCommand> {
  const myTurn = state.activePlayerId === me.id;

  switch (state.phase) {
    case 'pending_debt':
      if (state.debt?.debtorId === me.id) {
        yield { type: 'PAY_DEBT' };
        yield* raiseCash(state, me, theme);
        yield { type: 'DECLARE_BANKRUPTCY' };
        return;
      }
      break;
    case 'auction':
      yield* bid(state, me, theme);
      return;
    case 'pending_card':
      if (state.pendingCard?.playerId === me.id) yield { type: 'RESOLVE_CARD' };
      return;
    default:
  }

  for (const trade of state.trades) {
    if (trade.toPlayerId !== me.id) continue;
    if (acceptsTrade(state, me.id, trade.fromPlayerId, trade.give, trade.receive, theme)) {
      yield { type: 'RESPOND_TRADE', tradeId: trade.id, accept: true };
    }
    yield { type: 'RESPOND_TRADE', tradeId: trade.id, accept: false };
  }
  if (!myTurn) return;

  if (state.phase === 'pending_purchase' && state.pendingPurchase) {
    const { price, spaceIndex } = state.pendingPurchase;
    const left = me.cash - price;
    if (left >= BUY_RESERVE || valueFor(state, me.id, spaceIndex, theme) > price * 1.2) yield { type: 'BUY_PROPERTY' };
    yield { type: 'DECLINE_PROPERTY' };
  } else if (state.phase === 'awaiting_roll') {
    // A inizio partita conviene uscire subito; quando il tabellone è pieno la prigione è un riparo.
    const free = Object.values(state.properties).filter((p) => p.owner === null).length;
    if (me.inJail && free > 6) {
      yield { type: 'USE_JAIL_CARD' };
      if (me.cash > INVEST_RESERVE) yield { type: 'PAY_JAIL_FINE' };
    }
    yield { type: 'ROLL_DICE' };
  } else if (state.phase === 'awaiting_end_turn') {
    yield* invest(state, me, theme);
    if (options.canPropose) {
      for (const own of state.trades) {
        if (own.fromPlayerId === me.id) yield { type: 'CANCEL_TRADE', tradeId: own.id };
      }
      yield* proposals(state, me, theme);
    }
    yield { type: 'END_TURN' };
  }
}

function groupSpaces(theme: Theme, group: ColorGroupId | undefined): number[] {
  return theme.spaces.filter((s) => s.type === 'street' && s.group === group).map((s) => s.index);
}

/** Quanto vale una proprietà per un giocatore, contando i gruppi che completa o che nega agli altri. */
function valueFor(state: GameState, playerId: PlayerId, index: number, theme: Theme): number {
  const space = theme.spaces[index];
  const deed = space?.deed;
  if (!space || !deed) return 0;
  const base = deed.price - (state.properties[index]?.mortgaged ? deed.mortgage : 0);
  if (space.type !== 'street') {
    const owned = theme.spaces.filter(
      (s) => s.type === space.type && s.index !== index && state.properties[s.index]?.owner === playerId,
    ).length;
    return base * (space.type === 'station' ? 1 + 0.15 * owned : 0.9 + 0.2 * owned);
  }
  const others = groupSpaces(theme, space.group).filter((i) => i !== index);
  const owners = others.map((i) => state.properties[i]?.owner ?? null);
  if (owners.every((o) => o === playerId)) return base * 1.9;
  if (owners[0] && owners.every((o) => o === owners[0])) return base * 1.4;
  return base * (owners.includes(playerId) ? 1.3 : 1);
}

function* bid(state: GameState, me: PlayerState, theme: Theme): Generator<GameCommand> {
  const auction = state.auction;
  if (!auction || auction.highestBidder === me.id || !auction.activeBidders.includes(me.id)) return;
  const limit = Math.floor(Math.min(valueFor(state, me.id, auction.spaceIndex, theme), me.cash - BUY_RESERVE));
  if (limit >= auction.minBid) {
    // Rilanci a metà strada dal proprio massimo: poche offerte e asta breve.
    yield { type: 'PLACE_BID', amount: Math.max(auction.minBid, Math.floor((auction.minBid + limit) / 2)) };
  }
  yield { type: 'PASS_BID' };
}

function* raiseCash(state: GameState, me: PlayerState, theme: Theme): Generator<GameCommand> {
  const mine = theme.spaces.filter((s) => s.deed && state.properties[s.index]?.owner === me.id);
  const ownsGroup = (group: ColorGroupId | undefined) =>
    groupSpaces(theme, group).every((i) => state.properties[i]?.owner === me.id);
  // Prima le ipoteche sulle proprietà sciolte, poi gli edifici, infine i monopoli.
  const byPrice = [...mine].sort((a, b) => a.deed!.price - b.deed!.price);
  for (const s of byPrice) {
    if (s.type !== 'street' || !ownsGroup(s.group)) yield { type: 'MORTGAGE_PROPERTY', spaceIndex: s.index };
  }
  for (const s of [...byPrice].sort((a, b) => state.properties[b.index]!.houses - state.properties[a.index]!.houses)) {
    if (state.properties[s.index]!.houses > 0) yield { type: 'SELL_HOUSE', spaceIndex: s.index };
  }
  for (const s of byPrice) yield { type: 'MORTGAGE_PROPERTY', spaceIndex: s.index };
}

function* invest(state: GameState, me: PlayerState, theme: Theme): Generator<GameCommand> {
  const mine = theme.spaces.filter((s) => s.deed && state.properties[s.index]?.owner === me.id);
  const streets = mine
    .filter((s) => s.deed!.kind === 'street' && state.properties[s.index]!.houses < 5)
    // Prima le tre case ovunque (il salto d'affitto più grande), dalle strade più care.
    .sort((a, b) => state.properties[a.index]!.houses - state.properties[b.index]!.houses || b.index - a.index);
  for (const s of streets) {
    if (s.deed!.kind === 'street' && me.cash - s.deed!.houseCost >= INVEST_RESERVE) {
      yield { type: 'BUILD_HOUSE', spaceIndex: s.index };
    }
  }
  for (const s of mine) {
    if (state.properties[s.index]!.mortgaged && me.cash - s.deed!.mortgage * 1.1 >= INVEST_RESERVE * 2) {
      yield { type: 'UNMORTGAGE_PROPERTY', spaceIndex: s.index };
    }
  }
}

/** Il giocatore avrebbe l'intero gruppo di `index` dopo aver ricevuto `gained`? */
function completesGroup(state: GameState, playerId: PlayerId, index: number, gained: number[], theme: Theme): boolean {
  const space = theme.spaces[index];
  if (space?.type !== 'street') return false;
  return groupSpaces(theme, space.group).every((i) => gained.includes(i) || state.properties[i]?.owner === playerId);
}

/** `incoming` è ciò che il bot riceve, `outgoing` ciò che cede. */
function acceptsTrade(
  state: GameState,
  botId: PlayerId,
  otherId: PlayerId,
  incoming: TradeBundle,
  outgoing: TradeBundle,
  theme: Theme,
): boolean {
  const worth = (bundle: TradeBundle, forId: PlayerId) =>
    bundle.cash +
    bundle.jailCards * 40 +
    bundle.propertyIds.reduce((sum, i) => {
      const complete = completesGroup(state, forId, i, bundle.propertyIds, theme);
      return sum + (complete ? theme.spaces[i]!.deed!.price * 1.9 : valueFor(state, forId, i, theme));
    }, 0);
  const gain = worth(incoming, botId);
  // Cedere una proprietà costa almeno quanto vale per chi la riceve: niente monopoli regalati.
  const cost = Math.max(worth(outgoing, botId), worth(outgoing, otherId));
  const me = state.players.find((p) => p.id === botId)!;
  return gain >= cost * 1.05 && me.cash - outgoing.cash >= BUY_RESERVE;
}

function* proposals(state: GameState, me: PlayerState, theme: Theme): Generator<GameCommand> {
  const groups = new Set(theme.spaces.filter((s) => s.type === 'street').map((s) => s.group));
  /** Unica strada che manca a `playerId` per completare un gruppo, con il suo proprietario. */
  const missing = (playerId: PlayerId) =>
    [...groups].flatMap((group) => {
      const lacking = groupSpaces(theme, group).filter((i) => state.properties[i]?.owner !== playerId);
      const owner = lacking.length === 1 ? state.properties[lacking[0]!]?.owner : null;
      return owner ? [{ index: lacking[0]!, owner }] : [];
    });

  for (const want of missing(me.id)) {
    const price = theme.spaces[want.index]!.deed!.price;
    // Meglio uno scambio che completa un gruppo a entrambi.
    const swap = missing(want.owner).find((m) => m.owner === me.id);
    const cash = swap ? Math.max(0, price - theme.spaces[swap.index]!.deed!.price) : Math.ceil((price * 2) / 10) * 10;
    if (me.cash - cash < BUY_RESERVE) continue;
    yield {
      type: 'PROPOSE_TRADE',
      toPlayerId: want.owner,
      give: { cash, propertyIds: swap ? [swap.index] : [], jailCards: 0 },
      receive: { cash: 0, propertyIds: [want.index], jailCards: 0 },
    };
  }
}
