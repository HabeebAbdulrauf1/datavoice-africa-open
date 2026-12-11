const controls = document.querySelector('#controls');
const start = document.querySelector('#start');
const outcome = document.querySelector('#outcome');
const history = document.querySelector('#history');
const request = document.querySelector('#request');
const deadlineStatus = document.querySelector('#benefit-deadline');
let serverOffset = 0;
let credentials;
let current;
let passport;
const instruction = document.querySelector('#instruction');
const contributor = document.querySelector('#contributor');
const hints = {
  submit: 'Community representative: counterpropose the briefing deadline.',
  counter: 'AI developer: accept the proposed terms.',
  accept: 'Community representative: approve the agreed terms and attest both consultation channels.',
  approve: 'Community representative: attest both consultation channels.',
  consult: 'Data custodian: record independent clearance.',
  clear: 'AI developer: submit the findings plan, then have the community verify it.',
  plan: 'Community representative: verify the findings plan.',
  verifyPlan: 'Data custodian: issue the passport. Then retrieve the record as the AI developer.',
  renew: 'Data custodian: issue or renew after the briefing deadline shown below.',
  briefing: 'Community representative: review the briefing receipt.',
  verifyBriefing: 'Data custodian: issue the renewed passport, then retrieve again.',
  handoff: 'Open the contributor link. Disconnect in that tab, save a refusal, then reconnect and wait for acknowledgment. Use the same passport here to retry retrieval.',
};

const actions = {
  submit: ['researcher', 'submit', {
    datasetId: 'fictional-reference', purpose: 'academic', durationMinutes: 5, onwardSharing: false,
  }],
  accept: ['researcher', 'accept'],
  plan: ['researcher', 'evidence', { phase: 'pre-access', artifactId: 'fictional-findings-plan' }],
  briefing: ['researcher', 'evidence', { phase: 'renewal', artifactId: 'fictional-briefing-receipt' }],
  renew: ['researcher', 'renew'],
  counter: ['community', 'counter'],
  approve: ['community', 'approve'],
  reject: ['community', 'reject'],
  consult: ['community', 'consult', { channels: ['offline-assisted', 'open-meeting'] }],
  verifyPlan: ['community', 'verify', { phase: 'pre-access' }],
  verifyBriefing: ['community', 'verify', { phase: 'renewal' }],
  rejectBriefing: ['community', 'refuseEvidence', { phase: 'renewal' }],
  clear: ['custodian', 'clear'],
  issue: ['custodian', 'issue'],
  revoke: ['custodian', 'revoke'],
};

async function api(path, token, body, extraHeaders) {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...extraHeaders,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  return { status: response.status, payload: await response.json() };
}

function addLine(parent, tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.append(node);
}

function showDeadline() {
  const benefit = current?.benefits.find(item => item.phase === 'renewal' && item.evidence !== 'verified');
  deadlineStatus.hidden = !benefit;
  if (!benefit) return;
  const seconds = Math.ceil((Date.parse(benefit.dueAt) - Date.now() - serverOffset) / 1000);
  const text = seconds <= 0
    ? 'Community briefing is due.'
    : `Community briefing is due in ${seconds} seconds.`;
  if (deadlineStatus.textContent !== text) deadlineStatus.textContent = text;
}

async function refresh() {
  const { status, payload } = await api('/api/governance', credentials.researcher);
  if (status !== 200) throw new Error('history');
  current = payload.request;
  serverOffset = payload.serverTime - Date.now();
  showDeadline();
  request.replaceChildren();
  history.replaceChildren();
  if (!current) {
    addLine(request, 'p', 'No request submitted.');
  } else {
    addLine(request, 'p', `${current.purpose} · ${current.durationMinutes} minutes · no onward sharing`);
    addLine(request, 'p', `Terms accepted: ${current.termsAccepted ? 'yes' : 'no'} · community: ${current.collectiveDecision}`);
    addLine(request, 'p', `Consultation: ${current.consultationComplete ? 'recorded' : 'pending'} · clearance: ${current.institutionalClearance ? 'recorded' : 'pending'}`);
    addLine(request, 'p', `Renewal requested: ${current.renewalRequested ? 'yes' : 'no'}`);
    for (const benefit of current.benefits) {
      addLine(request, 'p', `${benefit.requirement} · due ${benefit.dueAt ?? 'before access'} · researcher submits, community verifies · ${benefit.evidence ?? 'awaiting evidence'}`);
    }
  }
  for (const event of payload.history) {
    addLine(history, 'li', `${event.actor} · ${event.action} · ${event.reason.replaceAll('_', ' ')}`);
  }
}

start.addEventListener('click', async () => {
  start.disabled = true;
  try {
    const { status, payload } = await api('/api/sessions', null, { scenario: 'guided' });
    if (status !== 201) throw new Error('setup');
    credentials = {
      researcher: payload.sessionToken, community: payload.communityToken, custodian: payload.custodianToken,
    };
    await refresh();
    controls.hidden = false;
    outcome.textContent = 'Isolated demo started.';
    instruction.textContent = 'AI developer: submit the scoped academic request.';
    controls.querySelector('button').focus();
  } catch {
    start.disabled = false;
    outcome.textContent = 'Could not start the demo.';
  }
});

controls.addEventListener('click', async event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const selected = button.dataset.action;
  const fieldsets = [...controls.querySelectorAll('fieldset')];
  for (const fieldset of fieldsets) fieldset.disabled = true;
  try {
    if (selected === 'handoff') {
      const { status, payload } = await api('/api/governance/handoff', credentials.custodian, {});
      outcome.textContent = status === 201 ? 'Single-use handoff ready for two minutes.' : `HTTP ${status} · ${payload.error}`;
      if (status === 201) {
        contributor.href = '/contributor#handoff=' + payload.code;
        contributor.hidden = false;
        instruction.textContent = hints.handoff;
        contributor.focus();
      }
    } else if (selected === 'retrieve') {
      if (!passport) {
        outcome.textContent = 'Request a passport before retrieving records.';
        return;
      }
      const { status, payload } = await api('/api/repository/' + passport.datasetId + '/records',
        credentials.researcher, null, { 'X-Data-Passport': passport.passport });
      outcome.textContent = status === 200
        ? `HTTP 200 · ${payload.records.map(record => record.sample).join(', ')}`
        : `HTTP ${status} · ${payload.error}`;
      if (status === 200) instruction.textContent = current?.benefits.some(benefit =>
        benefit.phase === 'renewal' && benefit.evidence === 'verified')
        ? 'Contributor: prepare the handoff and try an offline refusal.'
        : 'AI developer: request renewal after the briefing deadline shown below.';
    } else {
      const [role, action, fields] = actions[button.dataset.action];
      const body = action === 'submit' ? fields : {
        requestId: current?.id, revision: current?.revision, ...fields,
      };
      if (action === 'counter') body.dueInSeconds = document.querySelector('#deadline').valueAsNumber;
      const { status, payload } = await api('/api/governance/' + action, credentials[role], body);
      if (payload.passport) passport = payload;
      if (status < 300 && hints[selected]) instruction.textContent = hints[selected];
      if (selected === 'issue' && status === 201) {
        instruction.textContent = 'AI developer: retrieve using the passport just issued.';
      }
      if (selected === 'issue' && status === 403 && current?.renewalRequested) {
        instruction.textContent = 'Check the decision history. For a due benefit, submit the briefing receipt and ask the community to verify it.';
      }
      outcome.textContent = `HTTP ${status} · ${payload.error ?? (payload.passport ? 'passport issued' : 'recorded')}`;
    }
    await refresh();
  } catch {
    outcome.textContent = 'The request or status refresh failed. Retry when connected.';
  } finally {
    for (const fieldset of fieldsets) fieldset.disabled = false;
    if (document.activeElement === document.body) button.focus();
  }
});

window.setInterval(showDeadline, 1000);
