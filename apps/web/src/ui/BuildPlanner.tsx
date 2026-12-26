import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  ChevronRight,
  Hammer,
  Home,
  Info,
  LoaderCircle,
  Minus,
  Plus,
  Square,
} from 'lucide-react';
import type { ColorGroupId, GameView } from '@monopoly/protocol';
import { currentThemeId, useGameStore } from '../store/gameStore';
import { addBuildRound, previewBuildPlan, removeBuildStep } from './buildPlan';
import {
  currencyOf,
  currentRentInfo,
  formatMoney,
  getThemeSafe,
  groupColor,
  groupName,
  groupTextColor,
  propertyActionPlan,
} from './theme';
import './styles/build-planner.css';

export interface BuildPlannerProps {
  group: ColorGroupId;
  onBack: () => void;
}

const LEVEL_NAMES = ['Terreno', '1 casa', '2 case', '3 case', '4 case', 'Albergo'] as const;
const STEP_TIMEOUT_MS = 20_000;

const buildingsText = (n: number) => (n === 1 ? '1 edificio' : `${n} edifici`);

interface BuildRun {
  /** Stato e piano fotografati alla conferma: le carte non saltano mentre arrivano gli aggiornamenti. */
  game: GameView;
  steps: number[];
  done: number;
}

/** Attende che il tavolo abbia mostrato l'edificio e sia di nuovo pronto a ricevere comandi. */
function waitForBuilding(spaceIndex: number, level: number, isCancelled: () => boolean): Promise<boolean> {
  return new Promise((resolve) => {
    const ready = () => {
      const s = useGameStore.getState();
      return !s.presentation.busy && (s.game?.properties?.[spaceIndex]?.houses ?? 0) >= level;
    };
    if (ready() || isCancelled()) {
      resolve(true);
      return;
    }
    const finish = (ok: boolean) => {
      window.clearTimeout(timer);
      unsubscribe();
      resolve(ok);
    };
    const timer = window.setTimeout(() => finish(false), STEP_TIMEOUT_MS);
    const unsubscribe = useGameStore.subscribe(() => {
      if (ready() || isCancelled()) finish(true);
    });
  });
}

/**
 * Costruzione di un intero gruppo: le carte affiancate, si sceglie dove mettere ogni edificio
 * vedendo affitto e spesa, poi una sola conferma. Il server riceve un BUILD_HOUSE per edificio.
 */
export function BuildPlanner({ group, onBack }: BuildPlannerProps) {
  const liveGame = useGameStore((s) => s.game);
  const myId = useGameStore((s) => s.myId);
  const theme = getThemeSafe(useGameStore((s) => currentThemeId(s)));
  const sendCommand = useGameStore((s) => s.sendCommand);
  const clearError = useGameStore((s) => s.clearError);
  const busy = useGameStore((s) => s.presentation.busy);
  const currency = currencyOf(theme);

  const [steps, setSteps] = useState<number[]>([]);
  const [run, setRun] = useState<BuildRun | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const cancelled = useRef(false);
  const [stopping, setStopping] = useState(false);

  useEffect(() => {
    cancelled.current = false;
    titleRef.current?.focus({ preventScroll: true });
    return () => {
      cancelled.current = true;
    };
  }, []);

  const streets = useMemo(
    () => (theme.spaces ?? []).filter((s) => s.type === 'street' && s.group === group),
    [theme, group],
  );

  const base = run?.game ?? liveGame;
  const preview = useMemo(
    () => (base ? previewBuildPlan(base, theme, myId, run?.steps ?? steps) : null),
    [base, theme, myId, run?.steps, steps],
  );
  if (!base || !preview) return null;

  const settled = run ? previewBuildPlan(base, theme, myId, run.steps.slice(0, run.done)).game : base;
  const owned = streets.filter((s) => base.properties?.[s.index]?.owner === myId).map((s) => s.index);
  const first = owned[0] ?? streets[0]?.index ?? 0;
  const rules = propertyActionPlan(base, theme, first, myId);
  const mortgagedNames = streets
    .filter((s) => owned.includes(s.index) && base.properties?.[s.index]?.mortgaged)
    .map((s) => s.name);
  const houseCost = rules.build.amount;
  const cash = base.players.find((p) => p.id === myId)?.cash ?? 0;
  const cashAfter = cash - preview.cost;
  const count = preview.steps.length;

  let blocked: string | null = null;
  if (rules.turnReason) blocked = rules.turnReason;
  else if (base.phase === 'pending_debt') blocked = rules.build.reason;
  else if (!rules.complete && !rules.variant) blocked = 'Per costruire devi possedere tutte le strade del gruppo.';
  else if (mortgagedNames.length > 0) {
    blocked = `Prima di costruire riscatta dall’ipoteca: ${mortgagedNames.join(', ')}.`;
  }

  const locked = run !== null || blocked !== null;
  const nextRound = locked ? [] : addBuildRound(base, theme, myId, owned, preview.steps);
  const canRound = nextRound.length > count;

  const change = (next: number[]) => {
    setMessage(null);
    setSteps(next);
  };

  const confirm = async () => {
    if (locked || busy || count === 0) return;
    const start: BuildRun = { game: base, steps: preview.steps, done: 0 };
    const levels = new Map<number, number>();
    clearError();
    setMessage(null);
    setStopping(false);
    cancelled.current = false;
    setRun(start);
    let done = 0;
    let failure: string | null = null;
    for (const spaceIndex of start.steps) {
      if (cancelled.current) break;
      const level = (levels.get(spaceIndex) ?? start.game.properties[spaceIndex]?.houses ?? 0) + 1;
      levels.set(spaceIndex, level);
      try {
        const ack = await sendCommand({ type: 'BUILD_HOUSE', spaceIndex });
        if (!ack.ok) {
          failure = ack.message || 'Costruzione non disponibile.';
          break;
        }
      } catch {
        failure = 'Connessione interrotta: riprova.';
        break;
      }
      done += 1;
      setRun({ ...start, done });
      if (!(await waitForBuilding(spaceIndex, level, () => cancelled.current))) {
        failure = 'Il tavolo non risponde: controlla gli edifici prima di riprovare.';
        break;
      }
    }
    setRun(null);
    setStopping(false);
    setSteps([]);
    const total = start.steps.length;
    if (failure) {
      setMessage({
        kind: 'error',
        text: done > 0 ? `${failure} Costruiti ${done} su ${total}.` : failure,
      });
    } else {
      setMessage({
        kind: 'ok',
        text:
          done < total
            ? `Fermato: costruiti ${done} su ${total}.`
            : `Fatto: ${buildingsText(done)} per ${formatMoney(done * houseCost, currency)}.`,
      });
    }
    titleRef.current?.focus({ preventScroll: true });
  };

  return (
    <section
      className="build-planner"
      aria-labelledby="build-planner-title"
      style={
        {
          '--group-color': groupColor(theme, group),
          '--group-ink': groupTextColor(theme, group),
        } as CSSProperties
      }
    >
      <div className="gallery-detail__topbar">
        <nav className="gallery-breadcrumb" aria-label="Percorso">
          <button type="button" className="gallery-breadcrumb__link" onClick={onBack}>
            Le mie proprietà
          </button>
          <ChevronRight size={14} aria-hidden="true" className="gallery-breadcrumb__sep" />
          <span className="gallery-breadcrumb__current" aria-current="page">
            Costruisci
          </span>
        </nav>
        <button type="button" className="btn btn-secondary gallery-detail__back" onClick={onBack}>
          <ArrowLeft size={16} aria-hidden="true" /> Indietro alle carte
        </button>
      </div>

      <header className="build-planner__head">
        <span className="build-planner__swatch" aria-hidden="true" />
        <div className="build-planner__heading">
          <h2 id="build-planner-title" ref={titleRef} tabIndex={-1} className="build-planner__title luxe-title">
            Costruisci su {groupName(theme, group)}
          </h2>
          <p className="build-planner__facts">
            {formatMoney(houseCost, currency)} a edificio
            {base.options?.unlimitedBuildings === false
              ? ` · in banca ${preview.game.buildings.houses} case e ${preview.game.buildings.hotels} alberghi`
              : ''}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-secondary build-planner__round"
          disabled={!canRound}
          onClick={() => change(nextRound)}
        >
          <Plus size={16} aria-hidden="true" /> Uno su ogni strada
        </button>
      </header>

      {blocked ? (
        <p className="gallery-note" role="status">
          <Info size={16} aria-hidden="true" />
          <span>{blocked}</span>
        </p>
      ) : null}

      <ul className="build-planner__cards">
        {streets.map((space) => {
          const { index } = space;
          const deed = space.deed;
          if (deed?.kind !== 'street') return null;
          const prop = base.properties?.[index];
          const mine = prop?.owner === myId;
          const now = settled.properties?.[index]?.houses ?? 0;
          const next = preview.game.properties?.[index]?.houses ?? 0;
          const planned = next - now;
          const add = propertyActionPlan(preview.game, theme, index, myId).build;
          const rentNow = currentRentInfo(settled, theme, index);
          const rentNext = currentRentInfo(preview.game, theme, index);
          const nextIsHotel = next === 4;
          const canAdd = mine && !locked && add.enabled;
          const canRemove = !locked && planned > 0;
          const ownerName = prop?.owner ? base.players.find((p) => p.id === prop.owner)?.name : null;
          const reasonId = `build-reason-${index}`;
          let reason: string | null = null;
          if (!mine) reason = ownerName ? `Di ${ownerName}` : 'Ancora libera';
          else if (prop?.mortgaged) reason = 'Ipotecata';
          else if (next >= 5) reason = 'Livello massimo';
          else if (!locked && !add.enabled) {
            const uneven = owned.some((idx) => (preview.game.properties?.[idx]?.houses ?? 0) < next);
            reason = uneven ? 'Prima costruisci sulle altre strade.' : add.reason;
          }
          const addLabel = `Aggiungi ${nextIsHotel ? 'albergo' : 'casa'} su ${space.name}, ${formatMoney(houseCost, currency)}`;

          return (
            <li
              key={index}
              className={`build-card${mine ? '' : ' is-foreign'}${planned > 0 ? ' is-planned' : ''}`}
              data-build-space={index}
            >
              <button
                type="button"
                className="build-card__face"
                disabled={!canAdd}
                tabIndex={-1}
                aria-hidden="true"
                onClick={() => change([...preview.steps, index])}
              >
                <span className="build-card__band">{space.name}</span>
                <span className="build-card__track">
                  {[1, 2, 3, 4].map((slot) => {
                    const state =
                      next >= 5 ? 'is-merged' : slot <= now ? 'is-built' : slot <= next ? 'is-planned' : '';
                    return (
                      <span key={slot} className={`build-slot ${state}`}>
                        <Home size={18} />
                      </span>
                    );
                  })}
                  <span className={`build-slot build-slot--hotel ${now >= 5 ? 'is-built' : next >= 5 ? 'is-planned' : ''}`}>
                    <Building2 size={20} />
                  </span>
                </span>
              </button>

              <ol className="build-card__ladder" aria-label={`Affitti di ${space.name}`}>
                {deed.rent.map((amount, level) => (
                  <li key={level} className={level === next && planned > 0 ? 'is-next' : level === now ? 'is-now' : ''}>
                    <span>{LEVEL_NAMES[level]}</span>
                    <span>{formatMoney(level === 0 && rentNow.completeGroup ? amount * 2 : amount, currency)}</span>
                  </li>
                ))}
              </ol>

              <div className="build-card__stepper" role="group" aria-label={`Edifici su ${space.name}`}>
                <button
                  type="button"
                  className="build-card__step"
                  disabled={!canRemove}
                  aria-label={`Togli un edificio previsto da ${space.name}`}
                  onClick={() => change(removeBuildStep(preview.steps, index))}
                >
                  <Minus size={18} aria-hidden="true" />
                </button>
                <span className="build-card__level" aria-live="polite">
                  <strong>{LEVEL_NAMES[Math.min(next, 5)]}</strong>
                  <span className="build-card__rent">
                    Affitto {rentNow.text}
                    {planned > 0 ? (
                      <>
                        <ArrowRight size={13} aria-hidden="true" />
                        <span className="sr-only">diventa</span>
                        <b>{rentNext.text}</b>
                      </>
                    ) : null}
                  </span>
                </span>
                <button
                  type="button"
                  className="build-card__step build-card__step--add"
                  disabled={!canAdd}
                  aria-label={addLabel}
                  aria-describedby={reason ? reasonId : undefined}
                  onClick={() => change([...preview.steps, index])}
                >
                  <Plus size={18} aria-hidden="true" />
                </button>
              </div>
              <p id={reasonId} className="build-card__reason">
                {reason}
              </p>
            </li>
          );
        })}
      </ul>

      <footer className="build-planner__foot">
        <div className="build-planner__sum" aria-live="polite">
          {run ? (
            <>
              <strong>
                <LoaderCircle size={16} className="is-spinning" aria-hidden="true" />{' '}
                {stopping ? 'Mi fermo dopo questo edificio…' : `Costruiti ${run.done} di ${run.steps.length}`}
              </strong>
              <span>Gli altri vedono ogni edificio sul tavolo.</span>
            </>
          ) : message ? (
            <strong className={message.kind === 'error' ? 'is-error' : ''} role={message.kind === 'error' ? 'alert' : undefined}>
              {message.text}
            </strong>
          ) : count > 0 ? (
            <>
              <strong>
                {buildingsText(count)} · {formatMoney(preview.cost, currency)}
              </strong>
              <span>Ti restano {formatMoney(cashAfter, currency)}</span>
            </>
          ) : (
            <>
              <strong>Hai {formatMoney(cash, currency)}</strong>
              <span>{blocked ? 'Ora non puoi costruire.' : 'Tocca una carta per aggiungere una casa.'}</span>
            </>
          )}
        </div>
        <div className="build-planner__actions">
          {run ? (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={stopping}
              onClick={() => {
                cancelled.current = true;
                setStopping(true);
              }}
            >
              <Square size={14} aria-hidden="true" /> Ferma
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-secondary" disabled={count === 0} onClick={() => change([])}>
                Azzera
              </button>
              <button
                type="button"
                className="btn btn-primary build-planner__confirm"
                disabled={count === 0 || locked || busy}
                onClick={() => void confirm()}
              >
                <Hammer size={17} aria-hidden="true" />
                {count > 0 ? `Costruisci ${count} · ${formatMoney(preview.cost, currency)}` : 'Costruisci'}
              </button>
            </>
          )}
        </div>
      </footer>
    </section>
  );
}
