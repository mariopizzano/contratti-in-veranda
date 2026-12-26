import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useGameStore } from '../store/gameStore';

export type OverlayLayer = 'modal' | 'drawer' | 'top' | 'pause';
export type OverlayVariant = 'modal' | 'drawer';
export type OverlaySize = 'sm' | 'md' | 'lg' | 'xl';

const overlayStack: symbol[] = [];

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function visibleFocusable(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return false;
    if (el.closest('[hidden]')) return false;
    return el.getClientRects().length > 0;
  });
}

export interface OverlayProps {
  labelledBy: string;
  describedBy?: string;
  /** null o assente = il pannello non è chiudibile (Escape e click sullo sfondo ignorati). */
  onClose?: (() => void) | null;
  layer?: OverlayLayer;
  variant?: OverlayVariant;
  size?: OverlaySize;
  className?: string;
  children: ReactNode;
  initialFocusRef?: RefObject<HTMLElement | null>;
  role?: 'dialog' | 'alertdialog';
}

/**
 * Pannello modale/drawer accessibile:
 * - portale su document.body, role="dialog", aria-modal
 * - focus automatico all'apertura e ripristino alla chiusura
 * - focus trap (Tab/Shift+Tab) gestito solo dal pannello in cima alla pila
 * - Escape chiude solo se onClose è definito
 */
export function Overlay({
  labelledBy,
  describedBy,
  onClose = null,
  layer = 'modal',
  variant = 'modal',
  size = 'md',
  className = '',
  children,
  initialFocusRef,
  role = 'dialog',
}: OverlayProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef<(() => void) | null>(onClose ?? null);
  onCloseRef.current = onClose ?? null;
  const initialFocusHolder = useRef(initialFocusRef);
  initialFocusHolder.current = initialFocusRef;
  const reducedMotion = useGameStore((s) => s.reducedMotion);
  const stackIdRef = useRef<symbol | null>(null);
  if (stackIdRef.current === null) stackIdRef.current = Symbol('ui-overlay');

  useEffect(() => {
    const stackId = stackIdRef.current;
    const panel = panelRef.current;
    if (!stackId || !panel) return;

    overlayStack.push(stackId);
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const focusTimer = window.setTimeout(() => {
      const currentPanel = panelRef.current;
      if (!currentPanel) return;
      const preferred = initialFocusHolder.current?.current;
      const target =
        preferred && currentPanel.contains(preferred) && !preferred.hasAttribute('disabled')
          ? preferred
          : visibleFocusable(currentPanel)[0] ?? currentPanel;
      target.focus({ preventScroll: true });
    }, 30);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (overlayStack[overlayStack.length - 1] !== stackId) return;
      if (event.key === 'Escape') {
        const close = onCloseRef.current;
        if (close) {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
        return;
      }
      if (event.key !== 'Tab') return;
      const root = panelRef.current;
      if (!root) return;
      const items = visibleFocusable(root);
      if (items.length === 0) {
        event.preventDefault();
        root.focus({ preventScroll: true });
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const activeEl = document.activeElement;
      if (event.shiftKey) {
        if (activeEl === first || activeEl === root || !root.contains(activeEl)) {
          event.preventDefault();
          last.focus();
        }
      } else if (activeEl === last || activeEl === root || !root.contains(activeEl)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);

    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', handleKeyDown, true);
      const index = overlayStack.indexOf(stackId);
      if (index >= 0) overlayStack.splice(index, 1);
      if (previouslyFocused && previouslyFocused.isConnected) {
        window.setTimeout(() => {
          if (previouslyFocused.isConnected) previouslyFocused.focus({ preventScroll: true });
        }, 0);
      }
    };
  }, []);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div className={`ui-overlay ui-overlay--${variant} ui-layer-${layer}${reducedMotion ? ' ui-overlay--static' : ''}`}>
      <div
        className="ui-overlay__backdrop"
        aria-hidden="true"
        onClick={() => {
          onCloseRef.current?.();
        }}
      />
      <div
        ref={panelRef}
        role={role}
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        tabIndex={-1}
        className={`ui-overlay__panel ui-overlay__panel--${variant} ui-overlay__panel--${size} ${className}`.trim()}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

export interface DrawerHeaderProps {
  id: string;
  title: string;
  eyebrow?: string;
  icon?: ReactNode;
  onClose: () => void;
  closeLabel?: string;
}

export function DrawerHeader({ id, title, eyebrow, icon, onClose, closeLabel }: DrawerHeaderProps) {
  return (
    <header className="ui-drawer__head">
      <div className="ui-drawer__heading">
        {eyebrow ? <p className="ui-eyebrow">{eyebrow}</p> : null}
        <h2 id={id} className="ui-drawer__title">
          {icon ? (
            <span className="ui-drawer__title-icon" aria-hidden="true">
              {icon}
            </span>
          ) : null}
          {title}
        </h2>
      </div>
      <button
        type="button"
        className="btn btn-icon btn-ghost ui-drawer__close"
        onClick={onClose}
        aria-label={closeLabel ?? `Chiudi ${title}`}
      >
        <X size={20} aria-hidden="true" />
      </button>
    </header>
  );
}
