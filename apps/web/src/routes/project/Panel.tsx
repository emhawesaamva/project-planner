// R1-PAGE: the Scope / People / End date panel (UI-367, Y22), read-only. Every figure and sentence comes from `plan.sizing`
// through `project.ts`; nothing here is an input. Not built: the explain buttons (withdrawn with R3-EXPLAIN, OWN-D138), the mini load strip (UI-392),
// the Edit links (R2-PROJECTS) and any wording that names a tab (Release 1 has one page of sections).
import type { ReactNode } from 'react';
import { Chip, Tooltip } from '../../components/index.ts';
import { JumpLink } from './JumpLink.tsx';
import { endCell, peopleCell, scopeCell } from './project.ts';
import type { EndFacts, PanelLink, PersonInfo, Sizing, UnitContext } from './project.ts';

function Links({ links, name }: { links: PanelLink[]; name: string }) {
  return (
    <>
      {links.map((link) => (
        <span key={link.target} className="project-triangle-link">
          <JumpLink target={link.target} testId={`project-triangle-link-${link.target === 'milestones' ? 'milestones' : name}`}>{link.label}</JumpLink>
        </span>
      ))}
    </>
  );
}

export function Panel({ sizing, people, units, facts }: { sizing: Sizing; people: ReadonlyMap<string, PersonInfo>; units: UnitContext; facts: EndFacts }) {
  const scope = scopeCell(sizing, units);
  const who = peopleCell(sizing, people);
  const end = endCell(sizing, facts);
  const missing = end.missing;
  const how = (text: ReactNode) => <td className="project-triangle-how">{text}</td>;
  return (
    <div className="table-wrap" data-testid="project-triangle">
      <table className="table project-triangle">
        <caption className="sr-only">Scope, People and End date, and how each is worked out</caption>
        <thead>
          <tr><th scope="col"><span className="sr-only">Row</span></th><th scope="col">Now</th><th scope="col">How it is worked out</th></tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Scope</th>
            <td data-testid="project-triangle-scope">
              <span>{scope.now}</span>{' '}
              {scope.band ? <Tooltip text={scope.band.tip}><span className="project-band" tabIndex={0} data-testid="project-triangle-band"><Chip>{scope.band.size}</Chip></span></Tooltip> : null}
            </td>
            {how(
              <>
                <span>{scope.how}</span>
                {scope.link ? <span className="project-triangle-link"><JumpLink target={scope.link.target} testId="project-triangle-link-scope">{scope.link.label}</JumpLink></span> : null}
                {scope.notes.map((note) => <p key={note} className="muted project-triangle-note">{note}</p>)}
                {scope.locked ? (
                  // OWN-D50: the project's own size and remaining days are locked while any task carries days
                  <div className="project-size-locked" data-testid="project-size-locked">
                    <label>Size <input type="text" value={scope.locked.size} disabled readOnly data-testid="project-size-locked-size" /></label>
                    <label>Remaining days <input type="text" value={scope.locked.remaining} disabled readOnly data-testid="project-size-locked-remaining" /></label>
                  </div>
                ) : null}
              </>,
            )}
          </tr>
          <tr>
            <th scope="row">People</th>
            <td data-testid="project-triangle-people">
              <span>{who.now}</span>
            </td>
            {how(
              <>
                {who.lines.length > 0 || sizing.assignments.length > 0 ? <span>Allocation × capacity, added up</span> : null}
                <span className="project-triangle-link"><JumpLink target={who.link.target} testId="project-triangle-link-people">{who.link.label}</JumpLink></span>
              </>,
            )}
          </tr>
          {who.lines.map((line) => (
            <tr key={line.assignmentId} className="project-triangle-person" data-testid={`project-triangle-person-${line.personId}`}>
              <th scope="row">{line.name}</th>
              <td colSpan={2}>
                Allocation {line.allocation} × Capacity {line.availability} = {line.contribution}
                {line.notOnTeam ? <> <Chip variant="warn">Not on the team</Chip></> : null}
              </td>
            </tr>
          ))}
          <tr>
            <th scope="row">End date</th>
            <td data-testid="project-triangle-enddate">
              <span>{end.now}</span>
              {/* OWN-D41: "calculated" is not said here: the next column shows how the date is worked out; an entered or actual date still says so */}
              {end.tag && end.tag !== 'calculated' ? <> <Chip testId="project-triangle-tag">{end.tag}</Chip></> : null}
              {end.paused ? <> <Chip variant="info">Paused: counted as if it resumes today</Chip></> : null}
            </td>
            {how(
              <>
                {missing ? (
                  <span>
                    No schedule: missing{' '}
                    {missing.map((item, index) => (
                      <span key={item.word}>
                        {index === 0 ? '' : index === missing.length - 1 ? ' and ' : ', '}
                        <JumpLink target={item.target} testId={`project-triangle-missing-${item.word}`}>{item.label}</JumpLink>
                      </span>
                    ))}
                  </span>
                ) : <span>{end.how}</span>}
                <Links links={end.links} name="enddate" />
                {missing && end.missingNote ? <p className="muted project-triangle-note" data-testid="project-triangle-missing-note">{end.missingNote}</p> : null}
              </>,
            )}
          </tr>
        </tbody>
      </table>
    </div>
  );
}
