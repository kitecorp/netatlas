import type { ReactNode } from 'react';
import { LiveStatus, type LiveProps } from './LiveStatus';
import { SearchBox } from './SearchBox';

export interface HeaderProps {
  readonly title: string;
  /** Absent on the pages with no search, such as the editor and the Traffic page, whose search is in Outbound. */
  readonly search?: { readonly value: string; readonly placeholder: string };
  readonly live: LiveProps;
  /** Controls after the title, such as the editor's policy picker. */
  readonly children?: ReactNode;
}

/**
 * The page's title, the search and the live status. The title and the status are held together so that, in a header
 * too narrow for one row, the status stays on the title's row and the controls go under them, rather than the status
 * wrapping onto a row of its own; in a wide header the status still ends the row.
 */
export function Header({ title, search, live, children }: HeaderProps) {
  return (
    <header className="header">
      <div className="header-lead">
        <h1 className="header-title">{title}</h1>
        <LiveStatus {...live} />
      </div>
      {children}
      {search ? <SearchBox value={search.value} placeholder={search.placeholder} /> : <div className="header-gap" />}
    </header>
  );
}
