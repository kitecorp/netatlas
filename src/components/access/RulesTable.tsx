import type { RulesRow } from '@/model/access-page';
import { AccessCredit, gradeWordsLook } from './AccessOverview';

/**
 * Every rule, Krane's and this install's, with its grade as the Findings blocks draw it, whether it is on, where it
 * comes from, and why netatlas did not evaluate it. A rule not evaluated keeps Krane's own grade in the plain pill: a
 * coloured one would read as a result, which the rule has none of, and the column beside it says why. The box scrolls
 * sideways on a phone and carries the table's name.
 */
export function RulesTable({ rows }: { rows: readonly RulesRow[] }) {
  return (
    <>
      <div className="table-box" role="region" aria-label="Rules" tabIndex={0}>
        <table className="table access-table">
          <thead>
            <tr>
              <th scope="col">Rule</th>
              <th scope="col">Grade</th>
              <th scope="col">On or off</th>
              <th scope="col">From</th>
              <th scope="col">Not evaluated</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              // A custom rule with Krane's id changes that rule rather than adding one, so ids are one a row.
              <tr key={r.id}>
                <th scope="row" className="mono">
                  {r.id}
                </th>
                <td>
                  <span className={r.why === '' ? gradeWordsLook(r.grade) : 'grade'}>{r.grade}</span>
                </td>
                <td>{r.on}</td>
                <td>{r.from}</td>
                <td className="muted">{r.why}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <AccessCredit />
    </>
  );
}
