'use client';

import Link from 'next/link';
import { boxText, RESTRICTED_MARK, RESTRICTED_VULNERABLE_MARK, spokenMark, VULNERABLE_MARK, VULNERABLE_TITLE, type FlowNode } from '@/model/flow';
import { tileLinesName, tileLinesText, type TileLines } from '@/model/line-counts';
import { useDrawer } from './Drawer';

/**
 * What a workload's box, or the Internet's, shows: on the map as a node, and in the Grid as a tile. A type, not an
 * interface, since React Flow takes a node's data only as an object type it can index.
 */
export type WorkloadBoxData = {
  readonly label: string;
  readonly sub: string;
  readonly tone: FlowNode['tone'];
  readonly marks: readonly string[];
  /** Where choosing it leads: the same map with the drawer open on it. Absent on the traffic view, whose nodes open nothing. */
  readonly href?: string;
  readonly selected: boolean;
  readonly highlighted: boolean;
};

export interface WorkloadBoxProps {
  /** The node's id: a workload's `<namespace>/<kind>/<name>`, or the Internet's. */
  readonly id: string;
  readonly outside: boolean;
  readonly data: WorkloadBoxData;
  /** A tile's lines in and out, which the Grid shows since it draws no line; the map's node has none. */
  readonly lines?: TileLines;
}

/**
 * A mark's look. Each vulnerable mark carries the red dot, with its words in full as its tooltip; the restricted mark is
 * green with a shield; any other mark is in amber, saying what is still allowed, or, as `not all evaluated`, that a rule
 * netatlas does not evaluate decides some of its calls: both ask a person to look at the panel.
 */
function markLook(mark: string): { readonly className: string; readonly title?: string } {
  if (mark === VULNERABLE_MARK) return { className: 'map-node-mark map-node-mark-vulnerable', title: VULNERABLE_TITLE };
  if (mark === RESTRICTED_VULNERABLE_MARK) return { className: 'map-node-mark map-node-mark-vulnerable', title: spokenMark(mark) };
  if (mark === RESTRICTED_MARK) return { className: 'map-node-mark map-node-mark-restricted' };
  return { className: 'map-node-mark' };
}

/**
 * A workload's box, or the Internet's: its name, what covers it, the marks of what it leaves open (rules with no peers,
 * sides no policy restricts) or that it is restricted both ways, and whether it is vulnerable. The map's node and the
 * Grid's tile are this one box, so both say the same and both open the drawer on it.
 */
export function WorkloadBox({ id, outside, data, lines }: WorkloadBoxProps) {
  const drawer = useDrawer();
  const className = ['map-node', `map-node-${outside ? 'outside' : data.tone}`, data.selected ? 'map-node-selected' : '', data.highlighted ? 'map-node-match' : '']
    .filter(Boolean)
    .join(' ');
  // The server sized the box for these lines (boxLines), so the box draws them as given, none of them wrapping.
  const text = boxText(data);
  const linesText = lines ? tileLinesText(lines) : undefined;
  // Each drawn line is a block, so the text a screen reader builds from them puts a space where a line breaks
  // (`local-path- provisioner`). The box gives its whole text once for assistive technology and hides the drawn lines
  // from it, so a link is named by that text too.
  const body = (
    <>
      <b title={data.label} aria-hidden="true">
        <TextLines lines={text.name} />
      </b>
      <span className="map-node-sub" aria-hidden="true">
        <TextLines lines={text.sub} />
      </span>
      {data.marks.map((m, i) => (
        <span key={m} aria-hidden="true" {...markLook(m)}>
          <TextLines lines={text.marks[i] ?? []} />
        </span>
      ))}
      {linesText ? (
        <span className="tile-lines" aria-hidden="true">
          {linesText}
        </span>
      ) : null}
      <span className="visually-hidden">{[data.label, data.sub, ...data.marks.map(spokenMark)].join(' ') + (linesText && lines ? tileLinesName(lines) : '')}</span>
    </>
  );
  if (!data.href) return <div className={className}>{body}</div>;
  return (
    // Choosing a box opens the drawer on it, the box already chosen too; a press that opens a new tab leaves it be.
    <Link
      href={data.href}
      scroll={false}
      className={className}
      data-workload={id}
      aria-current={data.selected ? 'true' : undefined}
      onClick={(event) => {
        if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) drawer?.open(id);
      }}
    >
      {body}
    </Link>
  );
}

/** A text on the lines boxText gives it, each a block of its own that does not wrap. Two lines may hold the same text, so each is keyed by its place. */
function TextLines({ lines }: { readonly lines: readonly string[] }) {
  return lines.map((line, i) => (
    <span key={i} className="map-node-line">
      {line}
    </span>
  ));
}
