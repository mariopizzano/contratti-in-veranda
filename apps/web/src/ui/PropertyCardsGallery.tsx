import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Banknote,
  Building2,
  Check,
  ChevronRight,
  Crown,
  Eye,
  Filter,
  Hammer,
  Home,
  Info,
  Landmark,
  Layers,
  LoaderCircle,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react';
import {
  COLOR_GROUP_IDS,
  type ColorGroupId,
  type GameView,
  type PropertyState,
  type Theme,
  type ThemeSpace,
} from '@monopoly/protocol';
import { currentThemeId, useGameStore } from '../store/gameStore';
import { BuildPlanner } from './BuildPlanner';
import { DeedCardView } from './DeedCardView';
import { ErrorBanner } from './Feedback';
import { TokenGlyph } from './tokens';
import {
  currencyOf,
  currentRentInfo,
  formatMoney,
  getThemeSafe,
  groupColor,
  groupName,
  groupOwnership,
  groupStatusLabel,
  playerNetWorth,
  propertyActionPlan,
  spaceKindLabel,
  spaceName,
  unmortgageCost,
  type PropertyActionKind,
  type RentInfo,
} from './theme';
import './styles/gallery.css';

export interface PropertyCardsGalleryProps {
  onClose: () => void;
}

type GalleryFilter = 'all' | 'monopoly' | 'incomplete' | 'mortgaged';
type GallerySort = 'color' | 'value' | 'rent';

const FILTER_OPTIONS: ReadonlyArray<{ value: GalleryFilter; label: string }> = [
  { value: 'all', label: 'Tutte' },
  { value: 'monopoly', label: 'Monopoli' },
  { value: 'incomplete', label: 'Da completare' },
  { value: 'mortgaged', label: 'Ipotecate' },
];

/* -------------------------------------------------------------------------- */
/*                              Raggruppamento                               */
/* -------------------------------------------------------------------------- */

function galleryRank(theme: Theme, index: number): number {
  const space = theme.spaces?.[index];
  if (space?.type === 'street' && space.group) {
    const pos = COLOR_GROUP_IDS.indexOf(space.group);
    return pos >= 0 ? pos : COLOR_GROUP_IDS.length + 3;
  }
  if (space?.type === 'station') return COLOR_GROUP_IDS.length;
  if (space?.type === 'utility') return COLOR_GROUP_IDS.length + 1;
  return COLOR_GROUP_IDS.length + 2;
}

function ownedDeedIndices(game: GameView, theme: Theme, playerId: string): number[] {
  const out: number[] = [];
  if (!playerId) return out;
  for (const space of theme.spaces ?? []) {
    if (!space?.deed) continue;
    const prop = game.properties?.[space.index];
    if (prop && prop.owner === playerId) out.push(space.index);
  }
  return out.sort((a, b) => galleryRank(theme, a) - galleryRank(theme, b) || a - b);
}

interface DeedGroupSection {
  key: string;
  title: string;
  /** Gruppo colore, solo per le strade. */
  group: ColorGroupId | null;
  color: string | null;
  indices: number[];
  owned: number;
  total: number;
}

function sortValueOf(game: GameView, theme: Theme, index: number, sort: GallerySort): number {
  const deed = theme.spaces?.[index]?.deed;
  if (sort === 'value') return deed?.price ?? 0;
  if (sort === 'rent') {
    const rent = currentRentInfo(game, theme, index);
    return rent.amount ?? 0;
  }
  return index;
}

function buildSections(
  theme: Theme,
  game: GameView,
  indices: number[],
  sort: GallerySort,
): DeedGroupSection[] {
  const byKey = new Map<string, DeedGroupSection>();
  const sortedInput = [...indices].sort(
    (a, b) => galleryRank(theme, a) - galleryRank(theme, b) || a - b,
  );

  for (const index of sortedInput) {
    const space = theme.spaces?.[index];
    if (!space) continue;
    let key: string;
    let title: string;
    let color: string | null = null;
    let total = 1;
    if (space.type === 'street' && space.group) {
      key = `group:${space.group}`;
      title = groupName(theme, space.group);
      color = groupColor(theme, space.group);
      total = (theme.spaces ?? []).filter((s) => s.type === 'street' && s.group === space.group).length;
    } else if (space.type === 'station') {
      key = 'stations';
      title = 'Stazioni';
      color = '#c8a45a';
      total = (theme.spaces ?? []).filter((s) => s.type === 'station').length;
    } else if (space.type === 'utility') {
      key = 'utilities';
      title = 'Società';
      color = '#9ab3a4';
      total = (theme.spaces ?? []).filter((s) => s.type === 'utility').length;
    } else {
      key = 'other';
      title = 'Altre proprietà';
    }
    let section = byKey.get(key);
    if (!section) {
      section = {
        key,
        title,
        group: space.type === 'street' ? (space.group ?? null) : null,
        color,
        indices: [],
        owned: 0,
        total,
      };
      byKey.set(key, section);
    }
    section.indices.push(index);
    section.owned += 1;
  }

  const sections = Array.from(byKey.values());
  for (const section of sections) {
    section.indices.sort((a, b) => {
      if (sort === 'color') return a - b;
      return sortValueOf(game, theme, b, sort) - sortValueOf(game, theme, a, sort) || a - b;
    });
  }

  if (sort !== 'color') {
    const firstRank = (s: DeedGroupSection) => galleryRank(theme, s.indices[0] ?? 0);
    sections.sort((a, b) => {
      const bestA = Math.max(...a.indices.map((i) => sortValueOf(game, theme, i, sort)));
      const bestB = Math.max(...b.indices.map((i) => sortValueOf(game, theme, i, sort)));
      return bestB - bestA || firstRank(a) - firstRank(b);
    });
  }
  return sections;
}

function matchesFilter(
  game: GameView,
  theme: Theme,
  index: number,
  playerId: string,
  filter: GalleryFilter,
): boolean {
  if (filter === 'all') return true;
  const prop = game.properties?.[index];
  if (!prop) return false;
  if (filter === 'mortgaged') return prop.mortgaged === true;
  const space = theme.spaces?.[index];
  if (space?.type !== 'street' || !space.group) return false;
  const ownership = groupOwnership(game, theme, index, playerId);
  if (filter === 'monopoly') return ownership.complete;
  return !ownership.complete;
}

/* -------------------------------------------------------------------------- */
/*                                  Etichette                                 */
/* -------------------------------------------------------------------------- */

function buildingsLabel(level: number): string {
  if (level >= 5) return 'Albergo';
  if (level <= 0) return 'Terreno';
  return level === 1 ? '1 casa' : `${level} case`;
}

function propertyBadgeLabel(space: ThemeSpace, houses: number): string {
  if (space.type === 'street') return buildingsLabel(houses);
  if (space.type === 'station') return houses > 0 ? buildingsLabel(houses) : 'Stazione';
  return houses > 0 ? buildingsLabel(houses) : 'Società';
}

function rentValueText(rent: RentInfo, currency: string): string {
  return rent.amount === null ? rent.text : formatMoney(rent.amount, currency);
}

interface GroupSummary {
  ownedCount: number;
  total: number;
  complete: boolean;
  shortLabel: string;
  kindLabel: string;
}

function groupSummaryFor(
  game: GameView,
  theme: Theme,
  space: ThemeSpace,
  playerId: string,
): GroupSummary {
  if (space.type === 'street' && space.group) {
    const ownership = groupOwnership(game, theme, space.index, playerId);
    return {
      ownedCount: ownership.ownedCount,
      total: ownership.total,
      complete: ownership.complete,
      shortLabel: ownership.complete
        ? 'Monopolio'
        : ownership.total > 0
          ? `${ownership.ownedCount}/${ownership.total}`
          : 'Gruppo',
      kindLabel: `Gruppo ${ownership.ownedCount}/${ownership.total}`,
    };
  }
  const type = space.type === 'station' ? 'station' : 'utility';
  const all = (theme.spaces ?? []).filter((s) => s.type === type);
  const ownedCount = all.filter((s) => game.properties?.[s.index]?.owner === playerId).length;
  const total = all.length;
  const noun = type === 'station' ? 'Stazioni' : 'Società';
  return {
    ownedCount,
    total,
    complete: total > 0 && ownedCount === total,
    shortLabel: `${ownedCount}/${total}`,
    kindLabel: `${noun} ${ownedCount}/${total}`,
  };
}

/* -------------------------------------------------------------------------- */
/*                              Tile carta contratto                         */
/* -------------------------------------------------------------------------- */

interface DeedTileProps {
  theme: Theme;
  game: GameView;
  space: ThemeSpace;
  prop: PropertyState | undefined;
  playerId: string;
  accentColor?: string;
  ownerName?: string;
  onOpen: () => void;
}

function DeedTile({
  theme,
  game,
  space,
  prop,
  playerId,
  accentColor,
  ownerName,
  onOpen,
}: DeedTileProps) {
  const currency = currencyOf(theme);
  const status = groupStatusLabel(game, theme, space.index, playerId);
  const summary = groupSummaryFor(game, theme, space, playerId);
  const rent = currentRentInfo(game, theme, space.index);
  const houses = prop?.houses ?? 0;
  const mortgaged = prop?.mortgaged ?? false;
  const rentText = rentValueText(rent, currency);
  const goldComplete = summary.complete && !accentColor && space.type === 'street';
  const progressPct = summary.total > 0 ? Math.round((summary.ownedCount / summary.total) * 100) : 0;
  const statusBadge = mortgaged ? (
    <span className="deed-tile__status is-mortgaged">Ipotecata</span>
  ) : goldComplete || (summary.complete && space.type === 'street') ? (
    <span className="deed-tile__status is-gold">
      <Crown size={11} aria-hidden="true" /> Monopolio
    </span>
  ) : (
    <span className="deed-tile__status is-neutral">{summary.shortLabel}</span>
  );

  const aria = [
    space.name,
    ownerName ? `di ${ownerName}` : null,
    spaceKindLabel(theme, space),
    propertyBadgeLabel(space, houses),
    mortgaged ? 'ipotecata' : null,
    status.complete ? 'monopolio, gruppo completo' : status.text || null,
    `affitto ${rentText}`,
    'apri dettaglio',
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <button
      type="button"
      data-deed-index={space.index}
      className={`deed-tile${accentColor ? ' deed-tile--other' : ''}${goldComplete ? ' is-complete' : ''}${
        mortgaged ? ' is-mortgaged' : ''
      }`}
      style={
        {
          '--player-color': accentColor ?? undefined,
          '--group-color': space.group ? groupColor(theme, space.group) : '#c8a45a',
        } as CSSProperties
      }
      onClick={onOpen}
      aria-label={aria}
    >
      <span className="deed-tile__card-wrap">
        <DeedCardView
          theme={theme}
          space={space}
          houses={houses}
          mortgaged={mortgaged}
          complete={goldComplete}
          accentColor={accentColor}
          size="md"
          className="deed-tile__card"
          imageAlt=""
        />
      </span>
      <span className="deed-tile__footer">
        <span className="deed-tile__heading">
          <span className="deed-tile__name">{space.name}</span>
          {accentColor && ownerName ? (
            <span className="deed-tile__owner">{ownerName}</span>
          ) : null}
        </span>
        <span className="deed-tile__badges">
          <span className="deed-tile__badge">
            {houses >= 5 ? <Building2 size={11} aria-hidden="true" /> : <Home size={11} aria-hidden="true" />}
            {propertyBadgeLabel(space, houses)}
          </span>
          {statusBadge}
        </span>
        <span className="deed-tile__meta-row">
          <span className="deed-tile__rent-pill">
            Affitto <strong>{rentText}</strong>
          </span>
          <span className="deed-tile__progress-text">{summary.kindLabel}</span>
        </span>
        <span className="deed-tile__progress" aria-hidden="true">
          <span style={{ width: `${progressPct}%` }} />
        </span>
      </span>
    </button>
  );
}

function MiniDeedTile({
  theme,
  game,
  space,
  prop,
  playerId,
  ownerName,
  accentColor,
  onOpen,
}: Omit<DeedTileProps, 'small'>) {
  const currency = currencyOf(theme);
  const houses = prop?.houses ?? 0;
  const mortgaged = prop?.mortgaged ?? false;
  const rent = currentRentInfo(game, theme, space.index);
  const rentText = rentValueText(rent, currency);
  return (
    <button
      type="button"
      data-deed-index={space.index}
      className={`mini-deed${mortgaged ? ' is-mortgaged' : ''}`}
      style={{ '--player-color': accentColor } as CSSProperties}
      onClick={onOpen}
      aria-label={`${space.name}, di ${ownerName}, ${propertyBadgeLabel(space, houses)}, affitto ${rentText}${
        mortgaged ? ', ipotecata' : ''
      }. Apri dettaglio`}
    >
      <DeedCardView
        theme={theme}
        space={space}
        houses={houses}
        mortgaged={mortgaged}
        size="sm"
        imageAlt=""
      />
      <span className="mini-deed__meta">
        <span>{propertyBadgeLabel(space, houses)}</span>
        <strong>{rentText}</strong>
      </span>
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/*                                  Focus                                     */
/* -------------------------------------------------------------------------- */

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function focusableIn(scope: HTMLElement): HTMLElement[] {
  return Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.closest('[inert]') && el.getAttribute('aria-hidden') !== 'true',
  );
}

/* -------------------------------------------------------------------------- */
/*                            PropertyCardsGallery                            */
/* -------------------------------------------------------------------------- */

/**
 * Galleria a schermo pieno "Le mie proprietà": griglia editoriale per colore,
 * filtri/ordinamento live e dettaglio integrato a due colonne nella stessa vista
 * (nessuna modale sovrapposta al tavolo).
 */
export function PropertyCardsGallery({ onClose }: PropertyCardsGalleryProps) {
  const game = useGameStore((s) => s.game);
  const myId = useGameStore((s) => s.myId);
  const themeId = useGameStore((s) => currentThemeId(s));
  const roomCode = useGameStore((s) => s.room?.code ?? null);
  const sendCommand = useGameStore((s) => s.sendCommand);
  const clearError = useGameStore((s) => s.clearError);
  const presentationBusy = useGameStore((s) => s.presentation.busy);
  const reducedMotion = useGameStore((s) => s.reducedMotion);
  const theme = getThemeSafe(themeId);
  const currency = currencyOf(theme);

  const [filter, setFilter] = useState<GalleryFilter>('all');
  const [sort, setSort] = useState<GallerySort>('color');
  const [detailIndex, setDetailIndex] = useState<number | null>(null);
  const [buildGroup, setBuildGroup] = useState<ColorGroupId | null>(null);
  const [confirmMortgage, setConfirmMortgage] = useState(false);
  const [pendingAction, setPendingAction] = useState<PropertyActionKind | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [cardExpanded, setCardExpanded] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const detailTitleRef = useRef<HTMLHeadingElement>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const restoreIndexRef = useRef<number | null>(null);

  const me = game?.players.find((p) => p.id === myId) ?? null;

  const myProperties = useMemo(
    () => (game ? ownedDeedIndices(game, theme, myId) : []),
    [game, theme, myId],
  );

  const filteredMyProperties = useMemo(() => {
    if (!game) return [];
    return myProperties.filter((index) => matchesFilter(game, theme, index, myId, filter));
  }, [game, theme, myProperties, myId, filter]);

  const mySections = useMemo(
    () => (game ? buildSections(theme, game, filteredMyProperties, sort) : []),
    [theme, game, filteredMyProperties, sort],
  );

  const otherPlayers = useMemo(() => {
    if (!game) return [];
    return [...(game.players ?? [])]
      .filter((p) => p.id !== myId)
      .sort((a, b) => a.seat - b.seat)
      .map((player) => ({ player, indices: ownedDeedIndices(game, theme, player.id) }))
      .filter((entry) => entry.indices.length > 0);
  }, [game, theme, myId]);

  const detailSpace = detailIndex !== null ? theme.spaces?.[detailIndex] : undefined;
  const detailOpen = detailIndex !== null && Boolean(game && detailSpace?.deed);

  const closeDetail = useCallback(() => {
    if (detailIndex !== null) restoreIndexRef.current = detailIndex;
    setDetailIndex(null);
    setConfirmMortgage(false);
    setActionError(null);
    clearError();
  }, [clearError, detailIndex]);

  const openDetail = useCallback(
    (index: number) => {
      restoreIndexRef.current = index;
      setDetailIndex(index);
      setConfirmMortgage(false);
      setActionError(null);
      setCardExpanded(false);
      clearError();
      rootRef.current?.scrollTo({ top: 0, behavior: 'auto' });
    },
    [clearError],
  );

  const openBuild = useCallback((group: ColorGroupId) => {
    restoreIndexRef.current = null;
    setBuildGroup(group);
    clearError();
    rootRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  }, [clearError]);

  const closeBuild = useCallback(() => {
    setBuildGroup(null);
    clearError();
    // Il pulsante del gruppo torna nel DOM al render successivo.
    window.setTimeout(() => {
      const trigger = rootRef.current?.querySelector<HTMLElement>(`[data-build-group="${buildGroup}"]`);
      trigger?.scrollIntoView({ block: 'center' });
      (trigger ?? rootRef.current)?.focus({ preventScroll: true });
    }, 0);
  }, [buildGroup, clearError]);

  const resetFilters = useCallback(() => {
    setFilter('all');
    setSort('color');
  }, []);

  const runCommand = useCallback(
    async (kind: PropertyActionKind, spaceIndex: number) => {
      const command =
        kind === 'build'
          ? ({ type: 'BUILD_HOUSE', spaceIndex } as const)
          : kind === 'sell'
            ? ({ type: 'SELL_HOUSE', spaceIndex } as const)
            : kind === 'mortgage'
              ? ({ type: 'MORTGAGE_PROPERTY', spaceIndex } as const)
              : ({ type: 'UNMORTGAGE_PROPERTY', spaceIndex } as const);
      setActionError(null);
      setPendingAction(kind);
      clearError();
      try {
        const ack = await sendCommand(command);
        if (!ack.ok) {
          setActionError(ack.message || 'Azione non disponibile.');
        } else if (kind === 'mortgage') {
          setConfirmMortgage(false);
        }
      } catch {
        setActionError('Azione non disponibile: riprova.');
      } finally {
        setPendingAction(null);
      }
    },
    [sendCommand, clearError],
  );

  /* ------------------------- focus, Esc e ripristino ------------------------ */

  const stateRef = useRef({ buildOpen: false, detailOpen: false, confirmOpen: false });
  stateRef.current = {
    buildOpen: buildGroup !== null,
    detailOpen,
    confirmOpen: confirmMortgage && detailOpen,
  };
  const handlersRef = useRef({ onClose, closeDetail, closeBuild });
  handlersRef.current = { onClose, closeDetail, closeBuild };

  useEffect(() => {
    const root = rootRef.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    root?.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        const current = stateRef.current;
        if (current.buildOpen) {
          handlersRef.current.closeBuild();
        } else if (current.detailOpen) {
          if (current.confirmOpen) setConfirmMortgage(false);
          else handlersRef.current.closeDetail();
        } else {
          handlersRef.current.onClose();
        }
        return;
      }
      if (event.key !== 'Tab' || !root) return;
      const focusables = focusableIn(root);
      if (focusables.length === 0) {
        event.preventDefault();
        root.focus({ preventScroll: true });
        return;
      }
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement;
      const outside = !root.contains(active);
      if (event.shiftKey) {
        if (active === first || active === root || outside) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (active === last || active === root || outside) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (previous && previous !== document.body && document.contains(previous)) {
        previous.focus({ preventScroll: true });
      } else {
        const trigger = document.querySelector<HTMLElement>('.hud-action[aria-label="Le mie proprietà"]');
        trigger?.focus({ preventScroll: true });
      }
    };
  }, []);

  // Focus sul titolo all'apertura/cambio carta; al ritorno ripristina la carta d'origine.
  useEffect(() => {
    if (detailOpen) {
      const timer = window.setTimeout(() => {
        detailTitleRef.current?.focus({ preventScroll: true });
      }, 0);
      return () => window.clearTimeout(timer);
    }
    const restoreIndex = restoreIndexRef.current;
    if (restoreIndex !== null) {
      const timer = window.setTimeout(() => {
        const card = rootRef.current?.querySelector<HTMLElement>(`[data-deed-index="${restoreIndex}"]`);
        (card ?? rootRef.current)?.focus({ preventScroll: true });
      }, 0);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [detailOpen, detailIndex]);

  useEffect(() => {
    if (!confirmMortgage) return undefined;
    const timer = window.setTimeout(() => {
      confirmRef.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    }, 40);
    return () => window.clearTimeout(timer);
  }, [confirmMortgage]);

  /* -------------------------------- dettaglio ------------------------------- */

  let detailView: ReactNode = null;
  if (detailOpen && detailIndex !== null && game && detailSpace && detailSpace.deed) {
    const space = detailSpace;
    const prop = game.properties?.[detailIndex];
    const ownerId = prop?.owner ?? null;
    const owner = ownerId ? game.players.find((p) => p.id === ownerId) ?? null : null;
    const isMine = ownerId === myId;
    const referencePlayerId = ownerId ?? myId;
    const houses = prop?.houses ?? 0;
    const level = Math.min(Math.max(houses, 0), 5);
    const mortgaged = prop?.mortgaged === true;
    const deed = detailSpace.deed;
    const isStreet = space.type === 'street' && deed.kind === 'street';
    const rent = currentRentInfo(game, theme, detailIndex);
    const plan = propertyActionPlan(game, theme, detailIndex, myId);
    const statusForOwner = groupStatusLabel(game, theme, detailIndex, referencePlayerId);
    const ownership = groupOwnership(game, theme, detailIndex, referencePlayerId);
    const groupLabelText = space.group ? groupName(theme, space.group) : spaceKindLabel(theme, space);
    const groupStreets = isStreet
      ? (theme.spaces ?? [])
          .filter((s) => s.type === 'street' && s.group === space.group)
          .sort((a, b) => a.index - b.index)
      : [];
    const redeemValue = unmortgageCost(deed.mortgage);
    const mortgageExplanation = `Ricevi subito ${formatMoney(deed.mortgage, currency)}. Nessun affitto finché non la riscatti pagando ${formatMoney(
      redeemValue,
      currency,
    )} (capitale + 10%).`;
    const busyReason = presentationBusy
      ? 'Attendi la fine dell’animazione o della raccolta in corso.'
      : null;
    const showMortgageConfirm = confirmMortgage && plan.mortgage.enabled && !presentationBusy;

    const actionCards: Array<{
      kind: PropertyActionKind;
      state: typeof plan.build;
      icon: ReactNode;
      pricePrefix: string;
      description: string;
      alwaysNote?: string;
      variant: 'primary' | 'secondary' | 'accent';
    }> = [
      {
        kind: 'build',
        state: plan.build,
        icon: <Hammer size={19} aria-hidden="true" />,
        pricePrefix: '',
        description: plan.variant
          ? 'Costruisci sulle tue strade con edificazione uniforme.'
          : 'Aggiunge un edificio con costruzione uniforme nel gruppo.',
        variant: 'primary',
      },
      {
        kind: 'sell',
        state: plan.sell,
        icon: <Banknote size={19} aria-hidden="true" />,
        pricePrefix: '+',
        description:
          level >= 5
            ? 'Vendi l’albergo: restano 4 case e incassi metà del costo.'
            : 'Incassi metà del costo di costruzione.',
        variant: 'secondary',
      },
      {
        kind: 'mortgage',
        state: plan.mortgage,
        icon: <Landmark size={19} aria-hidden="true" />,
        pricePrefix: '+',
        description: 'Ottieni liquidità immediata dalla banca.',
        alwaysNote: mortgageExplanation,
        variant: 'secondary',
      },
      {
        kind: 'unmortgage',
        state: plan.unmortgage,
        icon: <RotateCcw size={19} aria-hidden="true" />,
        pricePrefix: '',
        description: 'Paghi capitale + 10% e torni a incassare affitti.',
        variant: 'primary',
      },
    ];

    const renderGroupStreetsBox = (extraClass: string) =>
      groupStreets.length > 0 ? (
        <div className={`gallery-group-box ${extraClass}`.trim()}>
          <p className="gallery-group-box__title">
            <Layers size={13} aria-hidden="true" /> Gruppo «{groupLabelText}»
          </p>
          <ul className="gallery-street-list">
            {groupStreets.map((street) => {
              const streetProp = game.properties?.[street.index];
              const streetOwner = streetProp?.owner
                ? game.players.find((p) => p.id === streetProp.owner) ?? null
                : null;
              const streetHouses = streetProp?.houses ?? 0;
              const isCurrent = street.index === detailIndex;
              const bits: string[] = [];
              if (!streetOwner) bits.push('libera');
              else if (streetOwner.id === myId) bits.push('tua');
              else bits.push(`di ${streetOwner.name}`);
              if (streetHouses > 0) bits.push(propertyBadgeLabel(street, streetHouses).toLowerCase());
              if (streetProp?.mortgaged) bits.push('ipotecata');
              return (
                <li key={street.index}>
                  <button
                    type="button"
                    className={`gallery-street${isCurrent ? ' is-current' : ''}`}
                    aria-current={isCurrent ? 'true' : undefined}
                    onClick={() => {
                      if (!isCurrent) openDetail(street.index);
                    }}
                  >
                    <span
                      className="gallery-street__dot"
                      style={{ background: streetOwner?.color ?? 'rgba(226, 195, 132, 0.3)' }}
                      aria-hidden="true"
                    />
                    <span className="gallery-street__name">{street.name}</span>
                    <span className="gallery-street__state">{bits.join(' · ')}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {isMine && !plan.complete && !plan.variant ? (
            <p className="gallery-note gallery-note--compact">
              <Info size={14} aria-hidden="true" />
              <span>Per costruire devi possedere tutte le strade del gruppo.</span>
            </p>
          ) : null}
        </div>
      ) : null;

    detailView = (
      <section className="gallery-detail-view" aria-labelledby="gallery-detail-title">
        <div className="gallery-detail__topbar">
          <nav className="gallery-breadcrumb" aria-label="Percorso">
            <button type="button" className="gallery-breadcrumb__link" onClick={closeDetail}>
              Le mie proprietà
            </button>
            <ChevronRight size={14} aria-hidden="true" className="gallery-breadcrumb__sep" />
            <span className="gallery-breadcrumb__current" aria-current="page">
              {space.name}
            </span>
          </nav>
          <div className="gallery-detail__top-actions">
            <button type="button" className="btn btn-secondary gallery-detail__back" onClick={closeDetail}>
              <ArrowLeft size={16} aria-hidden="true" /> Indietro alle carte
            </button>
          </div>
        </div>

        <div className="gallery-detail__body">
          <div className="gallery-detail__visual">
            <div className={`gallery-detail__card-mat${cardExpanded ? ' is-expanded' : ''}`}>
              <DeedCardView
                theme={theme}
                space={space}
                houses={houses}
                mortgaged={mortgaged}
                complete={isMine ? plan.complete : statusForOwner.complete}
                accentColor={!isMine && owner ? owner.color : undefined}
                size="lg"
              />
            </div>
            <div className="gallery-detail__visual-caption">
              <span>{groupLabelText}</span>
              <span className="gallery-detail__caption-dot" aria-hidden="true">•</span>
              <strong>Valore {formatMoney(deed.price, currency)}</strong>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm gallery-detail__expand"
              aria-expanded={cardExpanded}
              onClick={() => setCardExpanded((v) => !v)}
            >
              {cardExpanded ? 'Riduci carta' : 'Ingrandisci carta'}
            </button>

            {renderGroupStreetsBox('gallery-group-box--desktop')}
          </div>

          <div className="gallery-detail__info ui-card ui-card--gilt">
            <div className="gallery-detail__heading">
              <p className="luxe-kicker">
                {isMine ? 'CONTRATTO DI PROPRIETÀ' : owner ? `CONTRATTO · ${owner.name.toUpperCase()}` : 'CONTRATTO'}
              </p>
              <h2
                id="gallery-detail-title"
                ref={detailTitleRef}
                className="gallery-detail__title luxe-title"
                tabIndex={-1}
              >
                {space.name}
              </h2>
              <p className="gallery-detail__sub">
                {spaceKindLabel(theme, space)}
                {isMine && me ? ` · Tua cassa ${formatMoney(me.cash, currency)}` : ''}
              </p>
            </div>

            <div className="gallery-detail__pills">
              {statusForOwner.text ? (
                <span className={`gallery-pill${statusForOwner.complete && space.type === 'street' ? ' is-gold' : ''}`}>
                  {statusForOwner.complete && space.type === 'street' ? (
                    <Crown size={13} aria-hidden="true" />
                  ) : (
                    <Layers size={13} aria-hidden="true" />
                  )}
                  {space.type === 'street'
                    ? ownership.complete
                      ? 'Gruppo completo'
                      : `Gruppo ${ownership.ownedCount}/${ownership.total}`
                    : statusForOwner.text}
                </span>
              ) : null}
              {space.type === 'street' && !statusForOwner.complete && ownership.missing.length > 0 ? (
                <span className="gallery-pill gallery-pill--missing">
                  {ownership.missing.length === 1 ? 'Manca' : 'Mancano'}:{' '}
                  {ownership.missing.map((idx) => spaceName(theme, idx)).join(', ')}
                </span>
              ) : null}
              {owner ? (
                <span className="gallery-pill">
                  <span className="gallery-pill__dot" style={{ background: owner.color }} aria-hidden="true" />
                  {isMine ? 'Tua' : owner.name}
                  {owner.bankrupt ? ' (fallito)' : ''}
                </span>
              ) : null}
              <span className="gallery-pill">
                <Home size={13} aria-hidden="true" /> {propertyBadgeLabel(space, houses)}
              </span>
              {mortgaged ? (
                <span className="gallery-pill is-coral">
                  <ShieldAlert size={13} aria-hidden="true" /> Ipotecata
                </span>
              ) : null}
            </div>

            <div className={`gallery-rent-box${mortgaged ? ' is-mortgaged' : ''}`}>
              <div className="gallery-rent-box__main">
                <span className="gallery-rent-box__label">Affitto attuale</span>
                <strong className="gallery-rent-box__value">{rentValueText(rent, currency)}</strong>
              </div>
              <span className="gallery-rent-box__detail">{rent.detail}</span>
            </div>

            <dl className="gallery-facts">
              <div className="gallery-facts__item">
                <dt>Valore acquisto</dt>
                <dd>{formatMoney(deed.price, currency)}</dd>
              </div>
              {deed.kind === 'street' ? (
                <div className="gallery-facts__item">
                  <dt>Costo casa / albergo</dt>
                  <dd>{formatMoney(deed.houseCost, currency)}</dd>
                </div>
              ) : null}
              <div className="gallery-facts__item">
                <dt>Ipoteca (capitale)</dt>
                <dd>{formatMoney(deed.mortgage, currency)}</dd>
              </div>
              <div className="gallery-facts__item">
                <dt>Riscatto (+10%)</dt>
                <dd>{formatMoney(redeemValue, currency)}</dd>
              </div>
            </dl>

            {game.options?.buildWithoutMonopoly ? (
              <p className="gallery-note gallery-note--variant">
                <Sparkles size={16} aria-hidden="true" />
                <span>
                  <strong>Variante attiva:</strong> costruzione senza monopolio consentita; resta valida la regola
                  dell’edificazione uniforme tra le strade coinvolte.
                </span>
              </p>
            ) : null}

            {isMine ? (
              <div className="gallery-actions-block">
                <div className="gallery-actions-block__head">
                  <h3 className="gallery-actions__title">Gestione proprietà</h3>
                  {pendingAction !== null || presentationBusy ? (
                    <span className="gallery-actions__status">
                      <LoaderCircle size={13} className="is-spinning" aria-hidden="true" />
                      {presentationBusy ? 'Animazione in corso…' : 'Invio comando…'}
                    </span>
                  ) : null}
                </div>

                <div className="gallery-actions">
                  {actionCards.map(({ kind, state, icon, pricePrefix, description, alwaysNote, variant }) => {
                    const disabled = !state.enabled || presentationBusy || pendingAction !== null;
                    const reason = !state.enabled ? state.reason : busyReason;
                    const reasonId = `gallery-action-${kind}-reason`;
                    const hintId = `gallery-action-${kind}-hint`;
                    const describedBy = [reason ? reasonId : null, alwaysNote || description ? hintId : null]
                      .filter(Boolean)
                      .join(' ');
                    const isPending = pendingAction === kind;
                    return (
                      <div key={kind} className={`action-card action-card--${variant}${disabled ? ' is-disabled' : ''}`}>
                        <button
                          type="button"
                          id={`gallery-action-${kind}-btn`}
                          className="action-card__btn"
                          disabled={disabled}
                          aria-describedby={describedBy || undefined}
                          aria-expanded={kind === 'mortgage' ? showMortgageConfirm : undefined}
                          onClick={() => {
                            if (kind === 'mortgage') setConfirmMortgage(true);
                            else void runCommand(kind, detailIndex);
                          }}
                        >
                          <span className="action-card__icon" aria-hidden="true">
                            {isPending ? <LoaderCircle size={19} className="is-spinning" /> : icon}
                          </span>
                          <span className="action-card__text">
                            <span className="action-card__title">
                              {state.label} ({pricePrefix}
                              {formatMoney(state.amount, currency)})
                            </span>
                            <span id={hintId} className="action-card__desc">
                              {alwaysNote && kind !== 'mortgage' ? alwaysNote : description}
                            </span>
                          </span>
                          {state.enabled && !disabled ? (
                            <ChevronRight size={17} className="action-card__chevron" aria-hidden="true" />
                          ) : null}
                        </button>
                        {kind === 'mortgage' ? (
                          <p className="action-card__always-note">{alwaysNote}</p>
                        ) : null}
                        {reason ? (
                          <p id={reasonId} className="action-card__reason">
                            {reason}
                          </p>
                        ) : null}
                        {kind === 'mortgage' && showMortgageConfirm ? (
                          <div
                            className="gallery-confirm"
                            ref={confirmRef}
                            role="group"
                            aria-label="Conferma ipoteca proprietà"
                          >
                            <p className="gallery-confirm__title">
                              <ShieldAlert size={16} aria-hidden="true" /> Confermi l’ipoteca su {space.name}?
                            </p>
                            <p className="gallery-confirm__text">{mortgageExplanation}</p>
                            <div className="gallery-confirm__actions">
                              <button
                                type="button"
                                className="btn btn-primary"
                                disabled={pendingAction !== null || presentationBusy}
                                onClick={() => void runCommand('mortgage', detailIndex)}
                              >
                                {pendingAction === 'mortgage' ? (
                                  <LoaderCircle size={16} className="is-spinning" aria-hidden="true" />
                                ) : (
                                  <Check size={16} aria-hidden="true" />
                                )}
                                Conferma ipoteca
                              </button>
                              <button
                                type="button"
                                className="btn btn-secondary"
                                disabled={pendingAction === 'mortgage'}
                                onClick={() => {
                                  setConfirmMortgage(false);
                                  window.setTimeout(() => {
                                    document.getElementById('gallery-action-mortgage-btn')?.focus({ preventScroll: true });
                                  }, 0);
                                }}
                              >
                                Annulla
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>

                {actionError ? (
                  <p className="gallery-error" role="alert">
                    {actionError}
                  </p>
                ) : null}
                <ErrorBanner className="gallery-detail__error-banner" />
              </div>
            ) : (
              <p className="gallery-note gallery-note--readonly">
                <Eye size={16} aria-hidden="true" />
                <span>
                  <strong>Sola lettura:</strong> stai consultando il contratto di {owner?.name ?? 'questo giocatore'}.
                  Le azioni di gestione sono disponibili solo sulle tue proprietà.
                </span>
              </p>
            )}

            {renderGroupStreetsBox('gallery-group-box--mobile')}

            <div className="gallery-detail__bottom-close">
              <button type="button" className="btn btn-secondary" onClick={closeDetail}>
                <ArrowLeft size={16} aria-hidden="true" /> Chiudi dettaglio
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  /* --------------------------------- render -------------------------------- */

  /** Ingresso alla costruzione: per ogni monopolio (o gruppo parziale, con la variante). */
  const renderBuildEntry = (section: DeedGroupSection): ReactNode => {
    const { group } = section;
    if (!group || !game) return null;
    const ownership = groupOwnership(game, theme, section.indices[0]!, myId);
    if (!ownership.complete && !game.options?.buildWithoutMonopoly) return null;
    if (ownership.owned.every((idx) => (game.properties?.[idx]?.houses ?? 0) >= 5)) {
      return <span className="gallery-group__count gallery-group__full">Tutti alberghi</span>;
    }
    return (
      <button
        type="button"
        className="btn btn-primary gallery-group__build"
        data-build-group={group}
        aria-label={`Costruisci su ${section.title}`}
        onClick={() => openBuild(group)}
      >
        <Hammer size={16} aria-hidden="true" /> Costruisci
      </button>
    );
  };

  const totalOthersCount = otherPlayers.reduce((sum, entry) => sum + entry.indices.length, 0);

  return (
    <div
      className={`gallery-screen${reducedMotion ? ' is-reduced' : ''}${buildGroup ? ' is-building' : ''}`}
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="gallery-title"
      tabIndex={-1}
      data-gallery-screen
    >
      <header className="gallery-top">
        <div className="gallery-top__inner">
          <div className="gallery-top__title">
            <p className="luxe-kicker">PATRIMONIO · CONTRATTI</p>
            <h1 id="gallery-title" className="gallery-title luxe-title">
              Le mie proprietà
            </h1>
          </div>

          {me && game ? (
            <div className="gallery-top__summary" aria-label="Riepilogo patrimonio">
              <span className="gallery-wealth-pill">
                <Wallet size={15} aria-hidden="true" />
                <span>Liquidità</span>
                <strong>{formatMoney(me.cash, currency)}</strong>
              </span>
              <span className="gallery-wealth-pill gallery-wealth-pill--gold">
                <Landmark size={15} aria-hidden="true" />
                <span>Patrimonio</span>
                <strong>{formatMoney(playerNetWorth(game, theme, me), currency)}</strong>
              </span>
              {roomCode ? <span className="gallery-room-chip">Stanza {roomCode}</span> : null}
            </div>
          ) : null}

          <div className="gallery-top__actions">
            <button
              type="button"
              className="btn btn-secondary gallery-top__back"
              onClick={onClose}
              title="Torna al gioco (Esc)"
            >
              <X size={17} aria-hidden="true" />
              <span>Torna al gioco</span>
            </button>
          </div>
        </div>
      </header>

      <div className="gallery-shell">
        {buildGroup && game ? (
          <BuildPlanner group={buildGroup} onBack={closeBuild} />
        ) : detailOpen ? (
          detailView
        ) : game ? (
          <main className="gallery-body">
            <ErrorBanner />

            <section className="gallery-section" aria-labelledby="gallery-mine-title">
              <div className="gallery-section__head">
                <div>
                  <p className="luxe-kicker">IL TUO PORTAFOGLIO</p>
                  <h2 id="gallery-mine-title" className="gallery-section__title luxe-title">
                    I miei contratti
                    {myProperties.length > 0 ? (
                      <span className="gallery-section__count">
                        {myProperties.length} {myProperties.length === 1 ? 'proprietà' : 'proprietà'}
                      </span>
                    ) : null}
                  </h2>
                </div>

                {myProperties.length > 0 ? (
                  <div className="gallery-controls">
                    <div
                      className="luxe-segmented gallery-filters"
                      role="group"
                      aria-label="Filtra le mie proprietà"
                    >
                      {FILTER_OPTIONS.map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          className={filter === option.value ? 'is-active' : ''}
                          aria-pressed={filter === option.value}
                          onClick={() => setFilter(option.value)}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>

                    <label className="gallery-sort">
                      <ArrowUpDown size={14} aria-hidden="true" />
                      <span className="sr-only">Ordina proprietà</span>
                      <select
                        className="gallery-sort__select"
                        value={sort}
                        onChange={(e) => setSort(e.target.value as GallerySort)}
                        aria-label="Ordina proprietà"
                      >
                        <option value="color">Colore</option>
                        <option value="value">Valore</option>
                        <option value="rent">Affitto</option>
                      </select>
                    </label>
                  </div>
                ) : null}
              </div>

              {myProperties.length === 0 ? (
                <div className="gallery-empty" role="status">
                  <div className="gallery-empty__art" aria-hidden="true">
                    <span className="gallery-empty__halo" />
                    <Landmark size={30} />
                  </div>
                  <div className="gallery-empty__copy">
                    <p className="gallery-empty__title luxe-title">Non possiedi ancora proprietà</p>
                    <p className="gallery-empty__text">
                      Quando acquisti un contratto o lo vinci all’asta comparirà qui, raggruppato per colore,
                      con affitto attuale, edifici e azioni disponibili.
                    </p>
                  </div>
                  <button type="button" className="btn btn-secondary gallery-empty__reset" onClick={resetFilters}>
                    <Filter size={15} aria-hidden="true" /> Azzera filtri
                  </button>
                </div>
              ) : mySections.length === 0 ? (
                <div className="gallery-empty gallery-empty--filter" role="status">
                  <div className="gallery-empty__art" aria-hidden="true">
                    <span className="gallery-empty__halo" />
                    <Filter size={28} />
                  </div>
                  <div className="gallery-empty__copy">
                    <p className="gallery-empty__title luxe-title">Nessuna carta per questo filtro</p>
                    <p className="gallery-empty__text">
                      Possiedi {myProperties.length} {myProperties.length === 1 ? 'contratto' : 'contratti'},
                      ma nessuno corrisponde al filtro selezionato. Puoi azzerare i filtri per rivedere tutto il patrimonio.
                    </p>
                  </div>
                  <button type="button" className="btn btn-primary gallery-empty__reset" onClick={resetFilters}>
                    Azzera filtri
                  </button>
                </div>
              ) : (
                <>
                  {filter !== 'all' ? (
                    <p className="gallery-results-note" role="status">
                      Mostrate {filteredMyProperties.length} di {myProperties.length} proprietà per il filtro
                      «{FILTER_OPTIONS.find((f) => f.value === filter)?.label}».
                    </p>
                  ) : null}
                  {mySections.map((section) => {
                    const pct = section.total > 0 ? Math.round((section.owned / section.total) * 100) : 0;
                    return (
                      <div key={section.key} className="gallery-group">
                        <div className="gallery-group__head">
                          {section.color ? (
                            <span
                              className="gallery-group__swatch"
                              style={{ background: section.color }}
                              aria-hidden="true"
                            />
                          ) : null}
                          <h3 className="gallery-group__title">{section.title}</h3>
                          <span
                            className={`gallery-group__count${section.owned === section.total ? ' is-complete' : ''}`}
                            aria-label={`Gruppo ${section.owned} su ${section.total}`}
                          >
                            Gruppo {section.owned}/{section.total}
                          </span>
                          <div className="gallery-group__bar" aria-hidden="true">
                            <span style={{ width: `${pct}%` }} />
                          </div>
                          {section.owned === section.total && section.total > 0 ? (
                            <span className="gallery-group__monopoly">
                              <Crown size={12} aria-hidden="true" /> Monopolio
                            </span>
                          ) : null}
                          {renderBuildEntry(section)}
                        </div>
                        <div className="gallery-grid">
                          {section.indices.map((index) => {
                            const space = theme.spaces[index];
                            if (!space) return null;
                            return (
                              <DeedTile
                                key={index}
                                theme={theme}
                                game={game}
                                space={space}
                                prop={game.properties?.[index]}
                                playerId={myId}
                                onOpen={() => openDetail(index)}
                              />
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </>
              )}
            </section>

            {filter === 'all' ? (
              <section className="gallery-section gallery-section--others" aria-labelledby="gallery-others-title">
                <div className="gallery-section__head">
                  <div>
                    <p className="luxe-kicker">SUL TAVOLO</p>
                    <h2 id="gallery-others-title" className="gallery-section__title luxe-title">
                      Gli altri giocatori
                      {totalOthersCount > 0 ? (
                        <span className="gallery-section__count">{totalOthersCount}</span>
                      ) : null}
                    </h2>
                  </div>
                  <span className="gallery-others-hint">Tocca una miniatura per consultarla in sola lettura</span>
                </div>

                {otherPlayers.length === 0 ? (
                  <p className="gallery-empty-inline">Gli altri giocatori non possiedono ancora proprietà.</p>
                ) : (
                  <div className="gallery-owners">
                    {otherPlayers.map(({ player, indices }) => (
                      <div
                        key={player.id}
                        className={`gallery-owner${player.bankrupt ? ' is-bankrupt' : ''}`}
                        style={{ '--player-color': player.color } as CSSProperties}
                      >
                        <div className="gallery-owner__head">
                          <span className="gallery-owner__avatar" aria-hidden="true">
                            <TokenGlyph id={player.tokenId} width={19} height={19} />
                          </span>
                          <div className="gallery-owner__meta">
                            <h3 className="gallery-owner__name">
                              {player.name}
                              {player.bankrupt ? <span className="gallery-pill is-coral">Fallito</span> : null}
                            </h3>
                            <span className="gallery-owner__count">
                              {indices.length} {indices.length === 1 ? 'proprietà' : 'proprietà'}
                            </span>
                          </div>
                        </div>
                        <div className="gallery-owner__minis">
                          {indices.map((index) => {
                            const space = theme.spaces[index];
                            if (!space) return null;
                            return (
                              <MiniDeedTile
                                key={index}
                                theme={theme}
                                game={game}
                                space={space}
                                prop={game.properties?.[index]}
                                playerId={player.id}
                                accentColor={player.color}
                                ownerName={player.name}
                                onOpen={() => openDetail(index)}
                              />
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            ) : null}
          </main>
        ) : (
          <main className="gallery-body">
            <div className="gallery-empty" role="status">
              <div className="gallery-empty__art" aria-hidden="true">
                <Info size={28} />
              </div>
              <div className="gallery-empty__copy">
                <p className="gallery-empty__title luxe-title">Nessuna partita in corso</p>
                <p className="gallery-empty__text">
                  Le carte contratto sono disponibili quando una partita è avviata. Torna al gioco per continuare.
                </p>
              </div>
            </div>
          </main>
        )}
      </div>
    </div>
  );
}
