# CLAUDE.md

**Name:** this app is **waterline-agent** (renamed from website-agent, Dec 2026). The GitHub
repo (`syntellic-agent`), the Vercel project and the Mongo database (`website-agent`) keep their
old names until the operator moves them.

## Source of Truth

These Notion pages are the authoritative specification for the Agent Growth System. **Never contradict them.**

- **System Spec** (HOW it works): https://www.notion.so/3fc08d8fd60281b48ee6ebe632557071
- **Strategy Playbook** (WHY and WHAT): https://www.notion.so/3fc08d8fd6028134a772db2527435128

### Rules

1. **Spec wins over code** — If code and spec disagree, stop and ask before proceeding.
2. **Re-read the Spec Changelog** at the start of each session to catch updates.
3. **Strategy Playbook** defines the model, topics, L-levels, and conversion flow.
4. **System Spec** defines architecture, data models, field names, sync rules, and implementation details.

---

## Chatbot + Content Library (2026-10-22)

```
src/lib/
├── providers/      every outside service, real | mock
│   ├── embedder.ts   Voyage | mock (hashed bag-of-words)
│   ├── store.ts      Mongo (Atlas $vectorSearch) | in-memory
│   ├── llm.ts        Claude (Messages API) | null = templates + rules
│   ├── calendar.ts   mock (Cal.com/Google later)
│   ├── notifier.ts   file | Resend
│   └── index.ts      createProviders("offline" | "live")
├── content/
│   ├── kinds.ts      content kinds registry (post, listing, guide, faq, blog, video)
│   └── ingest.ts     upsert + embed only changed text; derives rootTopicId/branchId
├── search/match.ts topic/branch + post match; listings = exact filters, then similarity
├── chat/
│   ├── engine.ts     state machine: open → explore → offer → capture → book → booked
│   │                 (not ready → nurture; out of area → ended)
│   ├── prompts.ts    ALL prompts: reply (1), extract (2), brief (3), simulated visitor (4)
│   ├── extract.ts    rule-based facts/signals + Claude JSON merged on top
│   ├── specificity.ts when the question is specific enough to offer a meeting
│   ├── writer.ts     Action → words (Claude, or templates offline)
│   ├── brief.ts      Lead (Spec §3) + the brief the agent receives
│   ├── choices.ts    per-client chatbot choices (operator's call); placeholders = today's behaviour
│   ├── http.ts       shared POST handler: caps, rate limits, inspect only for the operator
│   └── service.ts    used by POST /api/chat and /api/chat/inspect
├── niche/report.ts per-branch chat signals (stand-in scoring; CT-17 owns the engine)
└── demo/           fixtures loader + end-to-end run
```

Rules the code follows:
- Code decides every step; Claude only words it and extracts facts. Keeps the flow testable.
- `content_library` is general: flat docs with core fields (`kind`, `title`, `isPublic`, `topicId`,
  `rootTopicId`, `branchId`, `answers`) plus the kind's own fields. Post fields keep exact Spec names.
  The chatbot only ever serves `isPublic: true` (posts: Status = Posted; listings: active/pending).
- Client-specific behaviour lives in `Account.agent` (name, region, service areas, timezone,
  notify email, meeting length). New client = config + data, not code.
- Demo accounts never email anyone.
- Chatbot choices (openers, closing line, turn and message caps, calendar, nurture offer,
  live/paused) are the operator's decisions. They live on the account as `agent.choices`
  (strategy-app); unset ones use `PLACEHOLDER_CHOICES`. `GET /api/accounts/<id>/chatbot`
  (login) lists what's still a placeholder.
- Public chat guard rails (Dec 15 2026 audit): 16 KB body, 2,000-char message limit (kept to
  1,000), per-IP / per-conversation / per-account limits, server-chosen conversation ids bound
  to the session, fixed closing line with no model call for ended or over-long chats. Inspect
  data only on `/api/chat/inspect` (login).
- The first answered visitor turn per (non-demo) account sends `chatbot.live` to notify
  (`src/lib/notify/chatbotLive.ts`), once, with an idempotency key.

Commands:
- `npm test` — includes the offline end-to-end demo test
- `npm run demo:e2e` — writes `out/demo-run/report.md` (add `--traffic` for background visitors,
  `--live` to use real Voyage/Claude/Mongo where keys exist)
- `npm run build:w` — writes `public/w.js`, the visitor script client sites load
- `npm run seed:demo` — seed the demo client into Mongo
- `/demo/chat?post=post-demo-001` — try the chat as a visitor

## Visitors (visitorJourney(), Dec 2026)

Every visit to a client's site as a raw record, and which of the visitor's open questions got
answered. Spec: notify `docs/specs/VISITOR-JOURNEY.md` (approved Dec 29, 2026). Its locked tests are
in `src/lib/visitors/__tests__`: never edit, move or add a file there. Other tests are in
`src/__tests__/visitors`.

```
src/lib/visitors/
├── client.ts       the rules that also run in the browser: same visit?, what may leave a page, the mode
├── journey.ts      a hit → a visit → its record → the counts; leads, links, forgetting (pure)
├── entropy.ts      the object per person: questions ticked off, how it ended, why (pure)
├── browser.ts      /w.js itself: asks first, the notice bar, pages, seconds, taps, forms
├── http.ts         the public routes: size cap, limits, dropped hits counted, always 204
├── connection.ts   a one-way code per connection per day; the IP is never stored or logged
├── store.ts        `sites`, `site_visits` and the rest, in Mongo or memory; saves without losing a hit
├── site-object.ts  the site's questions from the strategy app, with the last good copy kept
├── items.ts        library items and plain pages, with their subject and situation
├── sites.ts, forget.ts, admin.ts   adding a site · forgetting someone · helpers behind the login
├── view.ts         what /accounts/<id>/visitors shows (pure)
└── live.ts         the real database, limiter, notify and strategy behind all of it
```

- Adding a site is one line in its layout: `<script async src=".../w.js" data-site="st_...">`, from
  `/accounts/<id>/visitors` or `POST /api/accounts/<id>/sites { host }`. A site with a content security
  policy must allow this app in `script-src` and `connect-src`.
- `public/w.js` is built from `client.ts` and `browser.ts`. After changing either: `npm run build:w`
  (`npm run build` does it too), and commit the result. A test fails when it's stale.
- Before the mode is known the script stores nothing and sends no hit. It never reads what someone
  types. A new field in a hit needs the spec first.
- A site's server ties a form to a visit with `POST /api/visit/lead` and its form secret:
  `{ siteId, visitId, name, contact, leadId?, leadType? }`. The site sends `lead.captured` itself; this
  sends `journey.linked`.
- For a site's privacy page, `window.waterline.stop()` is the same as "No thanks".
- Chats aren't tied to visits yet (Part B): `chatEventsFor()` in `live.ts` is where that goes, and
  `window.waterline.visitId()` gives the widget the id.

Env: `AGENT_ADMIN_PASSWORD` (required in production), `NOTIFY_URL` + `NOTIFY_APP_KEY`, `STRATEGY_APP_URL` + `STRATEGY_READ_KEY`
(the same key as in the strategy app, 20 characters or more; without it the Visitors page has no questions), `CHAT_LIMIT_*` (optional), `MONGODB_URI`, `MONGODB_DB`, `VOYAGE_API_KEY`, `ANTHROPIC_API_KEY`, `CHAT_MODEL` (optional),
`RESEND_API_KEY` + `LEADS_FROM_EMAIL` (optional), `MATCH_MIN_SCORE` (optional), `CHAT_ALLOWED_ORIGIN`.

Vector indexes: create both definitions in `src/lib/db/indexes.ts` (type "vectorSearch").
