import { guideSteps, chapters } from '/guide-steps.js';
import { actions, createExperience, explain, outcomeText, renderConditions, roles } from '/experience.js';

const experience = createExperience();
const find = selector => document.querySelector(selector);
const title = find('#step-title');
const primary = find('#advance');
const back = find('#back');
const feedback = find('#feedback');
const link = find('#open-contributor');
const deadline = find('#deadline');
const progress = find('#chapters');
const rows = find('#conditions');
let stage = 0;
let shown = 0;
let busy = false;
let needsRefresh = false;
let previousMessage = '';
let lastDue;
let openedContributor = false;

function currentChapter() {
  return guideSteps[Math.min(shown, guideSteps.length - 1)][0];
}

function renderProgress() {
  progress.replaceChildren();
  for (const [index, name] of chapters.entries()) {
    const item = document.createElement('li');
    const number = document.createElement('span');
    number.textContent = String(index + 1);
    number.setAttribute('aria-hidden', 'true');
    item.append(number, name);
    if (index === currentChapter()) item.setAttribute('aria-current', 'step');
    if (index < currentChapter()) item.dataset.complete = 'true';
    progress.append(item);
  }
}

function renderAccess() {
  const outcome = experience.outcome;
  const label = outcomeText(outcome);
  if (find('#result-label').textContent !== label) {
    find('#result-label').textContent = label;
    find('#preview-result').textContent = label;
  }
  find('#access-outcome').dataset.result = outcome?.status === 403 ? 'withheld'
    : outcome?.status === 201 || (outcome?.status === 200 && outcome.action === 'retrieve') ? 'allowed' : 'pending';
  find('#result-detail').textContent = outcome?.reason ? explain(outcome.reason)
    : outcome?.records !== undefined
      ? `${outcome.records} eligible synthetic ${outcome.records === 1 ? 'record returned' : 'records returned'}.`
      : outcome?.status === 201 ? 'A request to retrieve records will run the checks again.' : '';
  renderConditions(rows, experience);
}

function updateDeadline() {
  const atRenewalCheck = shown === stage && guideSteps[stage]?.[4] === 'issue' && guideSteps[stage]?.[5] === 403;
  deadline.hidden = !atRenewalCheck;
  const dueAt = experience.request?.benefits.find(benefit => benefit.phase === 'renewal')?.dueAt;
  const seconds = atRenewalCheck && dueAt ? Math.max(0, Math.ceil((Date.parse(dueAt) - experience.now()) / 1000)) : 0;
  if (atRenewalCheck) {
    deadline.textContent = seconds ? `The briefing is due in ${seconds} seconds.` : 'The community briefing is due.';
  }
  primary.disabled = busy || seconds > 0;
  if (seconds !== lastDue && (seconds === 0 || lastDue === 0)) renderAccess();
  lastDue = seconds;
}

function render(focus = false) {
  const done = shown === guideSteps.length;
  const reviewing = shown < stage;
  const [chapter, heading, body, label, action] = guideSteps[shown] ?? [
    5, 'A decision can outlast a disconnection',
    'You saw the custodian apply community terms, withhold renewal for an unmet benefit, and recheck access after the individual decision changed.',
    'Explore stakeholder workspaces', 'done',
  ];
  const role = actions[action]?.[0];
  find('#acting').textContent = `Chapter ${chapter + 1} of 6 · ${role ? roles[role] : chapters[chapter]}`;
  title.textContent = heading;
  find('#step-copy').textContent = body;
  find('#intro').hidden = shown !== 0;
  find('#paths').hidden = action !== 'contributor' || reviewing;
  link.hidden = action !== 'contributor' || reviewing;
  if (!link.hidden) link.href = experience.handoff;
  primary.hidden = action === 'contributor' && !reviewing && !openedContributor;
  primary.textContent = reviewing ? 'Return to current step' : needsRefresh ? 'Refresh recorded conditions'
    : action === 'contributor' ? 'Continue to the access check' : label;
  link.className = openedContributor ? 'quiet-button' : 'primary';
  back.hidden = shown === 0;
  back.disabled = busy;
  feedback.hidden = !previousMessage || reviewing;
  feedback.textContent = previousMessage;
  renderProgress();
  renderAccess();
  updateDeadline();
  if (focus || done) title.focus();
}

async function advance() {
  if (shown < stage) {
    shown = stage;
    render(true);
    return;
  }
  const step = guideSteps[stage];
  if (!step) {
    window.location.assign('/workspaces');
    return;
  }
  const action = step[4];
  if (action === 'contributor') {
    previousMessage = 'Open the private screen and follow the steps. You can check the key before or after the receipt arrives.';
    stage++;
    shown = stage;
    render(true);
    return;
  }
  busy = true;
  primary.disabled = true;
  back.disabled = true;
  feedback.hidden = false;
  feedback.textContent = 'Contacting the custodian…';
  let advanceFocus = false;
  try {
    if (needsRefresh) {
      await experience.refresh();
      needsRefresh = false;
      previousMessage = 'Current conditions loaded.';
    } else if (action === 'start') {
      await experience.start();
      previousMessage = 'A private demo session is ready.';
      stage++;
      advanceFocus = true;
    } else {
      const result = await experience.run(action);
      const expected = step[5] ?? (['submit', 'issue', 'handoff'].includes(action) ? 201 : 200);
      const finalCheck = action === 'retrieve' && expected === 403;
      const keyDeniedByPolicy = !finalCheck || experience.outcome?.reason === 'release_unavailable';
      if (result.status === expected && keyDeniedByPolicy) {
        const outcome = experience.outcome;
        previousMessage = action === 'retrieve' || action === 'issue'
          ? `${outcomeText(outcome)}. ${outcome.reason ? explain(outcome.reason) : ''}`.trim()
          : 'The server recorded your action.';
        stage++;
        advanceFocus = true;
      } else if (finalCheck && result.status === 200) {
        previousMessage = 'Access is still allowed. Check the contributor tab for the receipt and try the same key again.';
      } else {
        previousMessage = explain(experience.outcome?.action === action
          ? experience.outcome.reason : result.body.error);
      }
      needsRefresh = Boolean(result.refreshPending);
      if (needsRefresh) previousMessage += ' Refresh to confirm the conditions before continuing.';
    }
    shown = stage;
  } catch {
    previousMessage = 'The connection did not confirm this action. Check your connection and try again.';
  } finally {
    busy = false;
    render(advanceFocus);
  }
}

primary.addEventListener('click', advance);
link.addEventListener('click', () => {
  openedContributor = true;
  primary.hidden = false;
  primary.textContent = 'Continue to the access check';
  link.className = 'quiet-button';
});
back.addEventListener('click', () => { shown--; render(true); });
find('#paths').addEventListener('change', event => {
  const offline = event.target.value === 'offline';
  find('#offline-help').hidden = !offline;
  find('#online-help').hidden = offline;
});
window.setInterval(updateDeadline, 500);
render();
