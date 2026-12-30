# The 08:00 IST morning brief: rules and lessons

Read this before changing the brief in `scripts/lib/market-edition/`. Each rule exists because an earlier version got it
wrong. Running and scheduling it is covered in [deploy/vps/README.md](../deploy/vps/README.md).

## How it works

`index.js` fetches quotes, trends, NSE internals and headlines, then a second round (`briefExtras`) that depends on them.
Four AI calls follow: three analysts (`view-board.js`) and one writer (`brief-writer.js`). The page has no inline script.

**The main rule: code works out facts, the model only explains them.** An instruction in the prompt is a request; a check in
`parseBrief` is a guarantee. When the text goes wrong, first ask which figure the model had to guess, and supply it.

| Question | Answered by |
|---|---|
| Which stocks moved the Nifty, and when did it turn? | `index-drivers.js` |
| What does each analyst vote? | `board-score.js` (the model writes only the reasons) |
| At what price is a sector call wrong? | `sector-bands.js` |
| Did foreign and domestic funds buy shares? | `cash-flows.js` |
| What did the Fed decide at the meeting its minutes cover? | `fed-decision.js` |
| What changed since the last brief? | `brief-state.js`, from the saved snapshot |
| Is a number in the text real? | `figure-check.js` |

## Writing rules learned from review

- **Metal prices are what metal companies sell at.** Their inputs are iron ore, coking coal, alumina and power, for which there
  is no source here. A Chinese share index is not a steel price.
- **Name companies and points, not "heavyweights".** Only some Nifty members are tracked, so say "of the companies we track" and
  never infer what the others did.
- **Say when a reversal happened**, not only where the index ended.
- **Within 0.5% of an average is "at" it.** A 0.6-point gap in the S&P 500 is not a break.
- **One yardstick for "Wrong if".** Every sector uses its own normal two-week move (20-session volatility × √10). Using whichever
  average was nearby put one limit 0.5% away and another 11.7%. The writer adds only the business or policy event.
- **Do not let a model choose a conviction score.** It gives a different one each run. Fixed thresholds do not.
- **Missing data is not neutral.** `board-score.js` once voted "neutral, 5/5" from no data, because a missing value fell through
  its comparisons to 0. Drop the signal; with fewer than three, there is no scored vote.
- **Show both fund figures together.** Funds can buy shares and be short futures at once; the short may be a hedge.
- **Never explain a story from its title.** Without a publisher's summary it is printed as a plain link.
- **Never write about "the headline"** or what an article leaves out.
- **Check a reviewer's facts too.** One review reported a promoter stake sale that no source supported.

## Data sources: what works and what does not

- **Google News RSS gives titles only.** It also returns fewer stories as a search combines more titles (3 gave 61, 6 gave 8, 11
  gave none), so a search has at most four. Publishers' own feeds carry summaries (`DETAILED_FEEDS`).
- **NSE's live API refuses the VPS**, but its archive host serves files, including `top10nifty50_DDMMYY.csv` with index weights.
- **FII and DII cash figures** are read from headlines that name the session date and both amounts. Headlines that disagree give
  no figure.
- **Yahoo's previous close can be wrong** (it turned a 0.14% fall in the ASX 200 into 0.34%). Moves come from daily history there.
- **A futures price is not the index.** It is a later contract; the tape shows its month.
- **Tokyo breaks for lunch at 08:00 IST.** Its price is then a morning-session price, not a close.
- **After an expiry session**, delivery and open-interest changes say nothing about conviction, and the put-call ratio is left out.

## Upkeep

`staleEventLists` warns a month before a dated list runs out. Update by hand:

- `exchange-holidays.js`: Korea's 2027 list was not published when it was written; recheck it.
- `market-events.js`: RBI meeting dates, each financial year.
- `market-holidays.js`: NSE holidays, each December.

## Not solved yet

- The BusinessLine feed has not been tested from the server.
- There is no source for iron ore, coking coal or domestic steel prices, or for the RBI's forward book.
- "Since the last brief" shows how sector calls did, but no long-run accuracy score is kept.
- The page does not explain the gap between S&P 500 futures and the index.

## Checking a change

1. `npm run test:market-edition`. The figures above are covered by `tests/brief-data.test.mjs`. The FPI tests need `cheerio`, so
   run `npm ci` first.
2. Build a page from real data and read it at 1280 px and 390 px wide; the body must not scroll sideways.
3. Raw replies are saved per edition by `snapshot.js`, outside the web root, for diagnosing a bad page. Keep them out of git.
