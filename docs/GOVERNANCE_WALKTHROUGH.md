# Negotiate, withhold, and renew access

Run `npm start` and open `http://127.0.0.1:3000/governance`. All roles, consultation, evidence and data are fictional. The page is a facilitator view. Each action goes to the server with the designated role credential.

1. **Start isolated demo**, then as researcher **Submit academic request**. Scope is the fictional reference dataset, academic purpose, five minutes and no onward sharing.
2. As community representative, set a briefing deadline you can reach during the demo, then **Counterpropose deadline**. As researcher **Accept proposed terms**. As representative **Approve agreed terms** and **Attest both consultation channels**. As custodian **Record independent clearance**.
3. Try **Issue or renew passport** before a verified findings plan. Expect 403 and an unmet obligation entry in history. As researcher **Submit findings plan**, then as representative **Verify findings plan**. Issue again and expect 201. **Retrieve using current passport** should return HTTP 200 and one synthetic record.
4. As researcher **Request renewal**. At or after the briefing deadline shown in the request view, try **Issue or renew passport** as custodian. Expect 403 and **due benefit unverified**. As researcher **Submit briefing receipt**, then as representative **Reject briefing receipt**. Renewal remains blocked. Submit the receipt again, then verify it as representative. A new issuance should now return 201.
5. Select **Prepare contributor handoff**. Open the single-use link within two minutes. Give the contributor the device and privacy to decide. Follow the [offline walkthrough](OFFLINE_WALKTHROUGH.md) from step 2 for the disconnect and reconnect portion. After the refusal is acknowledged in this same scenario, return to the original facilitator tab. Retrieval using the current passport and a fresh renewal attempt both return 403. The role-scoped history uses a coarse release-unavailable reason. After the acknowledgment, select **Finish and clear this device** in the contributor tab while connected. Cleanup blocks while a decision is pending and asks the contributor to retry if credential revocation could not be confirmed.

Automated checks exercise the live routes and browser controls with a deterministic gateway clock for deadline and expiry boundaries.

```sh
npm ci
npm run lint
npm run typecheck
npm test
PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:browser
```

For Playwright-managed Chromium, run `npx playwright install chromium` and omit the executable path override.
