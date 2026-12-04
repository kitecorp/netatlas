import type { ReactNode } from 'react';
import type { SourceLine } from '@/model/data-sources';
import { DataSources } from './DataSources';
import { LiveStatus, type LiveProps } from './LiveStatus';
import { SearchBox } from './SearchBox';

export interface HeaderProps {
  readonly title: string;
  /** Absent where the header has no search: the editor and Traffic have none, and Outbound's is in its page. */
  readonly search?: { readonly value: string; readonly placeholder: string };
  readonly live: LiveProps;
  /** Where the data comes from, one line per source. */
  readonly sources: readonly SourceLine[];
  /** Controls after the title, such as the editor's policy picker. */
  readonly children?: ReactNode;
}

/**
 * The page's title, the live status, the controls, the search and the data sources. The stylesheet draws the status and
 * the sources at the end of the title's row, in a narrow header too, with the controls and the search under them. The
 * sources come last in the document, as they are drawn last, so the keyboard reaches the controls and the search first.
 */
export function Header({ title, search, live, sources, children }: HeaderProps) {
  return (
    <header className="header">
      <div className="header-lead">
        <h1 className="header-title">{title}</h1>
        <LiveStatus {...live} />
      </div>
      {children}
      {search ? <SearchBox value={search.value} placeholder={search.placeholder} /> : <div className="header-gap" />}
      <DataSources lines={sources} />
    </header>
  );
}
