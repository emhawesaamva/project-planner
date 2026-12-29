// QA-207: predicates over the stored fixture data, one per feature of plan/coverage.json (`fx01` .. `fx36`).
// Each slice adds the predicates of the features it loads (P2: fx10, fx28; P3: fx01..03, fx06, fx07, fx30, fx36, and fx10 tightened; P4: the
// rest of the P4 features; ...). A predicate reads stored documents, so it fails when the loader drops the feature.
export type StoredData = Record<string, readonly Record<string, unknown>[]>;
export type Predicate = (data: StoredData) => boolean;

type Row = { from: string | null; percent: number | null };
const projectOf = (data: StoredData, key: string): Record<string, unknown> | undefined => (data.projects ?? []).find((project) => project.key === key);
const MARKER = /^INTERNAL-MARKER-/;
const marked = (value: unknown): boolean => typeof value === 'string' && MARKER.test(value);
type Doc = Record<string, unknown>;
const idOf = (data: StoredData, key: string): unknown => projectOf(data, key)?._id;
const childrenOf = (data: StoredData, collection: string, key: string): Doc[] => (data[collection] ?? []).filter((doc) => doc.projectId === idOf(data, key) && idOf(data, key) !== undefined);
const milestone = (data: StoredData, key: string, number: number): Doc | undefined => childrenOf(data, 'milestones', key).find((doc) => doc.number === number);
const personByName = (data: StoredData, name: string): unknown => (data.people ?? []).find((person) => person.name === name)?._id;
const dependency = (data: StoredData, key: string, title: string): Doc | undefined => childrenOf(data, 'dependencies', key).find((doc) => doc.title === title);
const TODAY = '2026-12-04';
/** The Monday of the ISO week of a plan date. */
const weekdayOf = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();
const latestMilestone = (data: StoredData, key: string): Doc | undefined =>
  childrenOf(data, 'milestones', key).filter((doc) => doc.kind === 'milestone' && typeof doc.date === 'string').sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
const rowsOf = (data: StoredData, name: string): Row[] => ((data.people ?? []).find((person) => person.name === name)?.capacity as Row[] | undefined) ?? [];

export const PREDICATES: Record<string, Predicate> = {
  // FX-10 event scope all and projects (E1-E4). E2 and E4 have scope `projects` and name Alpha and Beta, which DM-410
  // requires to exist: they load with the P3 slice, which tightens this predicate to all four windows (spec issue P2-SI-5).
  fx10: (data) => {
    const events = data.events ?? [];
    const named = (name: string) => events.find((event) => event.name === name);
    const alpha = projectOf(data, 'alpha-upgrade')?._id;
    const beta = projectOf(data, 'beta-migration')?._id;
    const ids = (event: Record<string, unknown> | undefined): unknown[] => (event?.projectIds as unknown[] | undefined) ?? [];
    const e1 = named('Year-end change freeze');
    const e2 = named('Monthly patch cycle');
    const e3 = named('Presidents Day');
    const e4 = named('Vendor audit window');
    return (
      e1?.scope === 'all' && e1.kind === 'freeze' && e1.blocksMilestones === true && ids(e1).length === 0 &&
      e2?.scope === 'projects' && e2.blocksMilestones === false && ids(e2).length === 2 && ids(e2).includes(alpha) && ids(e2).includes(beta) &&
      e3?.scope === 'all' && e3.blocksMilestones === false && ids(e3).length === 0 &&
      e4?.scope === 'projects' && e4.blocksMilestones === true && ids(e4).length === 1 && ids(e4).includes(alpha)
    );
  },
  // FX-01 grouped and ungrouped projects (alpha and beta share a group; gamma has none)
  fx01: (data) => {
    const [alpha, beta, gamma] = ['alpha-upgrade', 'beta-migration', 'gamma-hand-over'].map((key) => projectOf(data, key));
    return typeof alpha?.groupId === 'string' && alpha.groupId === beta?.groupId && gamma !== undefined && gamma.groupId === null;
  },
  // FX-02 a work project with no finish stored and an event project with both dates entered (eta)
  fx02: (data) => {
    const alpha = projectOf(data, 'alpha-upgrade');
    const eta = projectOf(data, 'eta-reporting');
    return alpha?.type === 'work' && alpha.finishDate === null && eta?.type === 'event' && typeof eta.startDate === 'string' && typeof eta.finishDate === 'string';
  },
  // FX-03 size entered (alpha, epsilon, zeta) and size not set (kappa, sigma)
  fx03: (data) =>
    ['alpha-upgrade', 'epsilon-data-cleanse', 'zeta-portal-refresh'].every((key) => typeof projectOf(data, key)?.sizeDays === 'number') &&
    ['kappa-vendor-review', 'restricted-sigma'].every((key) => projectOf(data, key) !== undefined && projectOf(data, key)?.sizeDays === null),
  // FX-06 restricted projects R1 and R2 (delta, sigma)
  fx06: (data) => ['restricted-delta', 'restricted-sigma'].every((key) => projectOf(data, key)?.visibility === 'restricted') && (data.projects ?? []).filter((project) => project.visibility === 'restricted').length === 2,
  // FX-07 lifecycles proposed, paused, complete and deferred (zeta, eta, theta, iota)
  fx07: (data) =>
    projectOf(data, 'zeta-portal-refresh')?.lifecycle === 'proposed' && projectOf(data, 'eta-reporting')?.lifecycle === 'paused' &&
    projectOf(data, 'theta-legacy-retire')?.lifecycle === 'complete' && projectOf(data, 'iota-chat-pilot')?.lifecycle === 'deferred',
  // FX-30 an unused rank: 8 (kappa holds 9, the seeder's gap, V23; OWN-D24: a rank is a plain position, a gap means nothing and nothing fills it)
  fx30: (data) => {
    const held = (data.projects ?? []).map((project) => project.rank).filter((rank): rank is number => typeof rank === 'number').sort((a, b) => a - b);
    return (
      JSON.stringify(held) === JSON.stringify([1, 2, 3, 4, 5, 6, 7, 9, 10]) && projectOf(data, 'kappa-vendor-review')?.rank === 9
    );
  },
  // FX-36 INTERNAL-MARKER-* in every internal field of Alpha and Beta that exists by now (project healthNote, attachment note. OWN-D14 removed the
  // milestone action and notes and the dependency asWritten and notes; OWN-D34 removed the project, assignment and person notes; OWN-D109 the task basis)
  fx36: (data) => {
    const projectsMarked = ['alpha-upgrade', 'beta-migration'].every((key) => {
      const project = projectOf(data, key);
      return marked(project?.healthNote);
    });
    const attachments = data.attachments ?? [];
    const alphaId = projectOf(data, 'alpha-upgrade')?._id;
    return projectsMarked && attachments.some((attachment) => attachment.projectId === alphaId && marked(attachment.note));
  },
  // FX-28 availability history with a mid-window change (Casey), an unset availability (Devon), a late-starting availability (New Hire)
  fx28: (data) => {
    const casey = rowsOf(data, 'Casey');
    const devon = rowsOf(data, 'Devon');
    const hire = rowsOf(data, 'New Hire');
    return (
      casey.length === 2 && casey[0]?.from === null && casey[0]?.percent === 70 && casey[1]?.from === '2027-03-01' && casey[1]?.percent === 90 &&
      devon.length === 1 && devon[0]?.from === null && devon[0]?.percent === null &&
      hire.length === 1 && hire[0]?.from === '2027-03-01' && hire[0]?.percent === 100
    );
  },
  // ---- P4 (QA-207): the features the children slice loads ----
  // FX-04 a work project with no allocation: not yet schedulable (zeta has no assignment at all)
  fx04: (data) => projectOf(data, 'zeta-portal-refresh')?.type === 'work' && childrenOf(data, 'assignments', 'zeta-portal-refresh').length === 0 && childrenOf(data, 'milestones', 'zeta-portal-refresh').length > 0,
  // FX-05 deadline milestones, hard (alpha, gamma) and soft (beta, kappa)
  fx05: (data) => {
    const deadline = (key: string): unknown => childrenOf(data, 'milestones', key).find((doc) => doc.kind === 'deadline')?.deadlineType;
    return deadline('alpha-upgrade') === 'hard' && deadline('gamma-hand-over') === 'hard' && deadline('beta-migration') === 'soft' && deadline('kappa-vendor-review') === 'soft';
  },
  // FX-08 the follows rule: a `project` dependency of epsilon whose target is the project gamma itself (no milestone)
  fx08: (data) => {
    const dep = dependency(data, 'epsilon-data-cleanse', 'Gamma Hand-over');
    const target = dep?.target as { projectId?: unknown; milestoneId?: unknown } | null | undefined;
    return dep?.type === 'project' && target?.projectId === idOf(data, 'gamma-hand-over') && target?.milestoneId === null;
  },
  // FX-09 shared dependencies across projects: the vendor line, the Alpha milestone 1 line and the freeze line
  fx09: (data) => {
    const alphaM1 = milestone(data, 'alpha-upgrade', 1)?._id;
    const both = (a: Doc | undefined, b: Doc | undefined): boolean => a !== undefined && b !== undefined;
    const vendor = both(dependency(data, 'alpha-upgrade', 'Vendor licence key'), dependency(data, 'beta-migration', 'Vendor licence key'));
    const freeze = both(dependency(data, 'alpha-upgrade', 'Year-end change freeze'), dependency(data, 'beta-migration', 'Year-end change freeze')) && dependency(data, 'beta-migration', 'Year-end change freeze')?.eventId === (data.events ?? []).find((event) => event.name === 'Year-end change freeze')?._id;
    const line = ['beta-migration', 'zeta-portal-refresh'].every((key) => (dependency(data, key, 'Alpha Upgrade milestone 1')?.target as { milestoneId?: unknown } | undefined)?.milestoneId === alphaM1 && alphaM1 !== undefined);
    return vendor && freeze && line;
  },
  // FX-11 milestones done and upcoming (gamma). OWN-D37: there is no unconfirmed date and no actual date
  fx11: (data) => milestone(data, 'gamma-hand-over', 1)?.status === 'done' && milestone(data, 'gamma-hand-over', 2)?.status === 'upcoming',
  // FX-12 a milestone on a weekend (epsilon 2, a Saturday)
  fx12: (data) => {
    const date = milestone(data, 'epsilon-data-cleanse', 2)?.date;
    return typeof date === 'string' && weekdayOf(date) === 6;
  },
  // FX-13 a milestone in the past and not done (gamma 2)
  fx13: (data) => {
    const m = milestone(data, 'gamma-hand-over', 2);
    return m?.status === 'upcoming' && typeof m.date === 'string' && m.date < TODAY;
  },
  // FX-14 a milestone inside the all-projects freeze (epsilon 1) and inside a project-scoped blocking window (alpha 2)
  fx14: (data) => {
    const inside = (date: unknown, event: Doc | undefined): boolean => typeof date === 'string' && event !== undefined && date >= String(event.start) && date <= String(event.finish);
    const named = (name: string) => (data.events ?? []).find((event) => event.name === name);
    const e4 = named('Vendor audit window');
    return inside(milestone(data, 'epsilon-data-cleanse', 1)?.date, named('Year-end change freeze')) && inside(milestone(data, 'alpha-upgrade', 2)?.date, e4) && e4?.scope === 'projects' && e4.blocksMilestones === true;
  },
  // FX-15 size from tasks, with tasks done, under way and not started (beta, gamma, delta)
  fx15: (data) => {
    const statuses = ['beta-migration', 'gamma-hand-over', 'restricted-delta'].flatMap((key) => childrenOf(data, 'tasks', key).map((doc) => doc.status));
    return ['done', 'in-progress', 'not-started'].every((status) => statuses.includes(status)) && childrenOf(data, 'tasks', 'restricted-delta').length > 0 && childrenOf(data, 'tasks', 'gamma-hand-over').length === 3;
  },
  // FX-16 an End date held by a dated milestone: the latest dated milestone of beta, gamma, delta and epsilon is the one that holds it
  fx16: (data) =>
    latestMilestone(data, 'beta-migration')?.number === 3 && latestMilestone(data, 'gamma-hand-over')?.number === 3 && latestMilestone(data, 'restricted-delta')?.number === 1 && latestMilestone(data, 'epsilon-data-cleanse')?.number === 2,
  // FX-29 a person whose allocations add up to more than 100 % in a window month (Blake, Dec-Jan; 110 is not over-allocated since OWN-D74): the allocations on in-plan projects already running on 2026-12-01
  // (Delta 70 + Gamma 40) add up to more than 100; Alpha starts in February and does not count
  fx29: (data) => {
    const blake = personByName(data, 'Blake');
    const running = new Set((data.projects ?? []).filter((project) => project.rank !== null && ['proposed', 'active', 'paused'].includes(String(project.lifecycle)) && typeof project.startDate === 'string' && project.startDate <= '2026-12-01').map((project) => project._id));
    const total = (data.assignments ?? []).filter((doc) => doc.personId === blake && running.has(doc.projectId)).reduce((sum, doc) => sum + (typeof doc.allocationPercent === 'number' ? doc.allocationPercent : 0), 0);
    return blake !== undefined && total > 100.05;
  },
  // FX-31 late projects: a deadline before the latest dated milestone, which holds the End date (gamma hard, beta soft)
  fx31: (data) => {
    const deadlineOf = (key: string): Doc | undefined => childrenOf(data, 'milestones', key).find((doc) => doc.kind === 'deadline');
    const before = (key: string, type: string): boolean => {
      const deadline = deadlineOf(key);
      const last = latestMilestone(data, key);
      return deadline?.deadlineType === type && typeof deadline.date === 'string' && typeof last?.date === 'string' && deadline.date < last.date;
    };
    return before('gamma-hand-over', 'hard') && before('beta-migration', 'soft');
  },
  // FX-17 (a stored size ignored while tasks carry days) is retired with OWN-D50: the size is cleared when a task gets days; the id is not reused
  // FX-18 an unsized task (beta Vendor sign-off)
  fx18: (data) => childrenOf(data, 'tasks', 'beta-migration').some((doc) => doc.name === 'Vendor sign-off' && doc.effortDays === null),
  // FX-19 a started work project without tasks and with no remaining work entered (epsilon)
  fx19: (data) => {
    const project = projectOf(data, 'epsilon-data-cleanse');
    return project?.type === 'work' && typeof project.startDate === 'string' && project.startDate <= TODAY && project.remainingDays === null && childrenOf(data, 'tasks', 'epsilon-data-cleanse').length === 0;
  },
  // FX-20 (key dates) is retired with the kind (OWN-D16); the id is not reused
  // FX-21 assignments without an allocation (alpha Devon, beta Avery); OWN-D128: no assignment has a period
  fx21: (data) => {
    const none = (key: string, name: string): boolean => childrenOf(data, 'assignments', key).some((doc) => doc.personId === personByName(data, name) && doc.allocationPercent === null);
    return none('alpha-upgrade', 'Devon') && none('beta-migration', 'Avery');
  },
  // FX-22 (person-clash pairs) is retired with the milestone owner (OWN-D37); the id is not reused
  // FX-25 the re-plan of stage 2 (OWN-D121 removed the baseline that was taken before it): one change set, Alpha milestone 1 moved and Alpha size raised, Kappa added
  fx25: (data) => {
    const replan = (data.changeSets ?? []).filter((doc) => doc.reason === 'Re-plan after vendor slip');
    return replan.length === 1 && milestone(data, 'alpha-upgrade', 1)?.date === '2027-02-17' && projectOf(data, 'alpha-upgrade')?.sizeDays === 10 && projectOf(data, 'kappa-vendor-review') !== undefined;
  },
  // FX-26 (briefing blocks) is retired with the briefings (OWN-D120); the id is not reused
  // FX-27 an epic on three projects (OWN-D44) and external references with and without a url on a milestone and a task
  fx27: (data) => {
    const refs = (doc: Doc | undefined): { url: unknown }[] => ((doc?.externalRefs as { url: unknown }[] | undefined) ?? []);
    const epic = (key: string): unknown => projectOf(data, key)?.epic;
    const task = childrenOf(data, 'tasks', 'beta-migration').find((doc) => doc.name === 'Extract scripts');
    const gate = refs(milestone(data, 'alpha-upgrade', 1));
    return (
      epic('alpha-upgrade') === 'ALPHA-101' && epic('beta-migration') === 'BETA-201' && epic('theta-legacy-retire') === 'THETA-9' && epic('kappa-vendor-review') === null &&
      (data.projects ?? []).filter((project) => typeof project.epic === 'string').length === 3 &&
      gate.length === 1 && gate[0]?.url === null && refs(task).length === 1 && typeof refs(task)[0]?.url === 'string'
    );
  },
  // FX-32 a dependency whose target is a restricted project (eta to delta)
  fx32: (data) => {
    const target = (dependency(data, 'eta-reporting', 'Delta')?.target as { projectId?: unknown } | null | undefined)?.projectId;
    return target !== undefined && target === idOf(data, 'restricted-delta') && projectOf(data, 'restricted-delta')?.visibility === 'restricted';
  },
  // FX-33 a superseded, a resolved and a conflict dependency
  fx33: (data) => {
    const statuses = (data.dependencies ?? []).map((doc) => doc.status);
    return ['superseded', 'resolved', 'conflict'].every((status) => statuses.includes(status)) && dependency(data, 'gamma-hand-over', 'Training room booking')?.resolvedOn === '2026-11-20';
  },
  // FX-34 (a milestone owner with no assignment) is retired with the milestone owner (OWN-D37); the id is not reused
};
