# Mirofish monthly report

Runs the Mirofish swarm on a GitHub Actions runner once a month, using a free OpenAI-compatible AI provider, and turns one month of market data into a report. Workflow: `.github/workflows/mirofish-monthly.yml` (1st of each month, or run it by hand from the Actions tab).

## Steps

1. `collect-seed.js` calls every public data source the content pipeline uses (the fetchers in `scripts/lib/data-fetchers.js` plus the site's own public API) and builds the charts from `knowledge/market_history.json`. Writes `seed.md`, `charts.json` and `sources.json`. No secrets needed.
2. The workflow starts the Mirofish backend (`mirofish/backend`) on the runner.
3. `run-swarm.js` uploads `seed.md`, builds the memory graph, prepares the agents, runs the simulation, generates the report and saves `report.md` with the charts appended as `<chart-data>` blocks.
4. Everything in `mirofish-out/` is uploaded as the run's artifact.

## Charts

`charts.js` computes every chart from real closes (no AI-written numbers), in the chart engine's schema (`js/chart-engine/`), so a report page can render them with `renderChart()` or `extractChartBlocks()`. "Month" means the last 21 trading sessions, because the history file stores closes without dates.

## Secrets

- `ZEP_API_KEY`: Zep Cloud, for Mirofish's memory graph (required).
- `GEMINI_API_KEY`: Google AI Studio free tier (the default provider). The default model is `gemini-flash-latest`, Google's alias for the current Flash model, so a deprecated model name never breaks the run. For more headroom on the free tier's request limits, run it by hand with the model `gemini-flash-lite-latest`.
- Other providers, if you pick them when running by hand: `CEREBRAS_API_KEY`, `GROQ_API_KEY` or `OPENROUTER_API_KEY`.

Add each one under the repository's Settings > Secrets and variables > Actions > New repository secret.

The run stops early with a clear error if a needed secret is missing.

## Not included yet

- Upstox data (needs a daily access token).
- Publishing: the report stays an artifact until the report page exists.
