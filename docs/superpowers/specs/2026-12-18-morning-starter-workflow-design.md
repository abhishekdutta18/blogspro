# Morning Starter — workflow design

Status: draft for review. Nothing here is merged or deployed.
Branch: `claude/morning-starter` (roundup module + tests already committed).

## Goal

Replace the 08:00 IST morning edition with a "morning starter": a market table that never
needs an AI call, plus short feed-driven commentary on top. The ICICI "Morning Market
Starter" PDF is a layout reference only. Its content is never an input.

## Principles

1. The table is deterministic. Prices, day/month/year changes and yields come from Yahoo
   closes through `buildRoundup`. No model writes or edits a number.
2. Every AI stage is optional. If a stage fails, is out of quota or has no key, the pipeline
   falls back to the previous stage's output and still publishes.
3. The feed decides the sections. The writer picks sections from an allowlist; code
   validates them. Asset sections appear only when the asset moved enough or is in the news.
4. One new timer is not needed. The morning edition already runs at 08:00 IST from
   `blogspro-pulse@hourly.timer`.

## Pipeline

```
08:00 IST  blogspro-pulse@hourly.timer
   │
   ├─ 1  ACQUIRE      quotes + 1y histories (fetchHistories range option) + headlines (news-feed.js)
   ├─ 2  TABLE        buildRoundup()                          deterministic, no AI
   ├─ 3  FILTER       Decision 2 scores each headline          optional; fallback = newest N
   ├─ 4  VIEWS        view board (3 personas) ‖ MiroFish consensus      both optional
   ├─ 5  WRITE        one call: title, summary, sections[]     schema + allowlist validated
   ├─ 6  CHECK        deterministic number check + Decision 2 policy questions
   ├─ 7  RENDER       morning-starter-template.js (+ cover image if enabled)
   └─ 8  PUBLISH      generate-institutional-tome.js; board stance feeds the scorecard
```

### 1 Acquire
Extend `fetchHistories` with `range` (default `1mo`). The roundup asks for `1y` so month
and year changes have a base close. Month/year use the close on or before the target date,
with a 7-day gap tolerance, else null (already implemented in `morning-roundup.js`).

### 3 Filter (Gemini Decision 2)
- `gemini-decision-2` through the Decisions API. It returns probabilities, not text, so it
  needs its own small client; `ai-service.js` calls `generateContent` and cannot reach it.
- Fixed question set per headline, for example: moves Indian markets today; about rates,
  oil, currency or a major index; duplicate of another headline in the batch.
- Keep the top N by relevance, drop duplicates. Thresholds are constants, tuned on a few
  days of real feeds. They do not transfer from Decision 1.
- Fallback: no key, error or quota exhausted means take the newest N headlines unfiltered.

### 4 Views
- Existing view board stays: the scorecard grades its stance.
- MiroFish: reuse `generateMiroForecast` from `scripts/lib/mirofish-persona.js`
  (`(marketContext, env)`). It takes market context and returns text with a consensus
  score, a drift label and a forecast block. Call it directly from the pipeline. Do not go
  through `scripts/mirofish-worker.js`, which needs a worker binding and a swarm token.
- Known limits, and the guards for each:
  - It is one prompt asking one model to play 11 agents. It is not a simulation, so the page
    labels it "AI consensus view" and nothing stronger.
  - On failure it returns a canned sentence instead of throwing. The caller must detect that
    sentence and treat the stage as failed, never publish it.
  - Its 0-100 score is uncalibrated. Show the drift label only, not the number.
- The Python backend in `mirofish/` is not used. It needs Zep and its own LLM key and is not
  deployed with the pulse job.

### 5 Write
Modeled on `daily-desk.js` (`sectionPrompt`, `callSection`, `cleanText`, `extractJson`).
Output schema: `title`, `summary`, `keyDevelopments[]`, `sections[]` where each section has
`kind` (`asset` or `theme`), `id` from the allowlist, `heading`, `body`. The prompt says every
figure must be copied from the table or the headlines. Sections outside the allowlist or
with empty bodies are dropped in code.

### 6 Check
- Deterministic: extract every number from the prose; each must appear in the table text or
  the headline text (with rounding tolerance). A failing section is dropped, not edited.
- Decision 2 policy questions: names the publisher; gives a buy/sell instruction; states a
  forecast as fact. A high score drops the section.
- If every section is dropped, publish the table and headlines only.

### 7 Render and 8 Publish
New `morning-starter-template.js` reusing `escapeHtml`, `renderEditionPage` and the
extra-styles hook. `editions.js` marks the morning edition `layout: 'starter'`. A PDF is a
later step, not part of the first PR.

## Model routing

| Stage | Model type | Provider | Notes |
|---|---|---|---|
| Filter, Check | Decision 2 | Gemini | Needs its own client. Quota unconfirmed. |
| Views, Write | Text | Gemma 4 first (14,400/day), Flash Lite (500/day) as backup | Order from the AI Studio quota screenshots; exact API ids still needed. |
| Cover image | Image generation | Gemini | Blocked until an image-model row with nonzero quota is confirmed. |

Live API models (Live 1: 20/day, Duplex 1: 5/day, 65K tokens/min) are not used. Embeddings
are not needed while Decision 2 handles dedup.

Keys go in `/var/www/blogspro/.env` on the pipeline VPS, never in chat or the repo. The code
supports one key per provider. Two keys from the same provider would need a rotation change
and a terms-of-service check.

## Failure policy

| Failure | Result |
|---|---|
| Quotes or histories unavailable | Edition does not publish a starter; falls back to the current morning layout |
| Decision 2 unavailable | Headlines unfiltered, newest N |
| MiroFish unavailable or returns the canned sentence | Section omitted |
| Writer returns invalid JSON | One retry, then table and headlines only |
| Number check drops a section | That section is omitted |
| Cover image fails | No image |

## Build order (one PR each, none merged without review)

1. Core: `fetchHistories` range, writer, template, wiring. The table plus dynamic sections.
2. Decision 2 client, headline filter, policy check.
3. MiroFish stage. Grade its drift label on the scorecard for 30 days; remove the stage if it
   has no edge over the view board.
4. Cover image, once quota is confirmed.

## Open items

- Decision 2 and image-model quota rows (user to paste from AI Studio).
- The second API key: which provider.
- Exact API model ids for Gemma 4 and the Flash Lite models.
- Whether the Forecast tab should be added to the market-edition `site-page.js` nav (it keeps
  its own copy and currently has no Briefings or Forecast tab).
