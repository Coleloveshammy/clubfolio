"""Market data service: universe, cached history/quotes, return alignment."""

from __future__ import annotations

import csv
import datetime as dt
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path

from . import yahoo
from .cache import DiskCache
from .sectors import GICS_TO_APP, YAHOO_TO_APP, screens_for

MARKET = "SPY"
MIN_MONTHS = 24
UNIVERSE_CSV = Path(__file__).resolve().parent.parent / "data" / "sp500.csv"


@lru_cache(maxsize=1)
def load_universe() -> tuple[dict, ...]:
    rows = []
    with UNIVERSE_CSV.open(newline="") as f:
        for r in csv.DictReader(f):
            gics = r["GICS Sector"].strip()
            sub = r["GICS Sub-Industry"].strip()
            rows.append(
                {
                    # Yahoo writes class shares with a dash (BRK-B); the CSV uses a dot.
                    "ticker": r["Symbol"].strip().replace(".", "-"),
                    "name": r["Security"].strip(),
                    "gicsSector": gics,
                    "sector": GICS_TO_APP.get(gics, "Industrials & Materials"),
                    "subIndustry": sub,
                    "screens": screens_for(sub),
                }
            )
    return tuple(rows)


def universe_map() -> dict[str, dict]:
    return {r["ticker"]: r for r in load_universe()}


def norm_ticker(t: str) -> str:
    return t.strip().upper().replace(".", "-")


class MarketData:
    def __init__(self, cache: DiskCache, today: dt.date | None = None):
        self.cache = cache
        self._today = today

    @property
    def today(self) -> dt.date:
        return self._today or dt.date.today()

    # ---------- history ----------
    def raw_history(self, tickers: list[str]) -> dict[str, dict]:
        """Monthly bars per ticker, from cache where possible, else one batch download."""
        out, missing = {}, []
        for t in tickers:
            hit = self.cache.get("history", t)
            if hit is not None:
                out[t] = hit
            else:
                missing.append(t)
        if missing:
            fresh = yahoo.download_monthly(missing, today=self.today)
            for t in missing:
                rec = fresh.get(t) or {"months": [], "adj": [], "close": [], "div": []}
                # Cache empty results too, so a bad ticker isn't retried all day.
                self.cache.set("history", t, rec)
                out[t] = rec
        return out

    @staticmethod
    def returns_of(rec: dict) -> dict[str, float]:
        months, adj = rec.get("months", []), rec.get("adj", [])
        out = {}
        for i in range(1, len(months)):
            if adj[i - 1] and adj[i]:
                out[months[i]] = adj[i] / adj[i - 1] - 1.0
        return out

    @staticmethod
    def trailing_yield(rec: dict) -> float:
        if not rec.get("months"):
            return 0.0
        last = rec["close"][-1]
        divs = sum(rec["div"][-12:])
        return divs / last if last else 0.0

    def history(self, tickers: list[str]) -> dict:
        """Monthly returns for each ticker and SPY, aligned on SPY's months."""
        tickers = list(dict.fromkeys(norm_ticker(t) for t in tickers if t.strip()))
        raw = self.raw_history(tickers + [MARKET])
        mkt = self.returns_of(raw[MARKET])
        if len(mkt) < MIN_MONTHS:
            raise RuntimeError("Could not download market (SPY) history from Yahoo Finance.")
        months = sorted(mkt)
        series, last_close, dropped = {}, {}, []
        for t in tickers:
            if t == MARKET:
                continue
            r = self.returns_of(raw.get(t, {}))
            aligned = [r.get(m) for m in months]
            n = sum(v is not None for v in aligned)
            if not raw.get(t, {}).get("months"):
                dropped.append({"ticker": t, "reason": "No price history from Yahoo Finance (check the ticker)."})
            elif n < MIN_MONTHS:
                dropped.append({"ticker": t, "reason": f"Only {n} months of history; need at least {MIN_MONTHS}."})
            else:
                series[t] = aligned
                last_close[t] = raw[t]["close"][-1]
        return {
            "months": months,
            "market": {"ticker": MARKET, "returns": [mkt[m] for m in months]},
            "series": series,
            "lastClose": last_close,
            "dropped": dropped,
            "asOf": self.today.isoformat(),
        }

    # ---------- quotes ----------
    def quotes(self, tickers: list[str]) -> dict:
        tickers = list(dict.fromkeys(norm_ticker(t) for t in tickers if t.strip()))
        uni = universe_map()
        result, dropped, todo = {}, [], []
        for t in tickers:
            hit = self.cache.get("quote", t)
            if hit is not None:
                result[t] = hit
            else:
                todo.append(t)
        if todo:
            with ThreadPoolExecutor(max_workers=8) as ex:
                fetched = list(ex.map(lambda t: (t, yahoo.get_quote(t, need_profile=t not in uni)), todo))
            for t, q in fetched:
                if q is None:
                    self.cache.set("quote", t, {"missing": True})
                    result[t] = {"missing": True}
                    continue
                u = uni.get(t)
                q = dict(q)
                q["ticker"] = t
                if u:
                    q.update(name=u["name"], sector=u["sector"], subIndustry=u["subIndustry"], screens=u["screens"])
                else:
                    q["name"] = q.get("name") or t
                    q["sector"] = YAHOO_TO_APP.get(q.get("yahooSector") or "", None)
                    q["subIndustry"] = q.get("industry")
                    q["screens"] = []
                self.cache.set("quote", t, q)
                result[t] = q
        out = {}
        for t in tickers:
            q = result.get(t)
            if not q or q.get("missing"):
                dropped.append({"ticker": t, "reason": "No quote from Yahoo Finance."})
            else:
                out[t] = q
        return {"quotes": out, "dropped": dropped, "asOf": self.today.isoformat()}

    def market_caps(self, tickers: list[str]) -> dict[str, float | None]:
        """Market caps for the size filter: cached, fetched 16 at a time."""
        out, todo = {}, []
        for t in tickers:
            q = self.cache.get("quote", t)
            if q is not None and not q.get("missing"):
                out[t] = q.get("marketCap")
                continue
            hit = self.cache.get("cap", t)
            if hit is not None:
                out[t] = hit.get("cap")
            else:
                todo.append(t)
        if todo:
            with ThreadPoolExecutor(max_workers=16) as ex:
                for t, cap in zip(todo, ex.map(yahoo.get_market_cap, todo)):
                    self.cache.set("cap", t, {"cap": cap})
                    out[t] = cap
        return out

    # ---------- risk-free ----------
    def riskfree(self) -> dict:
        hit = self.cache.get("riskfree", "IRX")
        if hit is not None:
            return hit
        rf = yahoo.get_riskfree()
        if rf is None:
            return {"rf": None, "source": "unavailable", "asOf": self.today.isoformat()}
        val = {"rf": rf, "source": "^IRX (13-week T-bill)", "asOf": self.today.isoformat()}
        self.cache.set("riskfree", "IRX", val)
        return val
