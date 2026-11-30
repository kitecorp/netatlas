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

/** The page's title, the search and the live status. */
export function Header({ title, search, live, children }: HeaderProps) {
  return (
    <header className="header">
      <h1 className="header-title">{title}</h1>
      {children}
      {search ? <SearchBox value={search.value} placeholder={search.placeholder} /> : <div className="header-gap" />}
      <LiveStatus {...live} />
    </header>
  );
}
