import { useEffect, useState, type CSSProperties } from 'react';
import { Building2, Home } from 'lucide-react';
import type { Theme, ThemeSpace } from '@monopoly/protocol';
import { getCachedThemeArt } from '../theme-art';
import { currencyOf, formatMoney, groupColor, groupTextColor, spaceKindLabel } from './theme';

/* -------------------------------------------------------------------------- */
/*                     Immagine contratto (theme-art cache)                   */
/* -------------------------------------------------------------------------- */

const imageCache = new Map<string, string>();
const failedKeys = new Set<string>();

/** Chiave stabile della carta contratto: tema + casella. */
export function deedImageKey(theme: Theme, space: ThemeSpace): string {
  return `${theme.id}:${space.index}:${space.type}:${space.name}`;
}

/**
 * Data URL PNG della carta contratto 600×900 generata da theme-art, con cache per tema+casella.
 * Restituisce null se il canvas non è disponibile (es. test in Node) o la generazione fallisce.
 */
export function getDeedCardImage(theme: Theme, space: ThemeSpace): string | null {
  const key = deedImageKey(theme, space);
  const hit = imageCache.get(key);
  if (hit) return hit;
  if (failedKeys.has(key)) return null;
  if (typeof document === 'undefined') return null;
  try {
    const card = getCachedThemeArt(theme).deedCard?.(space);
    if (!card) {
      failedKeys.add(key);
      return null;
    }
    const url = card.toDataURL('image/png');
    if (!url || url === 'data:,') {
      failedKeys.add(key);
      return null;
    }
    imageCache.set(key, url);
    return url;
  } catch {
    failedKeys.add(key);
    return null;
  }
}

/**
 * Hook per l'immagine del contratto: usa subito la cache, altrimenti genera al frame successivo
 * così la schermata compare senza blocchi. `loading` è true finché la generazione non è conclusa.
 */
export function useDeedCardImage(
  theme: Theme,
  space: ThemeSpace | undefined,
): { url: string | null; loading: boolean } {
  const key = space ? deedImageKey(theme, space) : '';
  const [state, setState] = useState<{ key: string; url: string | null }>(() => ({
    key,
    url: key ? imageCache.get(key) ?? null : null,
  }));

  useEffect(() => {
    if (!space || !key) return undefined;
    if (imageCache.has(key) || failedKeys.has(key)) {
      const cached = imageCache.get(key) ?? null;
      setState((prev) => (prev.key === key && prev.url === cached ? prev : { key, url: cached }));
      return undefined;
    }
    let cancelled = false;
    // Differisce la generazione al frame successivo: la schermata compare subito.
    const timer = window.setTimeout(() => {
      const next = getDeedCardImage(theme, space);
      if (!cancelled) setState({ key, url: next });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [theme, space, key]);

  const cached = key ? imageCache.get(key) ?? null : null;
  if (cached) return { url: cached, loading: false };
  if (!space) return { url: null, loading: false };
  if (state.key === key) return { url: state.url, loading: false };
  return { url: null, loading: true };
}

/* -------------------------------------------------------------------------- */
/*                          Fallback DOM del contratto                        */
/* -------------------------------------------------------------------------- */

/** Contratto in DOM (usato solo se il canvas 2D non è disponibile). */
export function DeedCardFallback({ theme, space }: { theme: Theme; space: ThemeSpace }) {
  const currency = currencyOf(theme);
  const deed = space.deed;
  const band = space.group ? groupColor(theme, space.group) : '#b8862f';
  const bandText = space.group ? groupTextColor(theme, space.group) : '#1c1710';
  const rows: Array<{ label: string; value: string }> = [];
  if (deed) {
    if (deed.kind === 'street') {
      const labels = ['Solo terreno', '1 casa', '2 case', '3 case', '4 case', 'Albergo'];
      deed.rent.forEach((rent, i) =>
        rows.push({ label: labels[i] ?? `Livello ${i}`, value: formatMoney(rent, currency) }),
      );
      rows.push({ label: 'Casa/Albergo', value: formatMoney(deed.houseCost, currency) });
    } else if (deed.kind === 'station') {
      const labels = ['1 stazione', '2 stazioni', '3 stazioni', '4 stazioni'];
      deed.rent.forEach((rent, i) =>
        rows.push({ label: labels[i] ?? `${i + 1} stazioni`, value: formatMoney(rent, currency) }),
      );
    } else {
      const labels = ['1 società', '2 società'];
      deed.multipliers.forEach((multiplier, i) =>
        rows.push({ label: labels[i] ?? `${i + 1} società`, value: `× ${multiplier} dadi` }),
      );
    }
    rows.push({ label: 'Ipoteca', value: formatMoney(deed.mortgage, currency) });
  }

  return (
    <div className="deed-fallback" role="img" aria-label={`Carta contratto di ${space.name}`}>
      <div className="deed-fallback__band" style={{ background: band, color: bandText }}>
        <span>{spaceKindLabel(theme, space)}</span>
        {deed ? <strong>{formatMoney(deed.price, currency)}</strong> : null}
      </div>
      <div className="deed-fallback__body">
        <p className="deed-fallback__name">{space.name}</p>
        {rows.length ? (
          <dl className="deed-fallback__rows">
            {rows.map((row) => (
              <div key={row.label} className="deed-fallback__row">
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                              DeedCardView                                  */
/* -------------------------------------------------------------------------- */

export interface DeedCardViewProps {
  theme: Theme;
  space: ThemeSpace;
  /** Livello edifici: 0..4 case, 5 = albergo. */
  houses?: number;
  mortgaged?: boolean;
  /** true se il gruppo è completo: cornice evidenziata con il colore d'accento. */
  complete?: boolean;
  /** Colore del bordo (es. colore del giocatore proprietario). */
  accentColor?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  /** Testo alternativo dell'immagine; stringa vuota se la carta è dentro un pulsante etichettato. */
  imageAlt?: string;
}

/**
 * Carta contratto visiva: immagine reale theme-art (600×900) con overlay di stato
 * (badge edifici 0–5, timbro IPOTECATA, cornice d'accento per gruppo completo, bordo colore).
 */
export function DeedCardView({
  theme,
  space,
  houses = 0,
  mortgaged = false,
  complete = false,
  accentColor,
  size = 'md',
  className = '',
  imageAlt,
}: DeedCardViewProps) {
  const { url, loading } = useDeedCardImage(theme, space);
  const level = Math.max(0, Math.min(5, Math.round(houses)));
  const classes = [
    'deed-card',
    `deed-card--${size}`,
    complete ? 'is-complete' : '',
    mortgaged ? 'is-mortgaged' : '',
    accentColor ? 'has-accent' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  const style = accentColor ? ({ '--deed-accent': accentColor } as CSSProperties) : undefined;

  return (
    <div className={classes} style={style}>
      <div className="deed-card__frame">
        {url ? (
          <img
            className="deed-card__img"
            src={url}
            alt={imageAlt ?? `Carta contratto di ${space.name}`}
            draggable={false}
            decoding="async"
            loading="lazy"
          />
        ) : loading ? (
          <div className="deed-card__placeholder" aria-hidden="true">
            <span
              className="deed-card__placeholder-band"
              style={{ background: space.group ? groupColor(theme, space.group) : 'var(--brass-500)' }}
            />
            <span className="deed-card__placeholder-name">{space.name}</span>
            <span className="deed-card__placeholder-note">Caricamento carta…</span>
          </div>
        ) : (
          <DeedCardFallback theme={theme} space={space} />
        )}

        <span className="deed-pips" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <span key={`house-${i}`} className={`deed-pips__slot${i < Math.min(level, 4) ? ' is-on' : ''}`}>
              <Home size={12} strokeWidth={2.6} />
            </span>
          ))}
          <span className={`deed-pips__slot deed-pips__slot--hotel${level >= 5 ? ' is-on' : ''}`}>
            <Building2 size={12} strokeWidth={2.6} />
          </span>
        </span>

        {mortgaged ? <span className="deed-card__stamp">IPOTECATA</span> : null}
      </div>
    </div>
  );
}
