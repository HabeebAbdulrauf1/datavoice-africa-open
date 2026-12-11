export const roles = {
  researcher: 'AI developer', community: 'Community representative', custodian: 'Data custodian',
};

export const actions = {
  submit: ['researcher', 'submit', {
    datasetId: 'fictional-reference', purpose: 'academic', durationMinutes: 5, onwardSharing: false,
  }],
  counter: ['community', 'counter', { dueInSeconds: 15 }],
  accept: ['researcher', 'accept'],
  approve: ['community', 'approve'],
  consult: ['community', 'consult', { channels: ['offline-assisted', 'open-meeting'] }],
  clear: ['custodian', 'clear'],
  plan: ['researcher', 'evidence', { phase: 'pre-access', artifactId: 'fictional-findings-plan' }],
  verifyPlan: ['community', 'verify', { phase: 'pre-access' }],
  issue: ['custodian', 'issue'],
  renew: ['researcher', 'renew'],
  briefing: ['researcher', 'evidence', { phase: 'renewal', artifactId: 'fictional-briefing-receipt' }],
  verifyBriefing: ['community', 'verify', { phase: 'renewal' }],
  rejectBriefing: ['community', 'refuseEvidence', { phase: 'renewal' }],
  reject: ['community', 'reject'],
  revoke: ['custodian', 'revoke'],
};

const reasons = {
  request_denied: 'The request does not meet the current governance terms.',
  consultation_incomplete: 'Community consultation has not been recorded.',
  clearance_missing: 'Independent clearance is still needed.',
  obligation_unmet: 'A required benefit has not been verified.',
  due_benefit_unverified: 'The community briefing is due and has not been verified.',
  renewal_not_requested: 'The developer needs to request renewal.',
  release_unavailable: 'No record can be released on this request.',
  passport_invalid_or_expired: 'This access key is invalid or has expired.',
  passport_superseded: 'A newer decision or access key has replaced this one.',
  state_conflict: 'The request has changed. Review its current state before trying again.',
};

export function explain(reason) {
  return reasons[reason] ?? 'The server did not complete this action.';
}

async function api(path, token, body, headers = {}) {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(12000),
  });
  return { status: response.status, body: await response.json() };
}

export function createExperience() {
  let tokens;
  let snapshot = { request: null, history: [] };
  let passport;
  let offset = 0;
  let handoff;
  let lastOutcome;

  async function refresh() {
    const result = await api('/api/governance', tokens.researcher);
    if (result.status !== 200) throw new Error('Request state unavailable');
    snapshot = result.body;
    offset = snapshot.serverTime - Date.now();
  }

  return {
    get started() { return Boolean(tokens); },
    get request() { return snapshot.request; },
    get history() { return snapshot.history; },
    get passport() { return passport; },
    get handoff() { return handoff; },
    get outcome() { return lastOutcome; },
    now: () => Date.now() + offset,
    refresh,
    async start() {
      if (!tokens) {
        const result = await api('/api/sessions', null, { scenario: 'guided' });
        if (result.status !== 201) throw new Error('Demo unavailable');
        const { sessionToken, communityToken, custodianToken } = result.body;
        tokens = { researcher: sessionToken, community: communityToken, custodian: custodianToken };
      }
      await refresh();
    },
    async run(action, overrides = {}) {
      const historyLength = snapshot.history.length;
      let result;
      if (action === 'handoff') {
        result = await api('/api/governance/handoff', tokens.custodian, {});
        if (result.status === 201) handoff = '/contributor#handoff=' + result.body.code;
        return result;
      }
      if (action === 'retrieve') {
        result = await api('/api/repository/' + passport.datasetId + '/records', tokens.researcher, null,
          { 'X-Data-Passport': passport.passport });
      } else {
        const [role, name, values] = actions[action];
        const body = action === 'submit' ? values : {
          requestId: snapshot.request.id, revision: snapshot.request.revision, ...values, ...overrides,
        };
        result = await api('/api/governance/' + name, tokens[role], body);
        if (result.body.passport) passport = result.body;
      }
      if (action === 'retrieve' || action === 'issue' || ['counter', 'reject', 'revoke'].includes(action)) {
        lastOutcome = {
          action, status: result.status, reason: result.body.error,
          records: result.body.records?.length,
        };
      }
      // Keep the mutation result even if a follow-up read fails.
      if (result.body.request?.id) snapshot.request = result.body.request;
      else if (result.body.id && result.body.revision) snapshot.request = result.body;
      try {
        await refresh();
        const latest = snapshot.history.at(-1);
        if (lastOutcome && (action === 'retrieve' || action === 'issue')
          && snapshot.history.length >= historyLength && result.status === 403
          && (action === 'retrieve' ? latest?.action === 'retrieve' : ['initial', 'renewal'].includes(latest?.action))) {
          lastOutcome.reason = latest.reason;
        }
      } catch {
        result.refreshPending = true;
      }
      return result;
    },
  };
}

export function conditionRows(experience) {
  const request = experience.request;
  const plan = request?.benefits.find(benefit => benefit.phase === 'pre-access');
  const briefing = request?.benefits.find(benefit => benefit.phase === 'renewal');
  const due = briefing && Date.parse(briefing.dueAt) <= experience.now();
  return [
    ['Individual permission', 'Checked privately on every retrieval', 'private'],
    ['Community decision', request?.collectiveDecision === 'rejected' ? 'Rejected'
      : request?.collectiveDecision === 'approved' && request.consultationComplete
        ? 'Approval and consultation recorded'
        : request?.collectiveDecision === 'approved' ? 'Approved · consultation pending' : 'Waiting for approval',
    request?.collectiveDecision === 'approved' && request.consultationComplete ? 'ready' : 'pending'],
    ['Independent clearance', request?.institutionalClearance ? 'Clearance recorded' : 'Waiting for clearance',
      request?.institutionalClearance ? 'ready' : 'pending'],
    ['Community benefit', plan?.evidence !== 'verified' ? 'Findings plan awaiting verification'
      : briefing?.evidence === 'verified' ? 'Briefing verified'
        : due ? 'Briefing due · awaiting verification' : 'Findings plan verified · briefing due later',
    plan?.evidence === 'verified' && (!due || briefing?.evidence === 'verified') ? 'ready' : 'pending'],
  ];
}

export function renderConditions(list, experience) {
  const fragment = document.createDocumentFragment();
  for (const [label, description, state] of conditionRows(experience)) {
    const item = document.createElement('li');
    item.dataset.state = state;
    const title = document.createElement('strong');
    const detail = document.createElement('span');
    title.textContent = label;
    detail.textContent = description;
    item.append(title, detail);
    fragment.append(item);
  }
  list.replaceChildren(fragment);
}

export function outcomeText(outcome) {
  if (!outcome) return 'Access has not been tested';
  if (outcome.action === 'retrieve' && outcome.status === 200) return 'Access allowed';
  if (outcome.action === 'issue' && outcome.status === 201) return 'Temporary key issued';
  if (outcome.action === 'retrieve' && outcome.status === 403) return 'Access denied';
  if (outcome.action === 'issue' && outcome.status === 403) return 'Key withheld';
  if (outcome.status === 200 && ['counter', 'reject', 'revoke'].includes(outcome.action)) return 'Access conditions changed';
  return 'Access could not be confirmed';
}
