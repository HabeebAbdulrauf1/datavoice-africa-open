import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createFixture, scenarios } from './fixtures.ts';
import type { AccessRequest } from './fixtures.ts';
import { createGovernance } from './governance.ts';
import { evaluate } from './policy.ts';
import { createWithdrawalScope, parseWithdrawal } from './withdrawal.ts';

import { memoryStore } from './store.ts';
import type { DemoSession, SessionStore } from './store.ts';
import { serveExplainer } from './video.ts';
import type { createStagingGate } from './staging.ts';

type Reply = { status: number; body: unknown };
const reply = (status: number, body: unknown): Reply => ({ status, body });
const unauthenticated = () => reply(401, { error: 'authentication_required' });
const denied = () => reply(403, { error: 'access_denied' });
const missing = () => reply(404, { error: 'not_found' });
const headers = {
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

const sessionLifetime = 60 * 60_000;
const token = () => randomBytes(32).toString('base64url');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  response.end(JSON.stringify(body));
}

async function readJson(request: IncomingMessage) {
  let body = '';
  request.setEncoding('utf8');
  let bytes = 0;
  for await (const chunk of request) {
    bytes += Buffer.byteLength(chunk);
    if (bytes <= 1024) body += chunk;
  }
  if (bytes > 1024) return null;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
}

const shell = new Map([
  ['/', ['landing.html', 'text/html']],
  ['/demo', ['demo.html', 'text/html']],
  ['/try', ['try.html', 'text/html']],
  ['/try.js', ['try.js', 'text/javascript']],
  ['/demo.js', ['demo.js', 'text/javascript']],
  ['/workspaces', ['workspaces.html', 'text/html']],
  ['/workspaces.js', ['workspaces.js', 'text/javascript']],
  ['/experience.js', ['experience.js', 'text/javascript']],
  ['/product.css', ['product.css', 'text/css']],
  ['/explainer-poster.webp', ['explainer-poster.webp', 'image/webp']],
  ['/amina.webp', ['amina.webp', 'image/webp']],
  ['/guide-steps.js', ['guide-steps.js', 'text/javascript']],
  ['/identity.css', ['identity.css', 'text/css']],
  ['/contributor-copy.js', ['contributor-copy.js', 'text/javascript']],
  ['/governance', ['governance.html', 'text/html']],
  ['/governance.js', ['governance.js', 'text/javascript']],
  ['/contributor', ['contributor.html', 'text/html']],
  ['/contributor.css', ['contributor.css', 'text/css']],
  ['/contributor.js', ['contributor.js', 'text/javascript']],
  ['/queue.js', ['queue.js', 'text/javascript']],
  ['/offline-worker.js', ['offline-worker.js', 'text/javascript']],
]);

type GatewayOptions = { store?: SessionStore; publicDemo?: boolean; publicReview?: boolean; requestsPerMinute?: number; stagingGate?: ReturnType<typeof createStagingGate> };

export function createGateway(now = Date.now, seedFixture = createFixture, options: GatewayOptions = {}) {
  const store = options.store ?? memoryStore();
  const windows = new Map<string, number>();
  let rateWindow = -1;

  function allow(address: string, time: number) {
    const window = Math.floor(time / 60_000);
    if (window !== rateWindow) {
      windows.clear();
      rateWindow = window;
    }
    const previous = windows.get(address) ?? 0;
    if ((!previous && windows.size >= 2048) || previous >= (options.requestsPerMinute ?? 240)) return false;
    windows.set(address, previous + 1);
    return true;
  }

  function audit(session: DemoSession, action: DemoSession['audit'][number]['action'], decision: string, time: number) {
    if (session.audit.length === 100) session.audit.shift();
    session.audit.push({ action, decision, at: time });
  }

  function issuePassport(session: DemoSession, access: AccessRequest, minutes: number, time: number,
    generation?: number, expiresBy = Infinity) {
    const secret = token();
    for (const [key, value] of Object.entries(session.passports)) {
      if (value.expiresAt <= time || (generation !== undefined && value.generation !== generation)) {
        delete session.passports[key];
      }
    }
    const activeKeys = Object.keys(session.passports);
    if (activeKeys.length >= 32) delete session.passports[activeKeys[0]];
    const expiresAt = Math.min(time + minutes * 60_000, session.expiresAt, expiresBy);
    const policyVersion = session.fixture.charter.version;
    session.passports[digest(secret)] = {
      requestId: access.id, datasetId: access.datasetId, purpose: access.purpose,
      policyVersion, expiresAt, generation,
    };
    return {
      passport: secret, datasetId: access.datasetId, purpose: access.purpose,
      policyVersion, expiresAt: new Date(expiresAt).toISOString(),
    };
  }

  function createSession(input: unknown, time: number, insert: (session: DemoSession) => boolean) {
    const scenario = scenarios.find(candidate =>
      input && typeof input === 'object' && Object.keys(input).length === 1
      && 'scenario' in input && input.scenario === candidate);
    if (!scenario || (options.publicDemo && scenario !== 'guided')) {
      return reply(400, { error: 'invalid_scenario' });
    }
    const sessionToken = token();
    const contributorToken = token();
    const researcherKey = digest(sessionToken);
    const session: DemoSession = {
      id: randomUUID(), researcherKey, expiresAt: time + sessionLifetime, fixture: seedFixture(scenario),
      audit: [], governanceKeys: {}, withdrawal: { version: 1 }, passports: {},
    };
    if (scenario !== 'guided') session.contributorKey = digest(contributorToken);
    const credentials = { sessionToken, role: 'demo-researcher', scenario };
    let result: object = { ...credentials, contributorToken };
    if (scenario === 'guided' || scenario === 'negotiation') {
      const communityToken = token();
      const custodianToken = token();
      session.governance = { history: [] };
      session.governanceKeys = {
        [researcherKey]: 'researcher', [digest(communityToken)]: 'community', [digest(custodianToken)]: 'custodian',
      };
      result = {
        ...credentials, communityToken, custodianToken,
        ...(scenario === 'negotiation' ? { contributorToken } : {}),
      };
    }
    return insert(session) ? reply(201, result) : reply(503, { error: 'session_capacity' });
  }

  function contributorRoute(session: DemoSession | undefined, key: string, method: string,
    path: string, input: unknown, time: number): Reply {
    if (method === 'DELETE' && path === '/api/contributor/session') {
      if (session?.contributorKey === key) delete session.contributorKey;
      return reply(200, { closed: true });
    }
    if (method === 'POST' && path === '/api/contributor/handoff') {
      if (!session?.handoff || session.handoff.key !== key || session.handoff.expiresAt <= time) {
        return reply(401, { error: 'handoff_unavailable' });
      }
      delete session.handoff;
      session.handoffClaimed = true;
      const contributorToken = token();
      session.contributorKey = digest(contributorToken);
      const scope = createWithdrawalScope(session.fixture, session.withdrawal);
      return reply(200, { contributorToken, queueId: session.id, ...scope.status() });
    }
    if (path !== '/api/contributor/withdrawal') return missing();
    if (!session || session.contributorKey !== key) return unauthenticated();
    const scope = createWithdrawalScope(session.fixture, session.withdrawal);
    if (method === 'GET') return reply(200, { queueId: session.id, ...scope.status() });
    if (method !== 'POST') return missing();
    const event = parseWithdrawal(input);
    if (!event) return reply(400, { error: 'invalid_withdrawal' });
    const result = scope.sync(event);
    if (result.conflict) return reply(409, { error: result.conflict });
    if (!result.replay) audit(session, 'withdraw', 'applied', time);
    return reply(200, result.receipt);
  }

  function governanceRoute(session: DemoSession | undefined, key: string, method: string,
    action: string | undefined, input: unknown, time: number): Reply {
    const role = session?.governanceKeys[key];
    if (!session?.governance || !role) return unauthenticated();
    const lifecycle = createGovernance(session.fixture, session.governance);
    if (method === 'GET' && !action) return reply(200, { ...lifecycle.view(), serverTime: time });
    if (method !== 'POST' || !action) return missing();
    if (action === 'handoff') {
      if (role !== 'custodian') return reply(403, { error: 'role_required' });
      if (session.handoffClaimed || session.contributorKey) return reply(409, { error: 'contributor_active' });
      const code = token();
      session.handoff = { key: digest(code), expiresAt: Math.min(session.expiresAt, time + 120_000) };
      return reply(201, { code });
    }
    return lifecycle.act(role, action, input, time, (state, expiresBy) =>
      issuePassport(session, state.access, state.durationMinutes, time, state.passportGeneration, expiresBy));
  }

  function repositoryRoute(session: DemoSession | undefined, key: string, issue: string | undefined,
    dataset: string | undefined, passport: string | string[] | undefined, time: number): Reply {
    if (!session || session.researcherKey !== key) return unauthenticated();
    if (issue) {
      const access = session.fixture.requests.find(candidate => candidate.id === issue);
      const result = access && evaluate(session.fixture, access);
      audit(session, 'issue', result?.denied ?? (result ? 'allowed' : 'unknown_request'), time);
      return access && result && !result.denied ? reply(201, issuePassport(session, access, 5, time)) : denied();
    }

    const lifecycle = session.governance && createGovernance(session.fixture, session.governance);
    const authorization = typeof passport === 'string' && /^[A-Za-z0-9_-]{43}$/.test(passport)
      ? session.passports[digest(passport)] : undefined;
    function refuse(reason: string, historyReason: string) {
      lifecycle?.note(time, 'researcher', 'retrieve', historyReason);
      if (session) audit(session, 'retrieve', reason, time);
      return denied();
    }
    if (!authorization || authorization.expiresAt <= time || authorization.datasetId !== dataset
      || authorization.policyVersion !== session.fixture.charter.version) {
      return refuse('invalid_passport', 'passport_invalid_or_expired');
    }
    const negotiated = lifecycle?.current(time, 'retrieve', authorization.requestId);
    if (lifecycle && (!negotiated || negotiated.passportGeneration !== authorization.generation)) {
      return refuse('invalid_passport', 'passport_superseded');
    }
    const access = negotiated?.access ?? session.fixture.requests.find(candidate => candidate.id === authorization.requestId);
    if (!access || access.purpose !== authorization.purpose || access.datasetId !== authorization.datasetId) {
      return refuse('invalid_scope', 'release_unavailable');
    }
    const result = evaluate(session.fixture, access);
    if (result.denied) return refuse(result.denied, 'release_unavailable');
    lifecycle?.note(time, 'researcher', 'retrieve', 'allowed');
    audit(session, 'retrieve', 'allowed', time);
    return reply(200, { records: result.records });
  }

  async function route(request: IncomingMessage, response: ServerResponse) {
    if (options.publicReview) response.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (options.stagingGate && !await options.stagingGate(request, response, path)) return;
    const method = request.method ?? '';
    if (options.publicReview && path === '/healthz' && method === 'GET') {
      response.writeHead(200, { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain' });
      return response.end('ok');
    }
    if (path === '/datavoice-explainer.mp4' && (method === 'GET' || method === 'HEAD')) {
      return serveExplainer(request, response);
    }
    const asset = shell.get(path);
    if (method === 'GET' && asset) {
      const content = await readFile(new URL('../web/' + asset[0], import.meta.url));
      response.writeHead(200, {
        'Content-Type': asset[1] + '; charset=utf-8', 'Cache-Control': 'no-cache', ...headers,
      });
      return response.end(content);
    }
    if (!path.startsWith('/api/')) return json(response, 404, { error: 'not_found' });
    if (request.headers['sec-fetch-site'] === 'cross-site') {
      return json(response, 403, { error: 'cross_site_request' });
    }
    if (!allow(request.socket.remoteAddress ?? '', now())) {
      response.setHeader('Retry-After', '60');
      return json(response, 429, { error: 'rate_limited' });
    }

    const matchedIssue = method === 'POST' && /^\/api\/requests\/(academic|commercial)\/authorization$/.exec(path);
    const matchedRetrieval = method === 'GET' && /^\/api\/repository\/([^/]+)\/records$/.exec(path);
    const issue = matchedIssue ? matchedIssue[1] : undefined;
    const dataset = matchedRetrieval ? matchedRetrieval[1] : undefined;
    const governance = /^\/api\/governance(?:\/([A-Za-z]+))?$/.exec(path);
    const contributor = path.startsWith('/api/contributor/');
    const bootstrap = method === 'POST' && path === '/api/sessions';
    if (!issue && !dataset && !governance && !contributor && !bootstrap) {
      return json(response, 404, { error: 'not_found' });
    }
    const input = method === 'POST' ? await readJson(request) : undefined;
    const bearer = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? '');
    const key = bearer ? digest(bearer[1]) : '';
    const time = now();
    let result: Reply;
    try {
      result = store.run(bootstrap ? '' : key, time, (session, insert) => {
        if (bootstrap) return createSession(input, time, insert);
        if (contributor) return contributorRoute(session, key, method, path, input, time);
        if (governance) return governanceRoute(session, key, method, governance[1], input, time);
        return repositoryRoute(session, key, issue, dataset, request.headers['x-data-passport'], time);
      });
    } catch {
      response.setHeader('Retry-After', '1');
      return json(response, 503, { error: 'state_unavailable' });
    }
    return json(response, result.status, result.body);
  }

  return createServer({ requestTimeout: 12_000, headersTimeout: 8_000, connectionsCheckingInterval: 1_000 },
    (request, response) => {
      route(request, response).catch(() => {
        if (!response.headersSent && !response.destroyed) json(response, 500, { error: 'internal_error' });
      });
    });
}
