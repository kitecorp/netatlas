import { GrantHints } from '@/components/findings/FindingsState';
import { NoteText, ReadAt, Timed } from '@/components/map/KubescapeSection';
import {
  BEHAVIOUR_LEAD,
  behaviourCards,
  behaviourLists,
  containerSentence,
  listsNotRead,
  profileNotShown,
  type BehaviourCard,
  type BehaviourItem,
  type BehaviourList,
  type ContainerEntry,
} from '@/model/behaviour';
import type { ConnectionsNote } from '@/model/connections-note';
import type { ProfileDetails } from '@/server/findings-details';
import type { GrantHint } from '@/server/views';

/** An item: its name, and beside it what goes with it, such as a program's arguments. */
function Item({ item }: { item: BehaviourItem }) {
  return (
    <li>
      <span>{item.text}</span>
      {item.detail ? (
        <>
          {' '}
          <span className="args">{item.detail}</span>
        </>
      ) : null}
    </li>
  );
}

/** The items of a list: one line of names for system calls and capabilities, else one item under the other. */
function Items({ items, joined }: { items: readonly BehaviourItem[]; joined: boolean }) {
  if (joined) return <p className="behaviour-joined">{items.map((i) => i.text).join(', ')}</p>;
  return (
    <ul className="behaviour-list">
      {items.map((item, i) => (
        // The same path may be written twice, once per flags, so the place in the list tells the items apart.
        <Item key={`${i} ${item.text}`} item={item} />
      ))}
    </ul>
  );
}

/** A list with its title and count, the first items, the others behind a disclosure, or why it is empty. */
function List({ list }: { list: BehaviourList }) {
  return (
    <div className="behaviour-part">
      <h4 className="panel-subtitle">
        {list.title}
        {list.line ? (
          <>
            {' '}
            <span className="behaviour-count">{list.line}</span>
          </>
        ) : null}
      </h4>
      {list.empty ? (
        <p className="muted behaviour-empty">{list.empty}</p>
      ) : (
        <>
          <Items items={list.shown} joined={list.joined} />
          {list.more ? (
            <details className="more-paths">
              <summary>{list.more}</summary>
              <Items items={list.held} joined={list.joined} />
            </details>
          ) : null}
          {list.beyond ? <p className="muted behaviour-empty">{list.beyond}</p> : null}
        </>
      )}
    </div>
  );
}

/**
 * The card's search: a GET form to the tab with the container in `in`, so it filters only this card, sent by Enter or
 * the button, without scripts. The card's heading in the field's and the button's names, hidden from sight, tells the
 * cards' searches apart in a list of fields or of buttons.
 */
function CardSearch({ action, card, query }: { action: string; card: BehaviourCard; query: string }) {
  return (
    <form className="behaviour-search" action={action} method="get">
      <input type="hidden" name="in" value={card.container} />
      <label className="search">
        Search<span className="visually-hidden"> {card.heading}</span>
        <input type="search" name="q" defaultValue={query} placeholder="path, argument or name" />
      </label>
      <button type="submit" className="button">
        Search<span className="visually-hidden"> {card.heading}</span>
      </button>
    </form>
  );
}

/** What a card shows of one of its records: its lists, why they are not shown, or why they were not asked for. */
function RecordPart({ card, profile, details, query }: { card: BehaviourCard; profile: string; details: ReadonlyMap<string, ProfileDetails>; query: string }) {
  const d = details.get(profile);
  // Nothing is asked while Kubescape is not answering, and the card's sentence is from its last read.
  if (!d) return <p className="muted">{listsNotRead(card.container)}</p>;
  if (d.kind !== 'read') return <p className="muted">{profileNotShown(d.kind, card.container, 'reason' in d ? d.reason : null)}</p>;
  return behaviourLists(d.behaviour, query).map((list) => <List key={list.title} list={list} />);
}

function ContainerCard({ card, index, details, action, query }: { card: BehaviourCard; index: number; details: ReadonlyMap<string, ProfileDetails>; action: string; query: string }) {
  // A search finds only in lists netatlas read, so a card without one has none, and its sentence points at no list.
  const lists = card.profiles.some((p) => details.get(p.uid)?.kind === 'read');
  const { sentence, until, also } = containerSentence(card.container, card.profiles, card.unreadable, lists);
  const id = `behaviour-card-${index}`;
  return (
    <section className="container-card" aria-labelledby={id}>
      <div className="container-head">
        <div className="container-id">
          <h3 className="container-name" id={id}>
            {card.heading}
          </h3>
          <p className="behaviour-sentence">
            <Timed text={sentence} until={until} />
          </p>
          {also ? <p className="behaviour-sentence">{also}</p> : null}
        </div>
      </div>
      <div className="container-body">
        {lists ? <CardSearch action={action} card={card} query={query} /> : null}
        {card.profiles.map((p) => (
          <RecordPart key={p.uid} card={card} profile={p.uid} details={details} query={query} />
        ))}
      </div>
    </section>
  );
}

export interface BehaviourProps {
  /** What the page says about the connections Kubescape saw (`connectionsNote`). */
  readonly note: ConnectionsNote;
  readonly hints: readonly GrantHint[];
  /** The workload's containers while the note shows records (`containerRecords`). */
  readonly entries: readonly ContainerEntry[];
  /** What asking for each current profile gave, by the profile's uid; empty while the connections are not read. */
  readonly details: ReadonlyMap<string, ProfileDetails>;
  /** The card a search filters (`behaviourSearch`). */
  readonly search: { readonly container: string | null; readonly query: string };
  /** The tab's own address, which each card's search is sent to. */
  readonly action: string;
  /** The tab's last line (`behaviourLastLine`). */
  readonly lastLine: string;
}

/**
 * The Behaviour tab: what Kubescape's node agent saw each container do while it learned it, one card per container. In
 * place of the cards, the note on the connections where it shows no record, as the map's section of Kubescape says it.
 */
export function Behaviour({ note, hints, entries, details, search, action, lastLine }: BehaviourProps) {
  return (
    <section className="section behaviour" aria-labelledby="behaviour-title">
      <h2 id="behaviour-title" className="side-title">
        Behaviour
      </h2>
      <p className="muted findings-lead">{BEHAVIOUR_LEAD}</p>
      {note.kind === 'none' ? (
        <>
          <p className="muted findings-lead">
            <NoteText note={note} />
          </p>
          {note.grant ? <GrantHints hints={hints} /> : null}
        </>
      ) : (
        <>
          {note.above ? <p className="warn-text findings-lead">{note.above}</p> : null}
          {note.readAt ? (
            <p className="muted findings-lead">
              <ReadAt iso={note.readAt} />
            </p>
          ) : null}
          <div className="container-list">
            {behaviourCards(entries).map((card, i) => (
              <ContainerCard key={card.key} card={card} index={i} details={details} action={action} query={search.container === card.container ? search.query : ''} />
            ))}
          </div>
          <p className="muted findings-lead">{lastLine}</p>
        </>
      )}
    </section>
  );
}
