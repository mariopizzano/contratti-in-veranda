import type { SVGProps } from 'react';
import type { TokenId } from '@monopoly/protocol';
import { TOKEN_SHAPES } from './tokenShapes';

type GlyphProps = Omit<SVGProps<SVGSVGElement>, 'id'>;

/** Pedina stilizzata (SVG monocromatico, eredita color: currentColor). */
export function TokenGlyph({ id, ...rest }: { id: TokenId } & GlyphProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {(TOKEN_SHAPES[id] ?? TOKEN_SHAPES.tophat).map((s, i) =>
        'd' in s ? (
          <path key={i} d={s.d} />
        ) : (
          <ellipse key={i} cx={s.cx} cy={s.cy} rx={s.rx} ry={s.ry} {...(s.filled ? { fill: 'currentColor', stroke: 'none' } : {})} />
        ),
      )}
    </svg>
  );
}
