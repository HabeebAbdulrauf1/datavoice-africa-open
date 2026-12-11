import type { AccessRequest, Fixture } from './fixtures.ts';

export type Denial = 'request_denied' | 'consultation_incomplete' | 'clearance_missing'
  | 'obligation_unmet' | 'no_eligible_records';

export function evaluate(fixture: Fixture, request: AccessRequest) {
  const { dataset, charter, contributors } = fixture;
  if (request.datasetId !== dataset.id || !charter.coveredPurposes.includes(request.purpose)
    || request.collectiveDecision !== 'approved') {
    return { denied: 'request_denied' } as const;
  }
  if (!request.consultationComplete) return { denied: 'consultation_incomplete' } as const;
  if (!request.institutionalClearance) return { denied: 'clearance_missing' } as const;
  if (request.obligations.some(obligation => !obligation.verified)) {
    return { denied: 'obligation_unmet' } as const;
  }

  const eligible = dataset.records.filter(record => {
    const contributor = contributors.find(person => person.id === record.contributorId);
    const decisions = contributor?.decisions.filter(decision =>
      decision.purpose === request.purpose && decision.policyVersion === charter.version);
    // Ambiguous, absent, stale and refusing decisions all exclude the record.
    return decisions?.length === 1 && decisions[0].decision === 'permit';
  });

  if (eligible.length === 0) return { denied: 'no_eligible_records' } as const;
  return { records: eligible.map(({ id, sample }) => ({ id, sample })) } as const;
}
