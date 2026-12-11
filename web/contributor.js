import { openDecisionQueue } from '/queue.js';
import { copy } from '/contributor-copy.js';

const setup = document.querySelector('#setup');
const status = document.querySelector('#status');
const withdraw = document.querySelector('#withdraw');
const sync = document.querySelector('#sync');
const close = document.querySelector('#close');
const language = document.querySelector('#language');
const contextKey = 'datavoice-contributor';
const credential = location.hash.slice(1);
if (credential) history.replaceState(null, '', location.pathname);

let context;
let queue;
let entry;
let busy = false;
let locked = false;
let closed = false;
let delivery = 'empty';
let setupMessage = 'opening';
let message;

function render() {
  const text = copy[language.value];
  document.documentElement.lang = language.value;
  document.querySelector('#language-note').hidden = language.value !== 'pcm';
  document.title = text.title + ' | DataVoice Africa';
  for (const element of document.querySelectorAll('[data-copy]')) {
    element.textContent = text[element.dataset.copy];
  }
  setup.textContent = text[setupMessage];
  status.textContent = message ? text[message] : '';
  document.querySelector('#decision-status').setAttribute('aria-label', text.statusList);
  document.querySelector('#saved').textContent = text.saved + ': ' + (entry?.event ? text.yes : text.no);
  document.querySelector('#delivery').textContent = text.delivery + ': ' + text[delivery];
  document.querySelector('#receipt').textContent = text.receipt + ': ' + (entry?.receipt ? text.yes : text.no);
  document.querySelector('#participation').hidden = locked || closed;
  document.querySelector('#return').hidden = !closed;
  withdraw.disabled = !queue || busy || locked || Boolean(entry) || context.withdrawn;
  sync.disabled = !entry?.event || busy || locked || Boolean(entry.receipt);
  close.hidden = closed;
  close.disabled = !queue || busy;
}

function api(token, options = {}, path = 'withdrawal') {
  return fetch('/api/contributor/' + path, {
    ...options,
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
    headers: {
      Authorization: 'Bearer ' + token,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
}

function reset() {
  sessionStorage.removeItem(contextKey);
  context = undefined;
  queue = undefined;
  entry = undefined;
  closed = true;
  setupMessage = 'closed';
  message = undefined;
}

async function initialize() {
  context = JSON.parse(sessionStorage.getItem(contextKey));
  language.value = context?.language === 'pcm' ? 'pcm' : 'en';
  const occupied = Boolean(credential && context);
  if (credential && !context) {
    const handoff = credential.startsWith('handoff=');
    const response = handoff
      ? await api(credential.slice(8), { method: 'POST' }, 'handoff')
      : await api(credential);
    if (!response.ok) throw new Error('setup');
    const details = await response.json();
    const { contributorToken, ...scope } = details;
    context = { ...scope, token: handoff ? contributorToken : credential };
    sessionStorage.setItem(contextKey, JSON.stringify(context));
  }
  if (!context) {
    setupMessage = 'open';
    render();
    return;
  }

  await navigator.serviceWorker.register('/offline-worker.js');
  await navigator.serviceWorker.ready;
  queue = await openDecisionQueue(context.queueId);
  entry = await queue.load();
  locked = Boolean(entry?.closed);
  delivery = entry?.receipt ? 'synchronized' : entry?.event ? 'pending' : 'empty';
  setupMessage = locked ? 'closeFailed' : context.withdrawn ? 'already' : 'ready';
  if (entry?.event && !entry.receipt) message = 'pendingText';
  if (occupied && !locked) message = 'occupied';
  render();
}

language.addEventListener('change', () => {
  if (context) {
    context.language = language.value;
    sessionStorage.setItem(contextKey, JSON.stringify(context));
  }
  render();
});

withdraw.addEventListener('click', async () => {
  busy = true;
  render();
  try {
    const pending = {
      event: {
        eventId: crypto.randomUUID(),
        baseVersion: context.version,
        policyVersion: context.policyVersion,
        decision: 'refuse',
      },
    };
    await queue.save(pending);
    entry = pending;
    delivery = 'pending';
    message = 'pendingText';
  } catch {
    entry = await queue.load().catch(() => undefined);
    locked = Boolean(entry?.closed);
    delivery = entry?.receipt ? 'synchronized' : entry?.event ? 'pending' : 'saveFailed';
    message = locked ? 'closeFailed' : entry ? 'exists' : 'saveError';
  } finally {
    busy = false;
    render();
    if (entry?.event && !entry.receipt) sync.focus();
  }
});

async function synchronize() {
  if (!entry?.event || entry.receipt || busy || locked) return;
  busy = true;
  delivery = 'syncing';
  message = 'sending';
  render();

  try {
    const response = await api(context.token, { method: 'POST', body: JSON.stringify(entry.event) });
    if (response.status === 409) throw new Error('conflict');
    if (response.status === 401) throw new Error('expired');
    if (!response.ok) throw new Error('delivery');
    const receipt = await response.json();
    if (receipt.eventId !== entry.event.eventId || receipt.outcome !== 'applied'
      || receipt.version !== entry.event.baseVersion + 1) throw new Error('receipt');
    delivery = 'synchronized';
    message = 'savingReceipt';
    render();
    const acknowledged = { ...entry, receipt };
    await queue.acknowledge(acknowledged);
    entry = acknowledged;
    message = 'effective';
  } catch (error) {
    delivery = 'failed';
    message = ['conflict', 'expired'].includes(error.message) ? error.message : 'failedText';
  } finally {
    busy = false;
    render();
  }
}

close.addEventListener('click', async () => {
  busy = true;
  render();
  try {
    await queue.close();
    locked = true;
    entry = undefined;
    const response = await api(context.token, { method: 'DELETE' }, 'session');
    if (!response.ok) throw new Error('close');
    reset();
  } catch (error) {
    message = error.message === 'pending' ? 'pendingClose' : 'closeFailed';
    if (locked) setupMessage = 'closeFailed';
  } finally {
    busy = false;
    render();
    if (closed) setup.focus();
  }
});

sync.addEventListener('click', synchronize);
window.addEventListener('online', synchronize);
window.addEventListener('hashchange', () => {
  if (!location.hash) return;
  if (!context) {
    location.reload();
    return;
  }
  history.replaceState(null, '', location.pathname);
  message = 'occupied';
  render();
});
render();
initialize().catch(() => {
  queue = undefined;
  setupMessage = 'setupError';
  render();
});
