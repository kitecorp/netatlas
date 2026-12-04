import { LinkPicker } from '@/components/frame/LinkPicker';
import { spanChoices, type Span } from '@/model/span';
import { spanNoteText, type SpanNote } from '@/model/traffic-status';

export interface TimePickerProps {
  /** The page's path, with the cluster's name encoded. */
  readonly path: string;
  /** The page's address parameters, which every choice keeps. */
  readonly query: Readonly<Record<string, string | string[] | undefined>>;
  readonly span: Span;
}

/**
 * The time a page of traffic shows. Each choice is a link to the same page with the other parameters kept, so a choice
 * works with no script, and a reload or a copied address shows the same time. With scripts it keeps the page, as the
 * toolbar's other controls do: full screen, the drawer and the map's view stay.
 */
export function TimePicker({ path, query, span }: TimePickerProps) {
  return <LinkPicker summary={span.summary} menu="Time" choices={spanChoices(path, query, span.key)} stay />;
}

/**
 * Why a chosen time shows no figures, older ones or ones that may be incomplete, then how old the figures shown are
 * (`age`). A failure is drawn as the traffic note's failure is, since the figures may be missing or old; the other
 * notes are plain. Each note says a state that changes while the page is read, so it is said in a status, which is
 * always there: a screen reader hears what is put into a status, not always a status that comes with its words. The
 * age changes at every refresh, so it stands outside the status, or it would be read out again and again. Both are one
 * line of the same look, so when the figures come, the age takes the place the note `Reading` leaves, and nothing
 * under them moves.
 */
export function TimeNote({ note, span, age }: { note: SpanNote | undefined; span: Span; age: string | undefined }) {
  return (
    <>
      <div role="status" className="time-status">
        {note ? <p className={note.kind === 'failed' ? 'banner banner-open' : 'banner'}>{spanNoteText(note, span)}</p> : null}
      </div>
      {age ? <p className="banner">{age}</p> : null}
    </>
  );
}
