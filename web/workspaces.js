import { createExperience, explain, outcomeText, renderConditions, roles } from '/experience.js';

const experience = createExperience();
const find = selector => document.querySelector(selector);
const nav = find('.role-nav');
const buttons = find('#workspace-actions');
const summaries = {
  researcher: ['AI developer', 'Request a specific use, accept the community’s terms and submit evidence of what you return. The custodian issues the access key.'],
  community: ['Community representative', 'Set conditions, record consultation and decide whether the research team provided the benefit it promised. Individual choices remain private.'],
  custodian: ['Data custodian', 'Record independent clearance and issue or revoke temporary access. The gateway checks the conditions when the team requests records.'],
  contributor: ['Contributor', 'Decide whether the team can keep accessing your record for this purpose. The decision is made in a separate private screen.'],
};
const historyLabels = {
  submitted: 'Request submitted', proposed_terms: 'Community terms proposed',
  recorded: 'Decision recorded', passport_issued: 'Temporary access key issued',
  allowed: 'Retrieval allowed', due_benefit_unverified: 'Renewal held until the due benefit is verified',
  verified: 'Benefit evidence verified', rejected: 'Evidence rejected',
  illustrative_consultation_attested: 'Consultation recorded',
  independent_clearance_recorded: 'Independent clearance recorded',
  renewal_requested: 'Renewal requested', passport_revoked: 'Temporary access key revoked',
  community_rejected: 'The community rejected the request',
};
let busy = false;

function roleFromUrl() {
  const name = new URLSearchParams(location.search).get('role');
  return Object.hasOwn(summaries, name) ? name : 'researcher';
}

function button(action, label, secondary = false) {
  const item = document.createElement('button');
  item.type = 'button';
  item.className = secondary ? 'quiet-button' : 'primary';
  item.textContent = label;
  item.disabled = busy;
  item.dataset.action = action;
  buttons.append(item);
}

function renderActions(role) {
  buttons.replaceChildren();
  const request = experience.request;
  const [plan, briefing] = request?.benefits ?? [];
  const status = find('#request-status');

  if (role === 'contributor') {
    status.textContent = 'Ask the custodian to open a private screen. You can save a refusal offline there and see whether your browser received a receipt.';
    if (experience.handoff) {
      const link = document.createElement('a');
      link.className = 'primary';
      link.href = experience.handoff;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Open private contributor screen (new tab)';
      buttons.append(link);
    }
    return;
  }
  if (!experience.started) {
    status.textContent = 'Start one isolated session, then switch roles here as the request moves forward.';
    button('start', 'Start workspace session');
    return;
  }
  if (!request) {
    status.textContent = 'The AI developer has not submitted the request.';
    if (role === 'researcher') button('submit', 'Submit academic request');
    return;
  }
  status.textContent = `Academic use · ${request.durationMinutes}-minute key · no onward sharing.`;
  if (role === 'researcher') {
    if (!request.termsAccepted && request.collectiveDecision !== 'rejected') button('accept', 'Accept the proposed terms');
    if (request.termsAccepted && (!plan?.evidence || plan.evidence === 'rejected')) button('plan', 'Submit findings plan');
    if (request.initialIssued && !request.renewalRequested) button('renew', 'Request renewal');
    if (request.initialIssued && (!briefing?.evidence || briefing.evidence === 'rejected')) button('briefing', 'Submit briefing receipt');
    if (experience.passport) button('retrieve', 'Try the current access key', true);
  } else if (role === 'community') {
    if (request.termsAccepted && request.collectiveDecision !== 'approved' && !request.consultationComplete) button('consult', 'Record consultation');
    if (request.termsAccepted && request.collectiveDecision === 'pending') button('approve', 'Approve agreed terms');
    if (request.collectiveDecision === 'pending') button('counter', 'Propose a 15-second demo deadline', true);
    if (plan?.evidence === 'submitted') button('verifyPlan', 'Verify findings plan');
    if (briefing?.evidence === 'submitted') {
      button('verifyBriefing', 'Verify briefing receipt');
      button('rejectBriefing', 'Reject briefing evidence', true);
    }
    if (request.collectiveDecision !== 'rejected') button('reject', 'Reject covered use', true);
    else button('counter', 'Propose new terms');
  } else {
    if (request.termsAccepted && !request.institutionalClearance) button('clear', 'Record independent clearance');
    if (!request.initialIssued || request.renewalRequested) button('issue', 'Check and issue a key');
    if (experience.passport) button('revoke', 'Revoke the key', true);
    if (!experience.handoff) button('handoff', 'Prepare private contributor screen', true);
  }
}

function render(focus = false) {
  const role = roleFromUrl();
  find('#role-title').textContent = summaries[role][0];
  find('#role-summary').textContent = summaries[role][1];
  for (const link of nav.querySelectorAll('a')) {
    if (link.dataset.role === role) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  renderActions(role);
  renderConditions(find('#workspace-conditions'), experience);
  find('#workspace-outcome').textContent = outcomeText(experience.outcome);
  const list = find('#workspace-history');
  list.replaceChildren();
  find('#history-empty').hidden = role !== 'contributor' && experience.history.length > 0;
  if (role !== 'contributor') {
    for (const event of experience.history.slice(-8).reverse()) {
      const item = document.createElement('li');
      item.textContent = `${roles[event.actor] ?? event.actor} · ${historyLabels[event.reason] ?? explain(event.reason)}`;
      list.append(item);
    }
  } else {
    find('#history-empty').hidden = false;
    find('#history-empty').textContent = 'Your private receipt is available in the contributor screen.';
  }
  if (role !== 'contributor') find('#history-empty').textContent = 'No actions recorded in this session.';
  if (focus) find('#role-title').focus();
}

nav.addEventListener('click', event => {
  const link = event.target.closest('a[data-role]');
  if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  history.pushState(null, '', link.href);
  find('#workspace-feedback').textContent = '';
  render(true);
});
window.addEventListener('popstate', () => {
  find('#workspace-feedback').textContent = '';
  render(true);
});

buttons.addEventListener('click', async event => {
  const pressed = event.target.closest('button[data-action]');
  if (!pressed || busy) return;
  const action = pressed.dataset.action;
  const role = roleFromUrl();
  busy = true;
  for (const control of buttons.querySelectorAll('button')) control.disabled = true;
  let message;
  try {
    if (action === 'start') {
      await experience.start();
      message = 'This isolated session is ready.';
    } else {
      const result = await experience.run(action);
      message = result.status < 300
        ? action === 'retrieve' ? outcomeText(experience.outcome) : 'The server recorded your action.'
        : explain(experience.outcome?.action === action ? experience.outcome.reason : result.body.error);
      if (action === 'handoff' && result.status === 201) message = 'Private link ready for two minutes. Open the contributor workspace to hand over the screen.';
      if (result.refreshPending) message += ' Some conditions could not be refreshed.';
    }
  } catch {
    message = 'The connection did not confirm the action. Check your connection before trying again.';
  } finally {
    busy = false;
    render();
    if (roleFromUrl() === role) {
      find('#workspace-feedback').textContent = message;
      const next = [...buttons.querySelectorAll('button')].find(control => control.dataset.action === action)
        ?? buttons.querySelector('button');
      (next ?? find('#role-title')).focus();
    }
  }
});

render();
