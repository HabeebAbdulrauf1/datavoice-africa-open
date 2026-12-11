# DataVoice Africa

**Their data travels further than their rights.**

DataVoice Africa explores how people and communities can retain authority over data they share for AI research. It is an early, working proof of concept using only synthetic records and fictional participants. It is not ready to handle real mental health information.

[Try the live demonstration](https://datavoice-private-production.up.railway.app/). No account is required. Start with the short community-promises demo or explore the full four-role walkthrough.

## What the prototype demonstrates

- **Data sovereignty beyond connectivity.** A contributor can save a withdrawal while disconnected. After the server applies it, the repository rechecks an existing access key and withholds the affected record. The browser distinguishes a locally saved decision from its acknowledgment.
- **Community-to-code governance.** A community representative can decline a scoped use or negotiate and approve terms. The custodian checks those terms, consultation, independent institutional clearance, and individual permission before releasing eligible records.
- **Programmable reciprocity.** The research team agrees to concrete benefits. An overdue, unverified obligation blocks renewal. A community representative verifies evidence before renewal can succeed.

## Run locally

Use Node.js 24 with npm. SQLite is provided by Node, and the application has no npm runtime dependencies.

```sh
npm ci
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). The server binds to loopback and stores demo state in `.data/datavoice.sqlite` by default. See [.env.example](.env.example) for optional settings. Use a new browser session and synthetic data for experiments.

## Verify

```sh
npm run lint
npm run typecheck
npm test
npx playwright install chromium
npm run test:browser
```

On Linux, install Chromium system dependencies with `npx playwright install --with-deps chromium` if needed. Browser tests exercise real requests, including offline withdrawal and denial with an already-issued key. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use a compatible system browser.

Read the [architecture](docs/ARCHITECTURE.md), [governance walkthrough](docs/GOVERNANCE_WALKTHROUGH.md), and [offline walkthrough](docs/OFFLINE_WALKTHROUGH.md).

## Limits and roadmap

The prototype uses fictional fixtures, fixed governance rules, scoped demonstration credentials, and a single-host SQLite store. A withdrawal governs future retrieval from this repository. It cannot erase existing copies or reverse completed model training. Browser storage can be cleared, and a saved decision needs a connection before it can change server behavior. The English and illustrative Nigerian Pidgin interfaces require independent review. Automated browser checks do not establish live assistive-technology or community validation.

The next development priorities are configurable, versioned community policies, independent language and accessibility review, and stronger safeguards for assisted participation. Any real-world pilot would require community co-design, institutional and ethics review, and independent security assessment.

## Credits and license

Habeeb Abdulrauf founded and maintains DataVoice Africa.

Copyright 2026 Habeeb Abdulrauf. Released under [Apache-2.0](LICENSE). See [NOTICE](NOTICE) and the [dependency license inventory](docs/DEPENDENCY_LICENSES.md).

See [CONTRIBUTING.md](CONTRIBUTING.md) for contributions and [SECURITY.md](SECURITY.md) for private vulnerability reporting.
