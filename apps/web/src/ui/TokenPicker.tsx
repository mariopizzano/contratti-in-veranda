import { useId } from 'react';
import { Check, Shuffle } from 'lucide-react';
import { TOKEN_IDS, type Theme, type TokenId } from '@monopoly/protocol';
import { TokenGlyph } from './tokens';
import { tokenName } from './theme';

export interface TokenPickerProps {
  /** Tema per i nomi delle pedine (fallback italiano automatico). */
  theme: Theme;
  value: TokenId | null;
  onChange: (tokenId: TokenId | null) => void;
  label: string;
  /** Permette di non scegliere (voce "Casuale"). */
  optional?: boolean;
  /** Pedine occupate da altri giocatori: tokenId -> nome di chi la usa. */
  takenBy?: Partial<Record<TokenId, string>>;
  disabled?: boolean;
  compact?: boolean;
  hideLabel?: boolean;
  name?: string;
  className?: string;
}

/**
 * Selettore pedina accessibile (radio group nativo: navigazione con frecce,
 * focus visibile, annuncio dello stato "occupato"). Le tessere mostrano
 * silhouette e nome della pedina.
 */
export function TokenPicker({
  theme,
  value,
  onChange,
  label,
  optional = false,
  takenBy,
  disabled = false,
  compact = false,
  hideLabel = false,
  name,
  className = '',
}: TokenPickerProps) {
  const autoName = useId();
  const groupName = name ?? `token-${autoName}`;

  return (
    <fieldset
      className={`token-picker token-picker--salon${compact ? ' is-compact' : ''} ${className}`.trim()}
      disabled={disabled}
    >
      <legend className={hideLabel ? 'sr-only' : 'ui-field__label'}>{label}</legend>
      <div className="token-picker__grid">
        {optional ? (
          <label className={`token-option token-option--any${value === null ? ' is-selected' : ''}`}>
            <input
              type="radio"
              name={groupName}
              className="sr-only"
              checked={value === null}
              onChange={() => onChange(null)}
              disabled={disabled}
            />
            <span className="token-option__medal" aria-hidden="true">
              <span className="token-option__glyph">
                <Shuffle size={20} />
              </span>
            </span>
            <span className="token-option__name">Casuale</span>
            <span className="token-option__taken">prima libera</span>
            {value === null ? (
              <span className="token-option__selected-mark" aria-hidden="true">
                <Check className="token-option__check" size={12} strokeWidth={3} />
              </span>
            ) : null}
          </label>
        ) : null}
        {TOKEN_IDS.map((id) => {
          const selected = value === id;
          const owner = takenBy?.[id];
          const taken = Boolean(owner) && !selected;
          const nameLabel = tokenName(theme, id);
          return (
            <label
              key={id}
              className={`token-option${selected ? ' is-selected' : ''}${taken ? ' is-taken' : ''}`}
              title={taken ? `${nameLabel} — occupata da ${owner}` : nameLabel}
            >
              <input
                type="radio"
                name={groupName}
                className="sr-only"
                checked={selected}
                onChange={() => onChange(id)}
                disabled={disabled || taken}
              />
              <span className="token-option__medal" aria-hidden="true">
                <span className="token-option__glyph">
                  <TokenGlyph id={id} />
                </span>
              </span>
              <span className="token-option__name">{nameLabel}</span>
              {taken ? (
                <span className="token-option__taken">
                  {compact ? 'occupata' : `occupata da ${owner}`}
                  {compact ? <span className="sr-only"> da {owner}</span> : null}
                </span>
              ) : null}
              {selected ? (
                <span className="token-option__selected-mark" aria-hidden="true">
                  <Check className="token-option__check" size={12} strokeWidth={3} />
                </span>
              ) : null}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
