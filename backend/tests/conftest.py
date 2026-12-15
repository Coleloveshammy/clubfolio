"""Fixtures: a fake `yfinance` module so tests never touch the network."""

from __future__ import annotations

import datetime as dt
import hashlib

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app import main, yahoo
from app.cache import DiskCache

DIVIDEND_PAYERS = {"KO", "PEP", "JNJ", "XOM", "MO", "PM", "DUK", "SO", "VZ", "T", "O", "PG"}
SHORT_HISTORY = {"SHRT"}  # only 12 months of data
MISSING = {"BADX"}  # Yahoo returns all-NaN columns


def _seed(t: str) -> int:
    return int(hashlib.md5(t.encode()).hexdigest()[:8], 16)


def month_starts(today: dt.date, n: int = 62) -> pd.DatetimeIndex:
    end = pd.Timestamp(today.year, today.month, 1)
    return pd.date_range(end=end, periods=n, freq="MS")  # includes the current (partial) month


class FakeYF:
    def __init__(self):
        self.download_calls: list[list[str]] = []
        self.ticker_calls: list[str] = []
        today = dt.date.today()
        self.idx = month_starts(today)
        rng = np.random.default_rng(1)
        self.market = 0.008 + 0.045 * rng.standard_normal(len(self.idx))

    def beta_of(self, t: str) -> float:
        return 1.0 if t == "SPY" else 0.3 + (_seed(t) % 150) / 100  # 0.30 .. 1.79

    def frame_for(self, t: str) -> pd.DataFrame:
        rng = np.random.default_rng(_seed(t))
        b = self.beta_of(t)
        rets = self.market * b + (0 if t == "SPY" else 0.03 * rng.standard_normal(len(self.idx)))
        price = 50 * np.cumprod(1 + rets)
        div = np.zeros(len(self.idx))
        if t in DIVIDEND_PAYERS:
            div[2::3] = price[2::3] * 0.01  # ~4% a year
        df = pd.DataFrame(
            {"Open": price, "High": price, "Low": price, "Close": price, "Adj Close": price * 0.98, "Volume": 1e6, "Dividends": div, "Stock Splits": 0.0},
            index=self.idx,
        )
        if t in SHORT_HISTORY:
            df.iloc[:-12] = np.nan
        if t in MISSING:
            df[:] = np.nan
        return df

    def download(self, tickers, **kwargs):
        tickers = [tickers] if isinstance(tickers, str) else list(tickers)
        self.download_calls.append(tickers)
        frames = {t: self.frame_for(t) for t in tickers}
        return pd.concat(frames, axis=1)  # MultiIndex (ticker, field), like group_by="ticker"

    def Ticker(self, t):
        self.ticker_calls.append(t)
        return FakeTicker(self, t)


class FakeTicker:
    def __init__(self, yf, t):
        self.yf, self.t = yf, t
        df = yf.frame_for(t)
        self.price = float(df["Close"].dropna().iloc[-1]) if df["Close"].notna().any() else float("nan")

    @property
    def fast_info(self):
        if self.t in MISSING:
            return {"lastPrice": None, "marketCap": None}
        cap = {"AAPL": 3.5e12, "KO": 260e9, "SMLL": 4e9}.get(self.t, 50e9)
        return {"lastPrice": self.price, "marketCap": cap}

    @property
    def dividends(self):
        if self.t not in DIVIDEND_PAYERS:
            return pd.Series(dtype=float)
        today = pd.Timestamp(dt.date.today())
        dates = [today - pd.Timedelta(days=d) for d in (30, 120, 210, 300, 400)]
        return pd.Series([self.price * 0.01] * 5, index=pd.DatetimeIndex(dates).tz_localize("America/New_York"))

    @property
    def info(self):
        return {"shortName": f"{self.t} Corp", "sector": "Technology", "industry": "Software"}

    def history(self, period="10d"):
        if self.t == "^IRX":
            return pd.DataFrame({"Close": [4.31, 4.29, float("nan")]})
        return pd.DataFrame({"Close": [self.price]})


@pytest.fixture
def fake_yf(monkeypatch):
    fake = FakeYF()
    monkeypatch.setattr(yahoo, "yf", fake)
    return fake


@pytest.fixture
def cache(tmp_path):
    return DiskCache(tmp_path / "cache")


@pytest.fixture
def client(fake_yf, cache):
    main.set_cache(cache)
    return TestClient(main.app)
