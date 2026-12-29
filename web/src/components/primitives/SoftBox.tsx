import type { ComponentPropsWithRef, CSSProperties, ReactNode } from 'react';

export interface SoftBoxProps extends Omit<ComponentPropsWithRef<'div'>, 'style'> {
  /** The box around the list: its ground, corners, highest size and place. */
  box: CSSProperties;
  padding: CSSProperties['padding'];
  gap?: number;
  children: ReactNode;
}

/**
 * A list on a ground of its own that scrolls with soft edges (styles/soft-edges.css). The box and the list are two
 * elements, so the rows fade and the box keeps its ground and corners. Everything but `box` goes to the list.
 */
export function SoftBox({ box, padding, gap = 0, className, children, ...rest }: SoftBoxProps) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        overflow: 'hidden',
        boxSizing: 'border-box',
        ...box,
      }}
    >
      <div
        {...rest}
        className={className ? `sink-soft-edges ${className}` : 'sink-soft-edges'}
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap,
          padding,
          minHeight: 0,
          overflowY: 'auto',
        }}
      >
        {children}
      </div>
    </div>
  );
}
