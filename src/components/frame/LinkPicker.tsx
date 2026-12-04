import type { ReactNode } from 'react';
import { StayLink } from './StayLink';

export interface PickerChoice {
  readonly label: string;
  readonly href: string;
  readonly current: boolean;
}

export interface LinkPickerProps {
  /** What the closed control shows, such as `All clusters`. */
  readonly summary: ReactNode;
  /** The name of the list of choices. */
  readonly menu: string;
  readonly choices: readonly PickerChoice[];
  /** The policy picker's look: no frame, names in monospace. */
  readonly plain?: boolean;
  /** What a screen reader calls the closed control, where its text alone does not say what it picks. */
  readonly label?: string;
  /** A drawing before the summary's words, which the stylesheet shows where the words have no room, as in a folded menu. */
  readonly icon?: ReactNode;
  /**
   * Whether a choice keeps the page and only changes its address, as a choice of time does; a choice that opens another
   * page (another cluster, another policy) loads it as a link does.
   */
  readonly stay?: boolean;
}

/** A disclosure with one link per choice, so it works without JavaScript. */
export function LinkPicker({ summary, menu, choices, plain = false, label, icon, stay = false }: LinkPickerProps) {
  return (
    <details className={plain ? 'picker picker-plain' : 'picker'}>
      <summary aria-label={label}>
        {icon}
        {summary}
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className="chevron">
          <path d="M2.5 4.5 L6 8 L9.5 4.5" />
        </svg>
      </summary>
      <ul className="picker-menu" aria-label={menu}>
        {choices.map((c) => (
          <li key={c.href}>
            {stay ? (
              <StayLink href={c.href} current={c.current} {...(plain ? { className: 'mono' } : {})}>
                {c.label}
              </StayLink>
            ) : (
              <a href={c.href} aria-current={c.current ? 'page' : undefined} className={plain ? 'mono' : undefined}>
                {c.label}
              </a>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
