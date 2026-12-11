import { createExperience, explain, renderConditions } from '/experience.js';

const demos = {
  offline: {
    title: 'Can I control my data without internet?',
    description: 'Amina once agreed to share information with university researchers. She wants to stop future access, but her connection comes and goes.',
    setup: 'The demo records the other approvals and gives the team a working temporary key. Your decision can change what that same key can retrieve.',
    ready: 'The university can get one synthetic record. Open the private tab to make Amina’s choice.',
  },
  community: {
    title: 'Can a community decide how its data is used?',
    description: 'A university asks to use records for an AI mental health support tool. The community wants findings returned in plain language. You’re helping decide whether the team can proceed.',
    setup: 'The demo records consultation, the team’s agreement to share findings, and the independent checks. The community’s decision is still open.',
    ready: 'The university cannot get an access key yet. As the representative, approve or refuse this request.',
  },
  benefit: {
    title: 'What happens when AI developers break their promises?',
    description: 'A research team promised to share its findings at a community briefing in exchange for using the community’s data. The briefing is overdue. Can the team get access again?',
    setup: 'The demo sets up a fictional agreement and tests renewal on the server.',
  },
};

const read = selector => document.querySelector(selector);
const requested = new URLSearchParams(location.search).get('case');
const selected = Object.hasOwn(demos, requested) ? requested : 'community';
const demo = demos[selected];
const experience = createExperience();
const start = read('#short-start');
const action = read('#short-action');
const secondary = read('#short-secondary');
const privateLink = read('#short-private');
const reset = read('#short-reset');
const feedback = read('#short-feedback');
let phase = 'setup';
let busy = false;
let latest;

function tell(line) {
  feedback.hidden = !line;
  feedback.textContent = line;
}

function showResult(outcome, label, detail) {
  if (latest && latest.label !== label) {
    const previous = read('#previous-result');
    previous.hidden = false;
    previous.textContent = `Previous server result: ${latest.label} (HTTP ${latest.status}).`;
  }
  latest = { label, status: outcome.status };
  read('#short-label').textContent = label;
  read('#short-detail').textContent = detail;
  read('#short-result').dataset.result = outcome.status === 403 ? 'withheld' : 'allowed';
  read('#short-http').textContent = `Server response: HTTP ${outcome.status}`;
  renderConditions(read('#short-conditions'), experience);
}

async function request(name, status, overrides) {
  const result = await experience.run(name, overrides);
  if (result.status !== status || result.refreshPending) throw new Error('Unexpected server response');
  return experience.outcome;
}

function render() {
  start.hidden = phase !== 'setup' || selected === 'benefit';
  action.hidden = !(phase === 'setup' && selected === 'benefit') && !['decision', 'renewal', 'verify', 'retry', 'recheck'].includes(phase);
  secondary.hidden = phase !== 'decision';
  privateLink.hidden = phase !== 'handoff';
  read('#offline-options').hidden = !['handoff', 'recheck'].includes(phase);
  read('#connection-help').hidden = !['handoff', 'recheck'].includes(phase);
  action.textContent = {
    setup: 'Try to renew access', decision: 'Approve this request', renewal: 'Try to renew access',
    verify: 'Verify the briefing', retry: 'Try renewal again', recheck: 'Check the same key again',
  }[phase] ?? '';
  for (const button of [start, action, secondary]) button.disabled = busy;
  reset.hidden = !['finished', 'failed'].includes(phase);
  if (phase === 'finished') read('#action-context').textContent = '';
}

async function perform(task, { keepFocus = false } = {}) {
  if (busy) return;
  busy = true;
  render();
  try {
    await task();
  } catch {
    phase = 'failed';
    tell('This run could not be confirmed. Start a fresh case to continue.');
  } finally {
    busy = false;
    render();
    if (phase === 'finished') read('#short-label').focus();
    else if (!keepFocus || phase !== 'recheck') {
      if (!action.hidden) action.focus();
      else if (!privateLink.hidden) privateLink.focus();
      else if (!reset.hidden) reset.focus();
    }
  }
}

async function prepare() {
  tell('Setting up a separate fictional case on the server…');
  await experience.start();
  await request('submit', 201);
  // The short deadline makes the missed briefing observable without changing the server clock.
  await request('counter', 200, { dueInSeconds: selected === 'benefit' ? 1 : 15 });
  for (const name of ['accept', 'consult', 'clear', 'plan', 'verifyPlan']) await request(name, 200);

  if (selected === 'community') {
    const before = await request('issue', 403);
    if (before.reason !== 'request_denied') throw new Error('Community gate not confirmed');
    showResult(before, 'Waiting for the community', 'The community has not approved this request.');
    phase = 'decision';
  } else {
    await request('approve', 200);
    await request('issue', 201);
    const first = await request('retrieve', 200);
    showResult(first, 'Access allowed', `${first.records} synthetic record passed all checks.`);
    if (selected === 'offline') {
      await request('handoff', 201);
      privateLink.href = experience.handoff;
      phase = 'handoff';
    } else {
      const briefing = experience.request.benefits.find(item => item.phase === 'renewal');
      const delay = Math.max(0, Date.parse(briefing.dueAt) - experience.now());
      if (delay) await new Promise(resolve => window.setTimeout(resolve, delay + 50));
      phase = 'renewal';
      await checkRenewal();
      return;
    }
  }
  read('#action-context').textContent = demo.ready;
  tell('');
}

async function decide(approve) {
  await request(approve ? 'approve' : 'reject', 200);
  const outcome = await request('issue', approve ? 201 : 403);
  if (approve) {
    const retrieval = await request('retrieve', 200);
    showResult(retrieval, 'Access allowed under these terms', `${retrieval.records} synthetic record passed all checks.`);
    tell('The community’s approval opened the way. The custodian still checked individual permission and the other conditions.');
  } else {
    if (outcome.reason !== 'request_denied') throw new Error('Community refusal not confirmed');
    showResult(outcome, 'Community refused · No access', 'The community declined the request. The university received no data.');
    tell('Independent clearance was recorded before you decided. The team still needed community approval.');
  }
  phase = 'finished';
}

async function checkRenewal() {
  if (!experience.request.renewalRequested) await request('renew', 200);
  const benefit = experience.request.benefits.find(item => item.phase === 'renewal');
  if (Date.parse(benefit.dueAt) > experience.now()) {
    tell('The briefing deadline is about to pass. Try again in a moment.');
    return;
  }
  const result = await request('issue', 403);
  if (result.reason !== 'due_benefit_unverified') throw new Error('Benefit gate not confirmed');
  showResult(result, 'Renewal blocked', 'The agreed community briefing is overdue and hasn’t been verified.');
  read('#action-context').textContent = 'Now suppose the team has done the briefing. The demo submits an example receipt for you to verify as the community representative.';
  tell('Renewal is blocked until the community verifies the briefing.');
  phase = 'verify';
}

async function verifyBenefit() {
  await request('briefing', 200);
  await request('verifyBriefing', 200);
  read('#action-context').textContent = 'You verified the evidence as the community representative. Now see whether the research team can renew access.';
  tell('');
  phase = 'retry';
}

async function retryRenewal() {
  await request('issue', 201);
  const retrieval = await request('retrieve', 200);
  showResult(retrieval, 'Renewal approved', 'The server allowed access again after the community verified the briefing.');
  tell('');
  phase = 'finished';
}

async function recheck() {
  const result = await experience.run('retrieve');
  if (result.refreshPending || ![200, 403].includes(result.status)) throw new Error('Access check not confirmed');
  const outcome = experience.outcome;
  if (result.status === 200) {
    showResult(outcome, 'The same key still works', 'A decision saved offline does not affect the server until it receives it.');
    tell('If the choice is pending, reconnect in the private tab and send it, then check again.');
  } else if (outcome.reason === 'release_unavailable') {
    showResult(outcome, 'The same key can no longer get a record', 'The custodian rechecked individual permissions and withheld the record.');
    tell('The team’s old key cannot override the updated permissions. Copies it already received are unaffected.');
    phase = 'finished';
  } else {
    showResult(outcome, 'Access denied', explain(outcome.reason));
    tell('This result does not confirm that a withdrawal took effect. Start a fresh case to try again.');
    phase = 'finished';
  }
}

read('#case-title').textContent = demo.title;
document.title = demo.title + ' · DataVoice Africa';
read('#case-description').textContent = demo.description;
read('#case-setup').textContent = demo.setup;
read(`[data-case="${selected}"]`).setAttribute('aria-current', 'page');
reset.href = '/try?case=' + selected;
renderConditions(read('#short-conditions'), experience);
start.addEventListener('click', () => perform(prepare));
privateLink.addEventListener('click', () => {
  phase = 'recheck';
  render();
  action.focus();
});
secondary.addEventListener('click', () => perform(() => decide(false)));
action.addEventListener('click', () => perform({
  setup: prepare, decision: () => decide(true), renewal: checkRenewal, verify: verifyBenefit, retry: retryRenewal, recheck,
}[phase], { keepFocus: true }));
read('#offline-options').addEventListener('change', event => {
  const online = event.target.value === 'online';
  read('#disconnect-help').hidden = online;
  read('#send-online').hidden = !online;
});
render();
