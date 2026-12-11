import { randomUUID } from 'node:crypto';
import type { AccessRequest, Fixture } from './fixtures.ts';
import { evaluate } from './policy.ts';

export type Role = 'researcher' | 'community' | 'custodian';
type Benefit = {
  phase: 'pre-access' | 'renewal';
  dueAt: number | null;
  evidence: 'submitted' | 'verified' | 'rejected' | null;
};
type Agreement = {
  id: string;
  charterVersion: number;
  access: AccessRequest;
  revision: number;
  durationMinutes: number;
  termsAccepted: boolean;
  benefits: Benefit[];
  initialIssued: boolean;
  renewalRequested: boolean;
  passportGeneration: number;
};

const permissions = {
  submit: 'researcher',
  counter: 'community',
  accept: 'researcher',
  approve: 'community',
  reject: 'community',
  consult: 'community',
  clear: 'custodian',
  evidence: 'researcher',
  verify: 'community',
  refuseEvidence: 'community',
  renew: 'researcher',
  issue: 'custodian',
  revoke: 'custodian',
} satisfies Record<string, Role>;

type Action = keyof typeof permissions;
const conflict = { status: 409, body: { error: 'state_conflict' } };

const artifacts = {
  'pre-access': { id: 'fictional-findings-plan', description: 'Demo plan to return a plain-language findings summary' },
  renewal: { id: 'fictional-briefing-receipt', description: 'Demo receipt for a community briefing on the findings' },
} as const;

function benefitsDueAt(deadline: number): Benefit[] {
  return [
    { phase: 'pre-access', dueAt: null, evidence: null },
    { phase: 'renewal', dueAt: deadline, evidence: null },
  ];
}

function requestView(agreement: Agreement) {
  const { id, revision, access, durationMinutes, termsAccepted, benefits, initialIssued, renewalRequested } = agreement;
  return {
    id, revision, datasetId: access.datasetId, purpose: access.purpose, durationMinutes,
    onwardSharing: false, termsAccepted, collectiveDecision: access.collectiveDecision,
    consultationComplete: access.consultationComplete, institutionalClearance: access.institutionalClearance,
    initialIssued, renewalRequested,
    benefits: benefits.map(benefit => ({
      ...benefit, dueAt: benefit.dueAt === null ? null : new Date(benefit.dueAt).toISOString(),
      artifact: benefit.evidence ? artifacts[benefit.phase] : null,
      responsibility: 'researcher', verifier: 'community',
      requirement: benefit.phase === 'pre-access'
        ? 'Fictional accessible findings plan' : 'Fictional community briefing receipt',
    })),
  };
}

export function dueBenefitUnverified(benefits: Benefit[], now: number) {
  return benefits.some(benefit => benefit.phase === 'renewal'
    && benefit.dueAt !== null && benefit.dueAt <= now && benefit.evidence !== 'verified');
}

export type GovernanceState = {
  agreement?: Agreement;
  history: { at: string; actor: Role; action: string; reason: string }[];
};

export function createGovernance(fixture: Fixture, persisted: GovernanceState) {
  const { history } = persisted;

  function note(time: number, actor: Role, action: string, reason: string) {
    if (history.length === 100) history.shift();
    history.push({ at: new Date(time).toISOString(), actor, action, reason });
  }

  function current(time: number, action: string, id: string) {
    const current = persisted.agreement;
    if (!current || current.id !== id || current.charterVersion !== fixture.charter.version) {
      note(time, 'researcher', action, 'passport_scope_unavailable');
      return;
    }
    return current;
  }

  return {
    view: () => ({ request: persisted.agreement ? requestView(persisted.agreement) : null, history }),
    current,
    note,
    act(role: Role, name: string, input: unknown, time: number,
      issuePassport: (agreement: Agreement, expiresBy?: number) => object) {
      if (!Object.hasOwn(permissions, name)) return { status: 404, body: { error: 'not_found' } };
      const action = name as Action;
      if (permissions[action] !== role) return { status: 403, body: { error: 'role_required' } };
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return { status: 400, body: { error: 'invalid_input' } };
      }

      if (action === 'submit') {
        if (Object.keys(input).length !== 4 || !('purpose' in input) || input.purpose !== 'academic'
          || !('datasetId' in input) || input.datasetId !== fixture.dataset.id
          || !('onwardSharing' in input) || input.onwardSharing !== false
          || !('durationMinutes' in input) || typeof input.durationMinutes !== 'number'
          || !Number.isInteger(input.durationMinutes) || input.durationMinutes < 1 || input.durationMinutes > 5) {
          return { status: 400, body: { error: 'invalid_scope' } };
        }
        if (persisted.agreement) return conflict;
        const id = randomUUID();
        const agreement: Agreement = {
          id, revision: 1, charterVersion: fixture.charter.version, durationMinutes: input.durationMinutes,
          access: {
            id, datasetId: fixture.dataset.id, purpose: input.purpose,
            collectiveDecision: 'pending', consultationComplete: false, institutionalClearance: false,
            obligations: [{ id: 'accessible-findings-plan', verified: false }],
          },
          termsAccepted: true, benefits: benefitsDueAt(time + 60_000), initialIssued: false, renewalRequested: false, passportGeneration: 0,
        };
        persisted.agreement = agreement;
        note(time, role, action, 'submitted');
        return { status: 201, body: requestView(agreement) };
      }

      const agreement = persisted.agreement;
      if (!agreement || !('requestId' in input) || input.requestId !== agreement.id) {
        return { status: 404, body: { error: 'not_found' } };
      }
      const state = agreement;
      if (!('revision' in input) || input.revision !== state.revision
        || state.charterVersion !== fixture.charter.version) return conflict;

      const extraFields = {
        counter: 1, consult: 1, evidence: 2, verify: 1, refuseEvidence: 1,
      } satisfies Partial<Record<Action, number>>;
      const expectedKeys = 2 + ((extraFields as Partial<Record<Action, number>>)[action] ?? 0);
      if (Object.keys(input).length !== expectedKeys) return { status: 400, body: { error: 'invalid_input' } };
      const { access } = state;
      const success = (reason = 'recorded') => {
        state.revision += 1;
        note(time, role, action, reason);
        return { status: 200, body: requestView(state) };
      };

      switch (action) {
        case 'counter': {
          if (!('dueInSeconds' in input) || typeof input.dueInSeconds !== 'number'
            || !Number.isInteger(input.dueInSeconds) || input.dueInSeconds < 1 || input.dueInSeconds > 1800) {
            return { status: 400, body: { error: 'invalid_deadline' } };
          }
          state.benefits = benefitsDueAt(time + input.dueInSeconds * 1000);
          access.obligations = [{ id: 'accessible-findings-plan', verified: false }];
          state.termsAccepted = false;
          access.collectiveDecision = 'pending';
          access.consultationComplete = false;
          access.institutionalClearance = false;
          state.passportGeneration += 1;
          return success('proposed_terms');
        }
        case 'accept':
          if (!state.benefits.length || state.termsAccepted || access.collectiveDecision !== 'pending') return conflict;
          state.termsAccepted = true;
          return success();
        case 'approve':
          if (!state.termsAccepted || access.collectiveDecision !== 'pending') return conflict;
          access.collectiveDecision = 'approved';
          return success();
        case 'reject':
          access.collectiveDecision = 'rejected';
          access.consultationComplete = false;
          access.institutionalClearance = false;
          state.termsAccepted = false;
          state.passportGeneration += 1;
          return success('community_rejected');
        case 'consult':
          if (!state.termsAccepted) return conflict;
          if (!('channels' in input) || !Array.isArray(input.channels) || input.channels.length !== 2
            || !input.channels.includes('offline-assisted') || !input.channels.includes('open-meeting')) {
            return { status: 400, body: { error: 'consultation_requirements_missing' } };
          }
          access.consultationComplete = true;
          return success('illustrative_consultation_attested');
        case 'clear':
          if (!state.termsAccepted) return conflict;
          access.institutionalClearance = true;
          return success('independent_clearance_recorded');
        case 'evidence':
        case 'verify':
        case 'refuseEvidence': {
          if (!('phase' in input)) return { status: 400, body: { error: 'invalid_input' } };
          const benefit = state.benefits.find(candidate => candidate.phase === input.phase);
          if (!state.termsAccepted || !benefit) return conflict;
          if (action === 'evidence') {
            if (benefit.evidence !== null && benefit.evidence !== 'rejected') return conflict;
            if (!('artifactId' in input) || input.artifactId !== artifacts[benefit.phase].id) {
              return { status: 400, body: { error: 'invalid_artifact' } };
            }
            benefit.evidence = 'submitted';
          } else {
            if (benefit.evidence !== 'submitted') return conflict;
            benefit.evidence = action === 'verify' ? 'verified' : 'rejected';
          }
          if (benefit.phase === 'pre-access') access.obligations[0].verified = benefit.evidence === 'verified';
          return success(benefit.evidence);
        }
        case 'renew':
          if (!state.initialIssued || state.renewalRequested) return conflict;
          state.renewalRequested = true;
          return success('renewal_requested');
        case 'issue': {
          const stage = state.initialIssued ? 'renewal' : 'initial';
          const result = evaluate(fixture, access);
          const reason = state.initialIssued && !state.renewalRequested ? 'renewal_not_requested'
            : result.denied ?? (stage === 'renewal' && dueBenefitUnverified(state.benefits, time) ? 'due_benefit_unverified' : undefined);
          if (reason) {
            // A denial based on eligibility never discloses an individual's decision.
            note(time, role, stage, reason === 'no_eligible_records' ? 'release_unavailable' : reason);
            return { status: 403, body: { error: 'access_denied' } };
          }
          const unmetDeadline = stage === 'renewal'
            ? state.benefits.find(benefit => benefit.phase === 'renewal' && benefit.evidence !== 'verified')?.dueAt
            : null;
          state.initialIssued = true;
          state.renewalRequested = false;
          state.passportGeneration += 1;
          state.revision += 1;
          note(time, role, stage, 'passport_issued');
          return { status: 201, body: { ...issuePassport(state, unmetDeadline ?? undefined), request: requestView(state) } };
        }
        case 'revoke':
          if (!state.initialIssued) return conflict;
          state.passportGeneration += 1;
          return success('passport_revoked');
      }
    },
  };
}
