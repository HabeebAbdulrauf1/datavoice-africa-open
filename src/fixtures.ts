export type Purpose = 'academic' | 'commercial';
export type Scenario = 'baseline' | 'community-rejected' | 'clearance-missing'
  | 'consultation-incomplete' | 'obligation-unmet' | 'negotiation' | 'guided';

export const scenarios: readonly Scenario[] = [
  'baseline', 'community-rejected', 'clearance-missing',
  'consultation-incomplete', 'obligation-unmet', 'negotiation', 'guided',
];

export type AccessRequest = {
  id: string;
  datasetId: string;
  purpose: Purpose;
  collectiveDecision: 'approved' | 'rejected' | 'pending';
  consultationComplete: boolean;
  institutionalClearance: boolean;
  obligations: { id: string; verified: boolean }[];
};

type ConsentDecision = {
  purpose: Purpose;
  policyVersion: number;
  decision: 'permit' | 'refuse';
};

type Contributor = { id: string; decisions: ConsentDecision[] };
type SyntheticRecord = { id: string; contributorId: string; sample: string };
export type Fixture = {
  dataset: { id: string; records: SyntheticRecord[] };
  charter: { version: number; coveredPurposes: Purpose[] };
  contributors: Contributor[];
  requests: AccessRequest[];
};

export function createFixture(scenario: Scenario): Fixture {
  const datasetId = 'fictional-reference';
  return {
    dataset: {
      id: datasetId,
      records: [
        { id: 'sample-1', contributorId: 'demo-1', sample: 'Synthetic example A' },
        { id: 'sample-2', contributorId: 'demo-2', sample: 'Synthetic example B' },
        { id: 'sample-3', contributorId: 'demo-3', sample: 'Synthetic example C' },
      ],
    },
    charter: { version: 1, coveredPurposes: ['academic', 'commercial'] },
    contributors: [
      { id: 'demo-1', decisions: [{ purpose: 'academic', policyVersion: 1, decision: 'permit' }] },
      { id: 'demo-2', decisions: [{ purpose: 'academic', policyVersion: 1, decision: 'refuse' }] },
      { id: 'demo-3', decisions: [] },
    ],
    requests: ['negotiation', 'guided'].includes(scenario) ? [] : [
      {
        id: 'academic', datasetId, purpose: 'academic',
        collectiveDecision: scenario === 'community-rejected' ? 'rejected' : 'approved',
        consultationComplete: scenario !== 'consultation-incomplete',
        institutionalClearance: scenario !== 'clearance-missing',
        obligations: [{ id: 'return-accessible-findings-agreement', verified: scenario !== 'obligation-unmet' }],
      },
      {
        id: 'commercial', datasetId, purpose: 'commercial',
        collectiveDecision: 'pending',
        consultationComplete: false,
        institutionalClearance: false,
        obligations: [],
      },
    ],
  };
}
