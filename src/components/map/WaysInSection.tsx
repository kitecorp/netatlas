import { allWaysInText, WAY_IN_CANNOT_TELL_LINE, WAY_IN_LINE, type PanelWayInLine, type PanelWaysIn } from '@/model/panel-ways-in';
import { ShortLine } from './PanelLines';

/**
 * One way in: its host and path, address or object at the left with what it goes through under it, then a short line
 * drawn as the map draws the Internet's line to the workload, beside its ports. A line netatlas is not sure of takes the
 * map's thin grey look and says cannot tell where the ports would be; why is on the workload's Ways in tab, which the
 * link under the lines opens (the notes above the lines say only what netatlas could not read). The spaces
 * part the pieces in what a screen reader reads; the layout leaves them out.
 */
function WayInLine({ line }: { line: PanelWayInLine }) {
  return (
    <li>
      <span className="line-peer">
        <span className={line.host ? 'mono' : undefined}>{line.text}</span>
        {line.note ? (
          <>
            {' '}
            <span className="panel-note">{line.note}</span>
          </>
        ) : null}
      </span>{' '}
      <span className="line-rule">
        <ShortLine name={line.sure ? WAY_IN_LINE : WAY_IN_CANNOT_TELL_LINE} className={line.sure ? 'line-ways-in' : 'line-ways-in line-cannot-tell'} />
        {line.rule ? (
          <>
            {' '}
            <span className={line.sure ? 'mono line-text-ways-in' : 'mono line-text-cannot-tell'}>{line.rule}</span>
          </>
        ) : null}
      </span>
    </li>
  );
}

/**
 * The Ways in group of a workload's panel: what netatlas could not read, then one line per host and path or per way
 * that leads to the workload by its address only, or the Ways in tab's sentence where none does, and the link to that
 * tab under the lines. Strings and numbers only reach it, so the cluster's objects never go to the browser.
 */
export function WaysInSection({ name, waysIn }: { name: string; waysIn: PanelWaysIn }) {
  return (
    <>
      {waysIn.notes.map((n) => (
        <p key={n} className="panel-note">
          {n}
        </p>
      ))}
      {waysIn.lines.length ? (
        <ul className="panel-lines ways-in-lines">
          {waysIn.lines.map((l) => (
            <WayInLine key={l.key} line={l} />
          ))}
        </ul>
      ) : null}
      {waysIn.empty === null ? null : <p className="empty">{waysIn.empty}</p>}
      {waysIn.href === null ? null : (
        <a className="panel-policy" href={waysIn.href}>
          {allWaysInText(name)}
        </a>
      )}
    </>
  );
}
