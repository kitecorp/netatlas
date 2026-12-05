import type { BlockRow, RuleBlock as Block } from '@/model/access-page';
import { gradeLook } from './AccessOverview';

/** The Subject cell: the kind, the name as written, then what netatlas knows of a group's members; a role nothing binds has no subject. */
function SubjectCell({ subject }: { subject: BlockRow['subject'] }) {
  if (subject === null) return <span className="muted">nothing binds it</span>;
  return (
    <>
      <span className="tree-kind">{subject.kind}</span> <span className="mono">{subject.name}</span>
      {subject.notes.map((note) => (
        <span key={note} className="cell-note">
          {note}
        </span>
      ))}
    </>
  );
}

/**
 * What an account's row adds under it: the workloads that run as it, each a link to its Access tab with its marks, and
 * Kubescape's record of the account. A row of its own, so the Subject cell holds the subject alone, and inside the
 * table's box, so it scrolls with the row it belongs to. The row has no header of its own, so its cell names the
 * account's as its header: by the table alone it would read as one more subject under the Subject column.
 */
function RunsAsRow({ row, subjectId }: { row: BlockRow; subjectId: string }) {
  if (row.workloads === null && row.kubescape === null) return null;
  return (
    <tr className="runs-as-row">
      <td colSpan={3} headers={subjectId}>
        <div className="runs-as">
          {row.workloads ? (
            <>
              <span className="eyebrow">Workloads that run as it</span>
              {row.workloads.items.map((w) => (
                <span key={w.href} className="runs-as-item">
                  <a className="mono" href={w.href}>
                    {w.text}
                  </a>
                  {w.marks.map((m) => (
                    <span key={m} className={m === 'open' ? 'badge-open' : 'grade'}>
                      {m}
                    </span>
                  ))}
                </span>
              ))}
              {row.workloads.none === null ? null : <span className="muted">{row.workloads.none}</span>}
            </>
          ) : null}
          {row.kubescape === null ? null : <span className="cell-note">{row.kubescape}</span>}
        </div>
      </td>
    </tr>
  );
}

/**
 * One rule of Krane's that matched: its grade, its title with its id beside it, Krane's advice, the counts, then the
 * subjects it names. Every word of a row comes from a Role, a binding or Krane's file, which anyone who may write them
 * fills with anything, so each is a text child: markup in a name shows as its characters, and no link is made from a
 * name. The table is wider than a phone, so its box scrolls sideways and takes the focus; the box carries the name, so
 * the table inside is not announced twice.
 *
 * The title is a heading one level under the page's own last heading: the Findings tab has none under its title, and a
 * workload's Access tab has the workload's.
 */
export function RuleBlock({ block, level }: { block: Block; level: 2 | 3 }) {
  const Title = level === 2 ? 'h2' : 'h3';
  // A row's place in its block keeps its header's id apart from every other row's on the page, whatever its words.
  const subjectId = (i: number) => `access-${encodeURIComponent(block.id)}-${i}`;
  return (
    <section className="rule-block">
      <div className="rule-block-head">
        <span className={gradeLook(block.grade)}>{block.grade}</span>
        <Title className="rule-block-title">{block.title}</Title>
        <span className="mono rule-block-id">{block.id}</span>
      </div>
      <p className="muted">{block.info}</p>
      {block.counts.map((line) => (
        <p key={line} className="muted">
          {line}
        </p>
      ))}
      {block.empty === null ? null : <p className="empty">{block.empty}</p>}
      {block.rows.length > 0 ? (
        <div className="table-box" role="region" aria-label={block.label} tabIndex={0}>
          <table className="table access-table">
            <thead>
              <tr>
                <th scope="col">Subject</th>
                <th scope="col">Role</th>
                <th scope="col">Namespaces</th>
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, i) => (
                // Two rows can name one subject (a role in two namespaces), so the place keys them too.
                <RowWithWorkloads key={`${i} ${row.subject?.kind ?? ''} ${row.subject?.name ?? ''} ${row.roles}`} row={row} subjectId={subjectId(i)} />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {block.more === null ? null : <p className="muted">{block.more}</p>}
      {block.hidden === null ? null : <p className="muted">{block.hidden}</p>}
    </section>
  );
}

function RowWithWorkloads({ row, subjectId }: { row: BlockRow; subjectId: string }) {
  return (
    <>
      <tr>
        {/* The subject heads its row, so a screen reader names it with each cell it reads. */}
        <th scope="row" id={subjectId}>
          <SubjectCell subject={row.subject} />
        </th>
        <td className="mono">{row.roles}</td>
        <td>
          {row.namespaces}
          {row.names === null ? null : <span className="cell-note mono">{row.names}</span>}
        </td>
      </tr>
      <RunsAsRow row={row} subjectId={subjectId} />
    </>
  );
}
