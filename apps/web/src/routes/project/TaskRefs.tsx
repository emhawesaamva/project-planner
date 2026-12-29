// OWN-D130 (app problem P17): the references of a task as chips beside its name, on the project page and in an expanded card. A Jira key is a link
// that opens the issue in a new tab; its address is built from `settings.jiraBaseUrl` only, never from an address stored with the reference.
import { Chip } from '../../components/index.ts';
import { jiraIssueUrl } from './project.ts';
import type { ExternalRef } from './project.ts';

export function TaskRefs({ refs, jira, testId }: { refs: readonly ExternalRef[]; jira: string | null; testId: string }) {
  return (
    <>
      {refs.map((ref) => {
        const href = jiraIssueUrl(jira, ref);
        return (
          <Chip key={`${ref.system}:${ref.key}`} testId={`${testId}-${ref.key}`}>
            {href ? <a href={href} target="_blank" rel="noopener noreferrer nofollow" aria-label={`${ref.key} (opens in a new tab)`}>{ref.key}</a> : ref.key}
          </Chip>
        );
      })}
    </>
  );
}
