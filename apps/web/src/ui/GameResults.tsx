import { useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { GameStats, GameView, PlayerState, Theme } from '@monopoly/protocol';
import { TokenGlyph } from './tokens';
import { currencyOf, formatMoney, playerNetWorth, spaceName } from './theme';

/** Fine partita: classifica, andamento dei patrimoni e primati. Si può chiudere per guardare il tavolo. */
export function GameResults({ game, theme, myId }: { game: GameView; theme: Theme; myId: string }) {
  const [open, setOpen] = useState(true);
  const [focusId, setFocusId] = useState<string | null>(null);
  const currency = currencyOf(theme);
  const money = (n: number) => formatMoney(n, currency);
  const rows = game.players
    .map((p) => ({ player: p, worth: p.bankrupt ? 0 : playerNetWorth(game, theme, p) }))
    .sort(
      (a, b) =>
        Number(b.player.id === game.winnerId) - Number(a.player.id === game.winnerId) ||
        Number(a.player.bankrupt) - Number(b.player.bankrupt) ||
        b.worth - a.worth ||
        b.player.cash - a.player.cash,
    );
  const byLimit = rows.filter((r) => !r.player.bankrupt).length > 1;
  const stats = game.stats;
  const best = Object.entries(stats?.rent ?? {}).sort((a, b) => b[1] - a[1])[0];
  const top = stats?.topRent;
  const name = (id: string) => game.players.find((p) => p.id === id)?.name ?? 'Un giocatore';

  if (!open) {
    return (
      <button type="button" className="btn btn-secondary results-toggle" onClick={() => setOpen(true)}>
        <ChevronUp size={16} aria-hidden="true" /> Mostra i risultati
      </button>
    );
  }

  return (
    <section className="results" aria-labelledby="results-title">
      <header className="results__head">
        <div>
          <h2 id="results-title">Risultati</h2>
          {byLimit ? <p>Limite raggiunto: vince il patrimonio più alto.</p> : null}
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(false)}>
          <ChevronDown size={15} aria-hidden="true" /> Guarda il tavolo
        </button>
      </header>
      <div className="results__body">
        <ol className="results__list" aria-label="Classifica">
          {rows.map(({ player, worth }, i) => (
            <li
              key={player.id}
              className={player.id === myId ? 'is-me' : undefined}
              style={{ '--pc': player.color } as CSSProperties}
              onPointerEnter={() => setFocusId(player.id)}
              onPointerLeave={() => setFocusId(null)}
            >
              <span className="results__rank">{i + 1}</span>
              <span className="hud-react__token" aria-hidden="true">
                <TokenGlyph id={player.tokenId} />
              </span>
              <span className="results__name">
                {player.name}
                {player.id === myId ? ' (tu)' : ''}
              </span>
              <strong>{player.bankrupt ? 'Fuori gioco' : money(worth)}</strong>
            </li>
          ))}
        </ol>
        {stats && stats.worth.length > 2 ? (
          <WorthChart stats={stats} players={game.players} money={money} focusId={focusId} />
        ) : null}
      </div>
      {best || top ? (
        <dl className="results__records">
          {best ? (
            <div>
              <dt>Casella più redditizia</dt>
              <dd>
                {spaceName(theme, Number(best[0]))} <span>{money(best[1])} di affitti in tutto</span>
              </dd>
            </div>
          ) : null}
          {top ? (
            <div>
              <dt>Affitto più caro</dt>
              <dd>
                {money(top.amount)}{' '}
                <span>
                  {spaceName(theme, top.spaceIndex)}: da {name(top.payerId)} a {name(top.ownerId)}
                </span>
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}
    </section>
  );
}

const W = 520;
const H = 210;
const PAD = { left: 48, right: 14, top: 10, bottom: 24 };

/** Passo «tondo» (1, 2 o 5 × 10^n) per avere circa quattro righe di griglia. */
function niceStep(max: number): number {
  const raw = Math.max(1, max) / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
}

function WorthChart({
  stats,
  players,
  money,
  focusId,
}: {
  stats: GameStats;
  players: PlayerState[];
  money: (n: number) => string;
  focusId: string | null;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const data = stats.worth;
  const lastTurn = Math.max(1, data.at(-1)!.turn);
  const max = Math.max(1, ...data.flatMap((d) => d.values));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const x = (turn: number) => PAD.left + (turn / lastTurn) * (W - PAD.left - PAD.right);
  const y = (v: number) => H - PAD.bottom - (v / top) * (H - PAD.top - PAD.bottom);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const turn = (((e.clientX - box.left) / box.width) * W - PAD.left) / (W - PAD.left - PAD.right) * lastTurn;
    let nearest = 0;
    data.forEach((d, i) => {
      if (Math.abs(d.turn - turn) < Math.abs(data[nearest]!.turn - turn)) nearest = i;
    });
    setHover(nearest);
  };
  const onKey = (e: KeyboardEvent) => {
    const delta = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    setHover((h) => Math.min(data.length - 1, Math.max(0, (h ?? data.length - 1) + delta)));
  };
  const point = hover === null ? null : data[hover] ?? null;

  return (
    <figure className="results__chart">
      <figcaption>Patrimonio turno dopo turno</figcaption>
      <div className="results__plot">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          tabIndex={0}
          aria-label="Andamento del patrimonio di ogni giocatore. Usa le frecce per leggere i valori."
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHover(null)}
          onKeyDown={onKey}
          onBlur={() => setHover(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line className="results__grid" x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} />
              <text x={PAD.left - 7} y={y(t) + 4} textAnchor="end">
                {t.toLocaleString('it-IT')}
              </text>
            </g>
          ))}
          <text x={PAD.left} y={H - 6}>Inizio</text>
          <text x={W - PAD.right} y={H - 6} textAnchor="end">Turno {lastTurn}</text>
          {point ? <line className="results__cross" x1={x(point.turn)} x2={x(point.turn)} y1={PAD.top} y2={H - PAD.bottom} /> : null}
          {players.map((p, i) => (
            <g key={p.id} opacity={focusId && focusId !== p.id ? 0.18 : 1}>
              <polyline
                points={data.map((d) => `${x(d.turn)},${y(d.values[i] ?? 0)}`).join(' ')}
                fill="none"
                stroke={p.color}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                // I colori delle pedine non bastano a tutti: dal quinto posto la linea è tratteggiata.
                strokeDasharray={i >= 4 ? '6 5' : undefined}
              />
              <circle
                className="results__dot"
                cx={x((point ?? data.at(-1)!).turn)}
                cy={y((point ?? data.at(-1)!).values[i] ?? 0)}
                r={4.5}
                fill={p.color}
              />
            </g>
          ))}
        </svg>
        {point ? (
          <div className={`results__tip${x(point.turn) > W / 2 ? ' is-left' : ''}`} role="status">
            <span>{point.turn === 0 ? 'Inizio' : `Turno ${point.turn}`}</span>
            {players
              .map((p, i) => ({ p, v: point.values[i] ?? 0 }))
              .sort((a, b) => b.v - a.v)
              .map(({ p, v }) => (
                <div key={p.id}>
                  <i style={{ background: p.color }} aria-hidden="true" />
                  <strong>{money(v)}</strong> {p.name}
                </div>
              ))}
          </div>
        ) : null}
      </div>
      <details className="results__table">
        <summary>Valori in tabella</summary>
        <div>
          <table>
            <thead>
              <tr>
                <th scope="col">Turno</th>
                {players.map((p) => (
                  <th key={p.id} scope="col">{p.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.map((d, i) => (
                <tr key={i}>
                  <th scope="row">{d.turn}</th>
                  {d.values.map((v, j) => (
                    <td key={j}>{money(v)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
