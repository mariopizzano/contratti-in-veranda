import { Link } from 'react-router-dom';

/** Marchio del club con monogramma: funge anche da link alla home. */
export function BrandLink({ compact = false }: { compact?: boolean }) {
  return (
    <Link
      to="/"
      className={`brand${compact ? ' brand--compact' : ''}`}
      aria-label="Monopoly 3D — Torna alla home"
    >
      <span className="brand__mark" aria-hidden="true">
        <span className="brand__mark-m">M</span>
      </span>
      <span className="brand__text">
        <span className="brand__name">Monopoly 3D</span>
        <span className="brand__sub">{'Fan Edition'}</span>
      </span>
    </Link>
  );
}
