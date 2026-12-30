# Console

One page to talk to the agent as a buyer, decide on approval requests, and watch deal events
arrive.

```
npm install
npm run dev      http://localhost:5173, needs the bridge (npm start in ../bridge)
npm test
npm run check
```

The dev server passes `/api` on to the bridge on port 3000. The bridge has no login of its
own and only listens on this computer, so there is no hosted version of this page.

If the guard blocks a reply, the page names the claims that the ledger does not back and shows
what the buyer reads instead. The blocked text itself is only in `Guard_Log__c`.
