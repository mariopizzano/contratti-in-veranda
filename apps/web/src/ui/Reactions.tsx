import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { SmilePlus } from 'lucide-react';
import { REACTION_COOLDOWN_MS, type PlayerState, type ReactionKind, type RoomReactInput } from '@monopoly/protocol';
import { useGameStore } from '../store/gameStore';
import { TokenGlyph } from './tokens';

const EMOJI: ReadonlyArray<{ kind: ReactionKind; icon: string; label: string }> = [
  { kind: 'clap', icon: '👏', label: 'Applauso' },
  { kind: 'laugh', icon: '😂', label: 'Risata' },
  { kind: 'wow', icon: '😮', label: 'Stupore' },
  { kind: 'cry', icon: '😭', label: 'Pianto' },
  { kind: 'angry', icon: '😡', label: 'Rabbia' },
];

/** Pulsante con le reazioni rapide e i dispetti con le pedine. */
export function ReactionPicker({ players, myId }: { players: PlayerState[]; myId: string }) {
  const on = useGameStore((s) => s.reactionsOn);
  const react = useGameStore((s) => s.react);
  const [open, setOpen] = useState(false);
  const [resting, setResting] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  useEffect(() => {
    if (!resting) return;
    const timer = window.setTimeout(() => setResting(false), REACTION_COOLDOWN_MS);
    return () => window.clearTimeout(timer);
  }, [resting]);

  const me = players.find((p) => p.id === myId);
  if (!on || !me) return null;
  const targets = players.filter((p) => p.id !== myId && !p.bankrupt);
  const send = (input: RoomReactInput) => {
    react(input);
    setResting(true);
    setOpen(false);
  };

  return (
    <div className="hud-react" ref={rootRef}>
      {open ? (
        <div className="hud-react__panel" role="group" aria-label="Reazioni">
          <div className="hud-react__row">
            {EMOJI.map((e) => (
              <button key={e.kind} type="button" className="hud-react__emoji" aria-label={e.label} title={e.label} disabled={resting} onClick={() => send({ kind: e.kind })}>
                {e.icon}
              </button>
            ))}
          </div>
          {!me.bankrupt ? (
            <button type="button" className="hud-react__line" disabled={resting} onClick={() => send({ kind: 'hop' })}>
              Fai saltare la tua pedina
            </button>
          ) : null}
          {targets.length > 0 ? (
            <div className="hud-react__targets">
              <span>Fai cadere la pedina di</span>
              <div className="hud-react__row">
                {targets.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="hud-react__token"
                    style={{ '--pc': p.color } as CSSProperties}
                    aria-label={`Fai cadere la pedina di ${p.name}`}
                    title={p.name}
                    disabled={resting}
                    onClick={() => send({ kind: 'bump', targetId: p.id })}
                  >
                    <TokenGlyph id={p.tokenId} />
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
      <button type="button" className="hud-action" aria-label="Reazioni" title="Reazioni" aria-expanded={open} onClick={() => setOpen(!open)}>
        <SmilePlus size={18} aria-hidden="true" />
      </button>
    </div>
  );
}

/** Reazioni appena arrivate: compaiono per un paio di secondi e non bloccano nulla. */
export function ReactionBubbles({ players }: { players: PlayerState[] }) {
  const reactions = useGameStore((s) => s.reactions);
  const nameOf = (id: string | undefined) => players.find((p) => p.id === id)?.name ?? 'Un giocatore';
  if (!reactions?.length) return null;
  return (
    <ul className="hud-bubbles" role="status" aria-label="Reazioni dei giocatori">
      {reactions.map((r) => {
        const from = players.find((p) => p.id === r.playerId);
        const emoji = EMOJI.find((e) => e.kind === r.kind);
        return (
          <li key={r.id} style={{ '--pc': from?.color } as CSSProperties}>
            <span className="hud-react__token" aria-hidden="true">
              {from ? <TokenGlyph id={from.tokenId} /> : null}
            </span>
            {emoji ? (
              <>
                {nameOf(r.playerId)} <b role="img" aria-label={emoji.label}>{emoji.icon}</b>
              </>
            ) : r.kind === 'bump' ? (
              `${nameOf(r.playerId)} fa cadere la pedina di ${nameOf(r.targetId)}`
            ) : (
              `${nameOf(r.playerId)} saltella`
            )}
          </li>
        );
      })}
    </ul>
  );
}
