# ClubFolio

A portfolio builder for student investment clubs. A club describes its goals and limits; ClubFolio forecasts returns by regression, then finds the best portfolio with linear programming. The result comes in whole shares, with trades if the club already owns stocks. Last, it compares aggressive, balanced and defensive choices across bear, base and bull markets.

> **Not investment advice: educational prototype.**

## The six steps

1. **Setup:** club name, goal, risk preset (fills in the limits; moving a slider switches to *custom*), time horizon, company size, allowed sectors, values screens, tickers to avoid and to consider, budget, market outlook, and limits: cash reserve, max % per stock, max % per sector, max portfolio beta, min dividend yield. Advanced: at least N holdings, each at least X%.
2. **Holdings** (optional): paste positions or upload a broker CSV (Symbol + Quantity columns; Fidelity exports work, and money-market lines count as cash). Then set new cash and the max % of the portfolio to sell. A snapshot shows value, beta, forecast return, gain/loss, and a tag for every limit the portfolio breaks.
3. **Stocks:** *Live market* (the backend screens the S&P 500), *Upload my own* (Yahoo history CSVs), or *Practice data* (15 simulated companies, works offline).
4. **Forecast:** alpha, beta, R² and forecast for each stock. Click a stock for its scatter plot against the market with the regression line. Expected return = alpha + beta × forecast market return. Advanced: historical mean and AR(1).
5. **Optimize:** an LP maximizes forecast return under these constraints:
   - Budget: Σw = 1 − cash reserve.
   - Caps per stock and per sector.
   - Portfolio beta cap.
   - Minimum dividend yield.
   - Optionally, at least N holdings each ≥ X% (binary variables, branch and bound).
   - When rebalancing, a sell limit (sᵢ ≥ hᵢ − wᵢ, Σsᵢ ≤ max sell).

   Weights become whole shares, and the page shows holdings or trades, sector bars, binding limits (the gain from loosening each, found by re-solving), risk charts and a copyable trade list. If no portfolio is possible, it explains why in plain English.
6. **Decide:** aggressive / balanced / defensive portfolios (they differ only in the beta cap), plus your optimized portfolio and current holdings. They go into a payoff table across bear / base / bull with editable returns and probabilities, scored by EMV, maximax and maximin, with a one-sentence summary.

## Sharing a setup

Everything a person enters is saved only in their own browser. To show someone your work, click **Share** at the top of the page and send the link. It carries your setup, limits, holdings, scenarios and current step inside the link itself, so nothing is stored on a server. For live stocks, the link lists the tickers and the other person's browser downloads fresh prices for them. Uploaded CSV data is too big for a link, so it isn't included. Links are validated on open: every field is checked and clamped, so a tampered link can't break the app.

## Setup

You need Node 18+ and Python 3.10+.

```bash
cd frontend
npm install
```

```bash
cd backend
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

### Run (development)

In one terminal, the API on port 8000:

```bash
cd backend && uvicorn app.main:app --reload --port 8000
```

In another, the frontend on port 5173 (it forwards `/api` to port 8000):

```bash
cd frontend && npm run dev
```

Open http://localhost:5173. Practice data and uploads work without the backend; only *Live market* needs it.

### Run (single server, e.g. for deployment)

```bash
cd frontend && npm run build
```

```bash
cd backend && uvicorn app.main:app --host 0.0.0.0 --port 8000
```

FastAPI serves `frontend/dist` at `/` when it exists, so one process serves both. To host the frontend elsewhere, build it with `VITE_API_BASE=https://your-api.example.com` and add that origin to the CORS list in `backend/app/main.py`.

### Put it online (free, on Render)

The repo includes a `Dockerfile` (builds the website, then serves it and the API from one FastAPI server) and a `render.yaml` blueprint.

1. Sign up at https://render.com with your GitHub account.
2. Choose **New → Blueprint**, give Render access to this repository, and select it.
3. Click **Apply**. The first build takes a few minutes; you then get a public address like `https://clubfolio-xxxx.onrender.com`.

Every push to `main` redeploys automatically. On the free plan the server sleeps after about 15 minutes without visitors, and the first visit after that takes up to a minute to wake it. Open the site yourself shortly before someone else needs it. If Yahoo Finance ever refuses the server's requests, *Practice data* and *Upload my own* still work, because they run entirely in the browser.

### Tests

```bash
cd frontend && npm test
```

```bash
cd backend && python -m pytest
```

- **Frontend (Vitest)**, against the engine:
  - Simplex vs brute-force vertex enumeration on 300 random LPs.
  - Branch and bound vs trying every subset.
  - Whole-share rounding never breaks a limit, on random budgets.
  - Regression recovers the simulated betas.
  - Rebalancing sell limits.
  - Holdings parser on pasted text and Fidelity/Schwab-style CSVs; Yahoo CSV parser.
  - The decision table.
- **Backend (pytest)**: replaces `yfinance` with a fake, so the tests never touch the network. They cover:
  - The universe and sector mapping.
  - Screening filters, must-includes, sector spread, income and size.
  - History alignment and dropped tickers.
  - Quotes, the risk-free rate, and the one-day cache.

## Project layout

```
frontend/
  index.html
  src/
    engine/        pure JS, no DOM: unit-tested
      simplex.js       two-phase simplex (Bland's rule)
      mip.js           branch and bound for 0/1 variables
      regression.js    OLS market model, historical mean, AR(1)
      portfolio.js     LP model, binding limits, infeasibility explanations
      wholeShares.js   rounding to whole shares + trade list text
      risk.js          covariance, risk contributions, SML
      holdings.js      profile filters, holdings snapshot
      parsers.js       holdings and Yahoo CSV parsers
      decision.js      payoff table, EMV, maximax, maximin
      practice.js      15 simulated stocks
      share.js         share links: encode, decode, validate
      constants.js     sectors, presets, scenarios
    ui/            one module per step + charts and DOM helpers
    state.js       app state, localStorage, shared derived values
    api.js         backend client
    styles.css
  tests/
backend/
  app/
    main.py        FastAPI endpoints
    market.py      universe, cached history/quotes, monthly return alignment
    screen.py      candidate screening
    sectors.py     GICS → app sectors, values-screen exclusion lists
    yahoo.py       the only module that talks to yfinance
    cache.py       JSON disk cache (1 day)
  data/sp500.csv   S&P 500 constituents
  tests/
```

## API

| Endpoint | What it returns |
|---|---|
| `GET /api/universe` | S&P 500 list with GICS sector/sub-industry, mapped app sector, failed values screens |
| `POST /api/screen` | `{sectors, screens, avoid, consider, owned, goal, size, n}` → N candidates plus notes |
| `GET /api/history?tickers=AAPL,KO` | Monthly returns for 5 years for each ticker and SPY, aligned by month; `dropped` lists tickers with missing or short data |
| `GET /api/quote?tickers=…` | Latest price, trailing 12-month dividend yield, market cap, name, sector |
| `GET /api/riskfree` | 13-week T-bill yield from Yahoo `^IRX`, used as r_f |

Responses are cached on disk (`backend/cache/`, or `CLUBFOLIO_CACHE_DIR`) for a day, one file per ticker. A ticker with no data is dropped and reported to the frontend instead of failing the request.

### How screening works

1. Filter the S&P 500 by allowed sectors, values screens and tickers to avoid.
2. Download history for that pool and estimate each stock's beta and dividend yield.
3. Split the free slots evenly across sectors. Within each sector, rank by goal: income puts dividend payers (≥ 1.5%) first, growth puts stronger 5-year returns first.
4. Pick stocks spread across the sector's beta range.
5. Always add tickers to consider and tickers the club owns.
6. When a company size is chosen, apply it (using market caps) before splitting slots.

**Values screens** are GICS sub-industry exclusion lists, documented in `backend/app/sectors.py`:

| Screen | Excludes |
|---|---|
| Tobacco | Tobacco |
| Weapons | Aerospace & Defense (this also removes commercial aerospace) |
| Fossil fuels | Oil & gas producers, refiners, pipelines, equipment/services, coal |
| Gambling | Casinos & Gaming |
| Alcohol | Brewers; Distillers & Vintners |

GICS has 11 sectors; the app has 10, with Materials folded into **Industrials & Materials**.

## Where the data comes from

- **Constituents:** `backend/data/sp500.csv`, from the open [datasets/s-and-p-500-companies](https://github.com/datasets/s-and-p-500-companies) list (ticker, name, GICS sector, sub-industry). The list changes when the index is rebalanced, so refresh the file now and then.
- **Prices, dividends, market caps, T-bill rate:** Yahoo Finance via the unofficial [`yfinance`](https://github.com/ranaroussi/yfinance) library.
- **Upload my own:** Yahoo Finance *Historical Data* CSVs (monthly works best; daily is collapsed to month-end).
- **Practice data:** simulated in the browser from known alphas and betas, seeded so everyone sees the same numbers.

## Limitations

- **Data delays and gaps.** Yahoo quotes are delayed (typically about 15 minutes), monthly bars settle after month end, and the current partial month is left out. `yfinance` is unofficial and can break or be rate-limited; the one-day cache helps. The first live screen of the day downloads 5 years of prices for up to 500 stocks and can take about a minute.
- **The universe is US large caps.** Screening uses the S&P 500, so "mid & smaller" finds few stocks. Tickers outside the list still work when added as *tickers to consider* or as holdings.
- **Beta is a simplified risk measure.** It captures only market-wide risk. Each stock's own risk shows up in the covariance-based risk charts but is not limited by the optimizer.
- **Regression estimates are noisy.** Five years is only 60 points. Alpha especially is mostly noise and does not usually persist, yet the forecast (alpha + beta × market) takes it at face value, so a stock with a lucky past can get an unrealistic forecast. The forecast table shows R², and the scatter view shows a 95% range for beta. Treat forecasts as a starting point for discussion.
- **The LP maximizes forecast return.** Diversification comes only from the limits (per stock, per sector, minimum holdings), not from minimizing variance.
- **Whole shares.** Expensive shares can make a small budget unable to match the LP weights exactly. ClubFolio never breaks a limit when rounding, explains skipped stocks and uninvested cash, and warns if "at least N holdings" can't survive rounding.
- No taxes, commissions or bid/ask spreads are modeled.

**Not investment advice: educational prototype.**
