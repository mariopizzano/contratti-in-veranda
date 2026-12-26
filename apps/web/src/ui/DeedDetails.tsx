import type { CSSProperties } from 'react';
import type { Theme, ThemeSpace } from '@monopoly/protocol';
import { formatMoney, groupColor, groupTextColor, spaceKindLabel } from './theme';

export interface DeedRow {
  label: string;
  value: string;
  emphasis?: boolean;
}

export function deedRows(space: ThemeSpace | undefined, currency: string): DeedRow[] {
  const deed = space?.deed;
  if (!deed) return [];
  const money = (value: number) => formatMoney(value, currency);
  const rows: DeedRow[] = [];

  if (deed.kind === 'street') {
    const labels = ['Solo terreno', '1 casa', '2 case', '3 case', '4 case', 'Albergo'];
    deed.rent.forEach((rent, i) => rows.push({ label: labels[i] ?? `Livello ${i}`, value: money(rent) }));
    rows.push({ label: 'Costo casa o albergo', value: money(deed.houseCost), emphasis: true });
  } else if (deed.kind === 'station') {
    const labels = ['1 stazione', '2 stazioni', '3 stazioni', '4 stazioni'];
    deed.rent.forEach((rent, i) => rows.push({ label: labels[i] ?? `${i + 1} stazioni`, value: money(rent) }));
  } else if (deed.kind === 'utility') {
    const labels = ['1 società', '2 società'];
    deed.multipliers.forEach((multiplier, i) =>
      rows.push({ label: labels[i] ?? `${i + 1} società`, value: `× ${multiplier} sul totale dei dadi` }),
    );
  }

  rows.push({ label: 'Valore ipoteca', value: money(deed.mortgage), emphasis: true });
  rows.push({ label: 'Costo di riscatto', value: money(Math.round(deed.mortgage * 1.1)), emphasis: true });
  return rows;
}

/** Mini contratto in stile carta titolo di proprietà. */
export function DeedDetails({ space, theme, currency }: { space: ThemeSpace | undefined; theme: Theme; currency: string }) {
  const deed = space?.deed;
  if (!space || !deed) {
    return <p className="deed-details__empty">Dettagli del contratto non disponibili.</p>;
  }
  const color = space.group ? groupColor(theme, space.group) : '#b8862f';
  const textColor = space.group ? groupTextColor(theme, space.group) : '#1c1710';
  const rows = deedRows(space, currency);
  const note =
    deed.kind === 'street'
      ? 'Rendita per numero di edifici:'
      : deed.kind === 'station'
        ? 'Rendita per numero di stazioni possedute:'
        : 'Affitto = totale dei dadi × moltiplicatore:';

  return (
    <div className="deed-details" style={{ '--deed-color': color } as CSSProperties}>
      <div className="deed-details__band" style={{ background: color, color: textColor }}>
        <span>{spaceKindLabel(theme, space)}</span>
        <strong>{formatMoney(deed.price, currency)}</strong>
      </div>
      <p className="deed-details__note">{note}</p>
      <dl className="deed-details__rows">
        {rows.map((row) => (
          <div key={row.label} className={`deed-details__row${row.emphasis ? ' is-emphasis' : ''}`}>
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
