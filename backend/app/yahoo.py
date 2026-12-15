"""Thin layer over yfinance. Everything that touches Yahoo lives here so the
rest of the backend (and the tests, which replace `yf` with a fake) deal only
in plain Python data.

Yahoo data is unofficial and delayed (quotes typically ~15 minutes, monthly
bars settle after month end). See README for limitations.
"""

from __future__ import annotations

import datetime as dt
import math
from typing import Any

import pandas as pd
import yfinance as yf

BATCH = 100  # tickers per yf.download call


def _clean(v: Any) -> float | None:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def _frame_for(data: pd.DataFrame, ticker: str, n_tickers: int) -> pd.DataFrame | None:
    """Pull one ticker's columns out of whatever shape yf.download returned."""
    if data is None or data.empty:
        return None
    cols = data.columns
    if isinstance(cols, pd.MultiIndex):
        for level in range(cols.nlevels):
            if ticker in cols.get_level_values(level):
                try:
                    return data.xs(ticker, axis=1, level=level)
                except KeyError:
                    return None
        return None
    # Flat columns: only possible when a single ticker was requested.
    return data if n_tickers == 1 else None


def download_monthly(tickers: list[str], years: int = 5, today: dt.date | None = None) -> dict[str, dict]:
    """Monthly bars for each ticker.

    Returns {ticker: {"months": [...YYYY-MM], "adj": [...], "close": [...], "div": [...]}}
    with an empty "months" list when Yahoo returned nothing usable.
    The current (incomplete) month is dropped so every return is a full month.
    """
    today = today or dt.date.today()
    start = dt.date(today.year - years, today.month, 1) - dt.timedelta(days=31)
    this_month = today.strftime("%Y-%m")
    out: dict[str, dict] = {}
    for i in range(0, len(tickers), BATCH):
        chunk = tickers[i : i + BATCH]
        try:
            data = yf.download(
                chunk,
                start=start.isoformat(),
                interval="1mo",
                auto_adjust=False,
                actions=True,
                group_by="ticker",
                progress=False,
                threads=True,
            )
        except Exception:  # network trouble: report every ticker as missing
            data = None
        for t in chunk:
            df = _frame_for(data, t, len(chunk)) if data is not None else None
            rec = {"months": [], "adj": [], "close": [], "div": []}
            if df is not None and not df.empty:
                adj_col = "Adj Close" if "Adj Close" in df.columns else "Close"
                by_month: dict[str, dict] = {}
                for ts, row in df.iterrows():
                    month = pd.Timestamp(ts).strftime("%Y-%m")
                    if month >= this_month:
                        continue
                    slot = by_month.setdefault(month, {"adj": None, "close": None, "div": 0.0})
                    adj = _clean(row.get(adj_col))
                    close = _clean(row.get("Close"))
                    if adj is not None and adj > 0:
                        slot["adj"] = adj
                    if close is not None and close > 0:
                        slot["close"] = close
                    d = _clean(row.get("Dividends")) if "Dividends" in df.columns else None
                    if d:
                        slot["div"] += d
                for month in sorted(by_month):
                    s = by_month[month]
                    if s["adj"] is None:
                        continue
                    rec["months"].append(month)
                    rec["adj"].append(s["adj"])
                    rec["close"].append(s["close"] if s["close"] is not None else s["adj"])
                    rec["div"].append(s["div"])
            out[t] = rec
    return out


def get_quote(ticker: str, need_profile: bool = False) -> dict | None:
    """Latest price, market cap, trailing-12-month dividend yield (and name/sector if asked)."""
    try:
        tk = yf.Ticker(ticker)
        fi = tk.fast_info
        price = _clean(_get(fi, "lastPrice", "last_price"))
        cap = _clean(_get(fi, "marketCap", "market_cap"))
        if not price or price <= 0:
            return None
        divs = tk.dividends
        dy = 0.0
        if divs is not None and len(divs):
            idx = pd.to_datetime(divs.index)
            if getattr(idx, "tz", None) is not None:
                idx = idx.tz_localize(None)
            cutoff = pd.Timestamp(dt.date.today() - dt.timedelta(days=365))
            dy = float(divs[idx >= cutoff].sum()) / price
        q = {"price": price, "marketCap": cap, "divYield": dy}
        if need_profile:
            info = tk.info or {}
            q["name"] = info.get("shortName") or info.get("longName")
            q["yahooSector"] = info.get("sector")
            q["industry"] = info.get("industry")
        return q
    except Exception:
        return None


def _get(obj: Any, *names: str) -> Any:
    for n in names:
        try:
            return obj[n]
        except (KeyError, TypeError, IndexError):
            pass
        v = getattr(obj, n, None)
        if v is not None:
            return v
    return None


def get_market_cap(ticker: str) -> float | None:
    """Market cap only (one light request), used by the company-size filter."""
    try:
        return _clean(_get(yf.Ticker(ticker).fast_info, "marketCap", "market_cap"))
    except Exception:
        return None


def get_riskfree() -> float | None:
    """13-week T-bill yield (^IRX is quoted in percent, e.g. 4.2 means 4.2%)."""
    try:
        hist = yf.Ticker("^IRX").history(period="10d")
        closes = hist["Close"].dropna()
        if closes.empty:
            return None
        return float(closes.iloc[-1]) / 100.0
    except Exception:
        return None
