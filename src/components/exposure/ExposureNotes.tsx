import { GrantHints } from '@/components/findings/FindingsState';
import { EXPOSURE_RULES_LINE } from '@/model/exposure-page';
import type { GrantHint } from '@/server/views';

export interface ExposureNotesProps {
  /** The lines to show, one banner each: the Exposure page adds whether the cluster serves a Gateway API at all. */
  readonly notes: readonly string[];
  /** The commands that grant the new rules (`grantHintsOnce`): none where the role refused no kind the ways rest on. */
  readonly hints: readonly GrantHint[];
}

/**
 * Above the filters, what the ways in cannot show: each kind netatlas could not read, so a missing kind never reads as
 * none of it, on the Exposure page and on the Workloads list, whose Ways in cells rest on the same kinds. Where the role
 * refused a kind, the commands that grant the new rules follow; a cluster added on the page has none, and its setup
 * note above the page says what to do.
 */
export function ExposureNotes({ notes, hints }: ExposureNotesProps) {
  return (
    <>
      {notes.map((n) => (
        <p key={n} className="banner">
          {n}
        </p>
      ))}
      {/* The line ends in a colon that leads into the commands, so it stands only where commands follow it. */}
      {hints.length ? (
        <>
          <p className="muted findings-lead">{EXPOSURE_RULES_LINE}</p>
          <GrantHints hints={hints} />
        </>
      ) : null}
    </>
  );
}
