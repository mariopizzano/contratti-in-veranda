import { Check, Sparkles } from 'lucide-react';
import type { RoomSettings, ThemeId } from '@monopoly/protocol';
import { THEMES } from '@monopoly/themes';
import { Field, NumberSetting, Switch } from './controls';
import { DURATION_OPTIONS, durationOption, THEME_IDS, TIMER_OPTIONS, themePreviewColors } from './theme';

/* -------------------------------------------------------------------------- */
/*                               ThemeChooser                                 */
/* -------------------------------------------------------------------------- */

export interface ThemeChooserProps {
  value: ThemeId;
  onChange: (themeId: ThemeId) => void;
  disabled?: boolean;
  name?: string;
  legend?: string;
}

/** Scelta del tema come due card visive: palette, monogramma e bande colore. */
export function ThemeChooser({
  value,
  onChange,
  disabled = false,
  name = 'theme-chooser',
  legend = 'Tema del tabellone',
}: ThemeChooserProps) {
  return (
    <fieldset className="theme-chooser" disabled={disabled}>
      <legend className="ui-field__label">{legend}</legend>
      <div className="theme-chooser__grid">
        {THEME_IDS.map((id) => {
          const selected = value === id;
          const theme = THEMES[id];
          const palette = theme?.art?.palette;
          const swatches = themePreviewColors(id);
          const title = id === 'cc' ? 'CC Edition' : 'Monopoly Classico';
          const subtitle = id === 'cc' ? 'Fan in viola e oro' : 'Classico crema e rosso';
          const badge = id === 'cc' ? 'Fan' : 'Consigliato';
          return (
            <label key={id} className={`theme-option${selected ? ' is-selected' : ''} theme-option--${id}`}>
              <input
                type="radio"
                name={name}
                className="sr-only"
                checked={selected}
                onChange={() => onChange(id)}
                disabled={disabled}
              />
              <span className="theme-option__preview" aria-hidden="true">
                <span className="theme-option__board-lines">
                  <i />
                  <i />
                </span>
                <span className={`theme-option__badge${id === 'cc' ? ' theme-option__badge--fan' : ''}`}>
                  {id === 'cc' ? <Sparkles size={10} aria-hidden="true" /> : null}
                  {badge}
                </span>
                <span
                  className="theme-option__mono"
                  style={{ color: id === 'cc' ? '#f1cf7d' : palette?.accent || '#b42318' }}
                >
                  {id === 'cc' ? 'CC' : 'M'}
                </span>
                <span className={`theme-option__radio${selected ? ' is-on' : ''}`}>
                  {selected ? <Check size={12} strokeWidth={3} aria-hidden="true" /> : null}
                </span>
                <span className="theme-option__strips">
                  {swatches.map((color, index) => (
                    <i key={index} style={{ background: color }} />
                  ))}
                </span>
              </span>
              <span className="theme-option__body">
                <span className="theme-option__title">{title}</span>
                <span className="theme-option__sub">{subtitle}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/* -------------------------------------------------------------------------- */
/*                              RoomRulesFields                               */
/* -------------------------------------------------------------------------- */

export function DurationField({
  settings,
  onPatch,
  idPrefix,
}: {
  settings: Pick<RoomSettings, 'timeLimitMinutes' | 'turnLimit'>;
  onPatch: (patch: Partial<RoomSettings>) => void;
  idPrefix: string;
}) {
  const current = durationOption(settings);
  return (
    <Field
      id={`${idPrefix}-duration`}
      label="Durata della partita"
      hint={
        current.value === 'none'
          ? 'Vince l’ultimo che non fallisce: può durare qualche ora.'
          : 'Alla fine vince chi ha il patrimonio più alto.'
      }
    >
      <select
        id={`${idPrefix}-duration`}
        className="ui-select"
        value={current.value}
        onChange={(e) => {
          const next = DURATION_OPTIONS.find((o) => o.value === e.target.value);
          if (next) onPatch({ timeLimitMinutes: next.timeLimitMinutes, turnLimit: next.turnLimit });
        }}
      >
        {DURATION_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

export interface RoomRulesFieldsProps {
  settings: Pick<
    RoomSettings,
    | 'auction'
    | 'freeParkingJackpot'
    | 'doubleGoSalary'
    | 'unlimitedBuildings'
    | 'buildWithoutMonopoly'
    | 'turnTimerSeconds'
    | 'auctionStartBid'
    | 'auctionMinIncrement'
  >;
  onPatch: (patch: Partial<RoomSettings>) => void;
  idPrefix: string;
  currency?: string;
  disabled?: boolean;
}

/** Opzioni regole della casa + parametri asta, condivise tra creazione stanza e lobby. */
export function RoomRulesFields({ settings, onPatch, idPrefix, currency = '€', disabled = false }: RoomRulesFieldsProps) {
  return (
    <div className="rules-fields">
      <Switch
        id={`${idPrefix}-auction`}
        checked={settings.auction}
        onChange={(checked) => onPatch({ auction: checked })}
        disabled={disabled}
        label="Asta obbligatoria"
        description="Chi rifiuta una proprietà la mette subito all’asta."
      />
      <Switch
        id={`${idPrefix}-jackpot`}
        checked={settings.freeParkingJackpot}
        onChange={(checked) => onPatch({ freeParkingJackpot: checked })}
        disabled={disabled}
        label="Jackpot Parcheggio Gratuito"
        description="Tasse e multe si accumulano sul Parcheggio Gratuito."
      />
      <Switch
        id={`${idPrefix}-doublego`}
        checked={settings.doubleGoSalary}
        onChange={(checked) => onPatch({ doubleGoSalary: checked })}
        disabled={disabled}
        label="Doppio stipendio sul VIA esatto"
        description={`Atterrando sul VIA esatto incassi ${currency} 400 invece di ${currency} 200.`}
      />
      <Switch
        id={`${idPrefix}-buildings`}
        checked={settings.unlimitedBuildings}
        onChange={(checked) => onPatch({ unlimitedBuildings: checked })}
        disabled={disabled}
        label="Case e alberghi illimitati"
        description="Se disattivato, la banca ha 32 case e 12 alberghi."
      />
      <Switch
        id={`${idPrefix}-build-without-monopoly`}
        checked={Boolean(settings.buildWithoutMonopoly)}
        onChange={(checked) => onPatch({ buildWithoutMonopoly: checked })}
        disabled={disabled}
        label="Costruzione senza monopolio"
        description="Costruisci anche senza tutte le strade del gruppo, mantenendo l’edificazione uniforme sulle tue proprietà del gruppo. Variante non ufficiale."
      />
      <Field
        id={`${idPrefix}-timer`}
        label="Timer decisioni"
        hint="Per acquisti, aste e carte. “Nessuno” per partite senza fretta."
      >
        <select
          id={`${idPrefix}-timer`}
          className="ui-select"
          value={settings.turnTimerSeconds}
          disabled={disabled}
          onChange={(e) => onPatch({ turnTimerSeconds: Number(e.target.value) })}
        >
          {TIMER_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </Field>
      <div className="field-row">
        <NumberSetting
          id={`${idPrefix}-startbid`}
          label="Offerta iniziale asta"
          value={settings.auctionStartBid}
          min={1}
          max={5000}
          step={1}
          prefix={currency}
          disabled={disabled}
          onCommit={(v) => onPatch({ auctionStartBid: v })}
        />
        <NumberSetting
          id={`${idPrefix}-increment`}
          label="Incremento minimo asta"
          value={settings.auctionMinIncrement}
          min={1}
          max={1000}
          step={1}
          prefix={currency}
          disabled={disabled}
          onCommit={(v) => onPatch({ auctionMinIncrement: v })}
        />
      </div>
    </div>
  );
}
