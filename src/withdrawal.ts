import type { Fixture } from './fixtures.ts';

export type Withdrawal = {
  eventId: string;
  baseVersion: number;
  policyVersion: number;
  decision: 'refuse';
};

type Receipt = { eventId: string; version: number; outcome: 'applied' };

export function parseWithdrawal(input: unknown): Withdrawal | undefined {
  if (!input || typeof input !== 'object' || Object.keys(input).length !== 4
    || !('eventId' in input) || typeof input.eventId !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(input.eventId)
    || !('baseVersion' in input) || !Number.isSafeInteger(input.baseVersion)
    || !('policyVersion' in input) || !Number.isSafeInteger(input.policyVersion)
    || !('decision' in input) || input.decision !== 'refuse') return;
  return input as Withdrawal;
}

export type WithdrawalState = {
  version: number;
  applied?: { event: Withdrawal; receipt: Receipt };
};

export function createWithdrawalScope(fixture: Fixture, state: WithdrawalState) {

  return {
    status: () => ({ version: state.version, policyVersion: fixture.charter.version, withdrawn: Boolean(state.applied) }),
    sync(event: Withdrawal) {
      const { applied, version } = state;
      if (applied?.event.eventId === event.eventId) {
        const original = applied.event;
        return original.baseVersion === event.baseVersion && original.policyVersion === event.policyVersion
          ? { receipt: applied.receipt, replay: true } as const
          : { conflict: 'event_conflict' } as const;
      }
      if (applied || event.baseVersion !== version || event.policyVersion !== fixture.charter.version) {
        return { conflict: 'version_conflict' } as const;
      }

      const contributor = fixture.contributors.find(person => person.id === 'demo-1');
      if (!contributor) return { conflict: 'version_conflict' } as const;
      contributor.decisions = contributor.decisions.filter(decision =>
        decision.purpose !== 'academic' || decision.policyVersion !== event.policyVersion);
      contributor.decisions.push({ purpose: 'academic', policyVersion: event.policyVersion, decision: 'refuse' });
      state.version += 1;
      const receipt: Receipt = { eventId: event.eventId, version: state.version, outcome: 'applied' };
      state.applied = { event, receipt };
      return { receipt, replay: false } as const;
    },
  };
}
