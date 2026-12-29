// OWN-D25 (2026-12-16): a small synthetic plan with waits, built through the API (REST bodies, no database access), so a spec or a test builds it on an empty database
// of its own. "Today" of the e2e site is Friday 2026-12-04. Synthetic names only (GR-03, GR-05); no real people, projects or dates of a real plan.
export interface WaitsPlan {
  person: { name: string; kind: 'team'; capacity: { from: string; percent: number }[] };
  projects: { key: string; title: string; startDate: string; sizeDays: number; lifecycle: 'active'; allocationPercent: number; waits: { name: string; startDate: string; days: number; description?: string }[] }[];
}

/**
 * Wait Demo: starts Mon 2026-12-07, 10 days of work for one person at 100%. Without its wait it ends Fri 2026-12-18; a wait of 5 working days from Mon 2026-12-14
 * pauses the work for that week, so the work resumes Mon 2026-12-21 and the End date is Mon 2026-12-28 (weekends and holidays are skipped: Fri 2026-12-25 is Christmas Day, OWN-D99).
 * Wait Last: 5 days of work at 100% (the same person, so December is over-allocated, which does not matter here); its one wait starts after the work is done (work ends Fri 2026-12-11, the wait is 2026-12-14 to 2026-12-18) and holds the End date until the wait ends.
 */
export const WAITS_PLAN: WaitsPlan = {
  person: { name: 'Wren Waiter', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] },
  projects: [
    { key: 'wait-demo', title: 'Wait Demo', startDate: '2026-12-07', sizeDays: 10, lifecycle: 'active', allocationPercent: 100, waits: [{ name: 'Vendor approval', startDate: '2026-12-14', days: 5, description: 'Waiting for the sandbox to be approved.' }] },
    { key: 'wait-last', title: 'Wait Last', startDate: '2026-12-07', sizeDays: 5, lifecycle: 'active', allocationPercent: 100, waits: [{ name: 'Sign-off', startDate: '2026-12-14', days: 5 }] },
  ],
};

export const WAITS_EXPECTED = {
  'wait-demo': { withoutWait: '2026-12-18', finish: '2026-12-28', driver: 'effort', waitDays: 5, waitFirstDay: '2026-12-14', waitEnd: '2026-12-18' },
  'wait-last': { finish: '2026-12-18', driver: 'wait', waitDays: 5 },
} as const;
