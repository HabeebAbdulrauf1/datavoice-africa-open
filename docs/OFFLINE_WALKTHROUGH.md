# Demonstrate contributor authority offline

Use a private browser profile and only the generated fictional scenario. Start the gateway with `npm start`. It listens on loopback.

## Manual walkthrough

1. Start a Node REPL in a second terminal. Paste these commands individually. Keep the REPL open to reuse the exact same academic passport.

   ```js
   const origin = 'http://127.0.0.1:3000'
   const create = await fetch(origin + '/api/sessions', { method: 'POST', body: JSON.stringify({ scenario: 'baseline' }) })
   const { sessionToken, contributorToken } = await create.json()
   const headers = { Authorization: 'Bearer ' + sessionToken }
   const issue = purpose => fetch(origin + '/api/requests/' + purpose + '/authorization', { method: 'POST', headers })
   const { passport, datasetId } = await (await issue('academic')).json()
   const retrieve = () => fetch(origin + '/api/repository/' + datasetId + '/records', { headers: { ...headers, 'X-Data-Passport': passport } })
   const show = async response => { console.log(response.status, await response.json()) }
   await show(await retrieve())
   console.log(origin + '/contributor#' + contributorToken)
   ```

   The first retrieval should return 200 and only `sample-1`. Open the printed contributor link in Chromium. Keep the link private. Wait for the ready message.

2. Open Chromium DevTools. In Network, change the throttling setting to **Offline**. Select **Withdraw academic permission**. Confirm **Locally saved: yes**, **Delivery: pending**, and **Acknowledged: no**. Ordinary refresh should reopen the cached shell and preserve those states. Leave DevTools' bypass service worker option off.
3. In the browser select **Sync saved decision** while still offline. Expect **Delivery: failed**, and the decision remains locally saved. In the connected REPL run:

   ```js
   await show(await retrieve())
   await show(await issue('commercial'))
   ```

   Expect 200 for the still-authorized academic request and 403 for commercial access. The custodian has yet to receive the offline refusal.
4. Set DevTools throttling to **No throttling**. The page retries on reconnect. Select **Sync saved decision** if needed. Wait for **Delivery: synchronized** and **Acknowledged: yes**. Refresh again to verify the receipt persists.
5. Run the same two REPL calls. Both should return 403. The academic call still uses the original passport. Clear this origin's test storage when finished.

## Automated reproduction

```sh
npm ci
npm run lint
npm run typecheck
npm test
npx playwright install chromium
npm run test:browser
```

To use an already installed Chromium, skip the download and run `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:browser`. The browser test uses a real Chromium network outage and a separate connected HTTP client. It also drops one response after the custodian commits the refusal, checks that the old passport is already denied, and retries to obtain the original acknowledgment. The HTTP suite covers concurrent repeats, conflicting versions, event ID reuse, forged grants and cross-session isolation.
