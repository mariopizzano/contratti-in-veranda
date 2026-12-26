import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CircleAlert, CircleCheck, Info } from 'lucide-react';

/* -------------------------------------------------------------------------- */
/*                                   Field                                    */
/* -------------------------------------------------------------------------- */

export interface FieldProps {
  id: string;
  label: string;
  hint?: string;
  error?: string | null;
  className?: string;
  children: ReactNode;
}

export function Field({ id, label, hint, error, className = '', children }: FieldProps) {
  return (
    <div className={`ui-field ${className}`.trim()}>
      <label htmlFor={id} className="ui-field__label">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="ui-field__error" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="ui-field__hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                                 FormNotice                                 */
/* -------------------------------------------------------------------------- */

export interface FormNoticeProps {
  tone?: 'info' | 'warn' | 'error' | 'success';
  children: ReactNode;
  id?: string;
  role?: 'alert' | 'status' | 'note';
  className?: string;
}

export function FormNotice({ tone = 'info', children, id, role, className = '' }: FormNoticeProps) {
  const Icon = tone === 'warn' || tone === 'error' ? CircleAlert : tone === 'success' ? CircleCheck : Info;
  return (
    <p id={id} className={`form-notice form-notice--${tone} ${className}`.trim()} role={role}>
      <Icon size={16} aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

/* -------------------------------------------------------------------------- */
/*                                   Switch                                   */
/* -------------------------------------------------------------------------- */

export interface SwitchProps {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}

export function Switch({ id, checked, onChange, label, description, disabled = false }: SwitchProps) {
  return (
    <div className={`ui-switch-row${disabled ? ' is-disabled' : ''}`}>
      <span className="ui-switch-row__text">
        <span id={`${id}-label`} className="ui-switch-row__label">
          {label}
        </span>
        {description ? (
          <span id={`${id}-desc`} className="ui-switch-row__desc">
            {description}
          </span>
        ) : null}
      </span>
      <button
        type="button"
        id={id}
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-label`}
        aria-describedby={description ? `${id}-desc` : undefined}
        disabled={disabled}
        className={`ui-switch${checked ? ' is-on' : ''}`}
        onClick={() => onChange(!checked)}
      >
        <span className="ui-switch__thumb" aria-hidden="true" />
      </button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                                 Segmented                                  */
/* -------------------------------------------------------------------------- */

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: string;
}

export interface SegmentedProps<T extends string | number> {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  label: string;
  className?: string;
}

export function Segmented<T extends string | number>({ options, value, onChange, label, className = '' }: SegmentedProps<T>) {
  return (
    <div className={`ui-segmented ${className}`.trim()} role="group" aria-label={label}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={String(option.value)}
            type="button"
            className={`ui-segmented__btn${active ? ' is-active' : ''}`}
            aria-pressed={active}
            onClick={() => {
              if (!active) onChange(option.value);
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                              NumberSetting                                 */
/* -------------------------------------------------------------------------- */

export interface NumberSettingProps {
  id: string;
  label: string;
  value: number;
  onCommit: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  prefix?: string;
  hint?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Campo numerico che salva onBlur / Invio (evita una richiesta per ogni tasto).
 * Reset automatico al valore del server se la modifica viene rifiutata.
 */
export function NumberSetting({
  id,
  label,
  value,
  onCommit,
  min,
  max,
  step = 1,
  prefix,
  hint,
  disabled = false,
  className = '',
}: NumberSettingProps) {
  const [draft, setDraft] = useState(String(value));
  const focusedRef = useRef(false);
  const pendingRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const valueRef = useRef(value);
  valueRef.current = value;

  useEffect(() => {
    if (pendingRef.current !== null && value === pendingRef.current) {
      pendingRef.current = null;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    }
    if (!focusedRef.current && pendingRef.current === null) {
      setDraft(String(value));
    }
  }, [value]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const commit = () => {
    const parsed = Number.parseInt(draft, 10);
    if (!Number.isFinite(parsed)) {
      setDraft(String(valueRef.current));
      return;
    }
    const clamped = Math.min(max, Math.max(min, parsed));
    const aligned = Math.min(max, Math.max(min, Math.round((clamped - min) / step) * step + min));
    setDraft(String(aligned));
    if (aligned === valueRef.current) return;
    pendingRef.current = aligned;
    onCommit(aligned);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      if (pendingRef.current === aligned) {
        pendingRef.current = null;
        if (!focusedRef.current) setDraft(String(valueRef.current));
      }
    }, 1500);
  };

  return (
    <div className={`ui-field ${className}`.trim()}>
      <label htmlFor={id} className="ui-field__label">
        {label}
      </label>
      <div className={`ui-number${prefix ? ' has-prefix' : ''}`}>
        {prefix ? (
          <span className="ui-number__prefix" aria-hidden="true">
            {prefix}
          </span>
        ) : null}
        <input
          id={id}
          className="ui-input"
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={step}
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => {
            focusedRef.current = true;
            e.currentTarget.select();
          }}
          onBlur={() => {
            focusedRef.current = false;
            commit();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          aria-describedby={hint ? `${id}-hint` : undefined}
        />
      </div>
      {hint ? (
        <p id={`${id}-hint`} className="ui-field__hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
