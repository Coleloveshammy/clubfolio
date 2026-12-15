import datetime as dt

from app.cache import DiskCache
from app.market import MarketData, load_universe
from app.sectors import APP_SECTORS, GICS_TO_APP
from app.screen import spread_pick


def test_universe_maps_every_gics_sector(client):
    r = client.get("/api/universe").json()
    assert r["count"] == len(load_universe()) > 490
    assert r["sectors"] == APP_SECTORS and len(APP_SECTORS) == 10
    assert {s["sector"] for s in r["stocks"]} == set(APP_SECTORS)
    assert set(GICS_TO_APP.values()) == set(APP_SECTORS)
    mo = next(s for s in r["stocks"] if s["ticker"] == "MO")
    assert mo["screens"] == ["tobacco"]
    brk = [s for s in r["stocks"] if s["ticker"].startswith("BRK")]
    assert brk and brk[0]["ticker"] == "BRK-B"  # Yahoo-style class share ticker


def test_history_aligned_monthly_returns_and_drops(client, fake_yf):
    r = client.get("/api/history", params={"tickers": "AAPL,KO,BADX,SHRT,brk.b"}).json()
    months = r["months"]
    # 62 monthly bars incl. the partial current month -> 61 full bars -> 60 returns
    assert len(months) == 60
    assert months == sorted(months)
    assert months[-1] < dt.date.today().strftime("%Y-%m")  # partial month dropped
    assert r["market"]["ticker"] == "SPY" and len(r["market"]["returns"]) == 60
    assert set(r["series"]) == {"AAPL", "KO", "BRK-B"}
    assert all(len(v) == 60 for v in r["series"].values())
    dropped = {d["ticker"]: d["reason"] for d in r["dropped"]}
    assert "BADX" in dropped and "No price history" in dropped["BADX"]
    assert "SHRT" in dropped and "Only" in dropped["SHRT"]
    # returns come from adjusted closes
    df = fake_yf.frame_for("AAPL")
    adj = df["Adj Close"].iloc[:-1]
    assert abs(r["series"]["AAPL"][-1] - (adj.iloc[-1] / adj.iloc[-2] - 1)) < 1e-12
    assert r["lastClose"]["AAPL"] == df["Close"].iloc[-2]


def test_history_is_cached_for_a_day(client, fake_yf):
    client.get("/api/history", params={"tickers": "AAPL,KO"})
    n = len(fake_yf.download_calls)
    client.get("/api/history", params={"tickers": "KO,AAPL"})
    assert len(fake_yf.download_calls) == n  # all from cache
    client.get("/api/history", params={"tickers": "AAPL,MSFT"})
    assert fake_yf.download_calls[-1] == ["MSFT"]  # only the new ticker is fetched


def test_cache_expires(tmp_path):
    now = [1000.0]
    c = DiskCache(tmp_path, ttl=86400, clock=lambda: now[0])
    c.set("x", "k", {"a": 1})
    assert c.get("x", "k") == {"a": 1}
    now[0] += 86401
    assert c.get("x", "k") is None


def test_history_validates_input(client):
    assert client.get("/api/history", params={"tickers": " , "}).status_code == 400


def test_quote(client):
    r = client.get("/api/quote", params={"tickers": "KO,AAPL,BADX,ZZZZ"}).json()
    q = r["quotes"]
    assert set(q) == {"KO", "AAPL", "ZZZZ"}
    assert q["KO"]["name"] == "Coca-Cola Company" or "Coca" in q["KO"]["name"]
    assert q["KO"]["sector"] == "Consumer Staples"
    assert 0.03 < q["KO"]["divYield"] < 0.05  # four ~1% dividends in the last year
    assert q["AAPL"]["divYield"] == 0
    assert q["AAPL"]["marketCap"] == 3.5e12
    assert q["ZZZZ"]["name"] == "ZZZZ Corp" and q["ZZZZ"]["sector"] == "Technology"  # not in S&P list
    assert [d["ticker"] for d in r["dropped"]] == ["BADX"]


def test_riskfree(client, fake_yf):
    r = client.get("/api/riskfree").json()
    assert abs(r["rf"] - 0.0429) < 1e-12
    calls = len(fake_yf.ticker_calls)
    client.get("/api/riskfree")
    assert len(fake_yf.ticker_calls) == calls


def test_screen_filters_and_forced(client):
    body = {
        "sectors": [s for s in APP_SECTORS if s != "Real Estate"],
        "screens": ["tobacco", "fossil", "gambling"],
        "avoid": ["NVDA", "KO"],
        "consider": ["SHOP", "KO"],
        "owned": ["AAPL"],
        "goal": "balanced",
        "n": 20,
    }
    r = client.post("/api/screen", json=body).json()
    c = r["candidates"]
    tickers = [x["ticker"] for x in c]
    assert len(c) == 20 and len(set(tickers)) == 20
    assert tickers[:2] == ["SHOP", "AAPL"]  # must-includes first
    assert c[0]["sector"] == "Technology"  # not in the S&P list: sector comes from the Yahoo profile
    assert "KO" not in tickers and "NVDA" not in tickers  # avoid wins over consider
    uni = {s["ticker"]: s for s in load_universe()}
    for t in tickers[2:]:
        u = uni[t]
        assert u["sector"] != "Real Estate"
        assert not set(u["screens"]) & {"tobacco", "fossil", "gambling"}
    # Spread across sectors: the fossil screen empties Energy, so 18 free slots
    # go round-robin over the 8 remaining sectors -> 2 or 3 each.
    from collections import Counter

    counts = Counter(x["sector"] for x in c[2:])
    assert "Energy" not in counts and len(counts) == 8
    assert set(counts.values()) == {2, 3}


def test_screen_income_prefers_dividend_payers(client):
    r = client.post("/api/screen", json={"goal": "income", "sectors": ["Consumer Staples", "Utilities"], "n": 4}).json()
    picks = [x["ticker"] for x in r["candidates"]]
    from tests.conftest import DIVIDEND_PAYERS

    assert set(picks) <= DIVIDEND_PAYERS


def test_screen_size_filter(client):
    r = client.post("/api/screen", json={"size": "mega", "sectors": ["Technology"], "n": 3}).json()
    # Only AAPL is a mega cap in the fake data; the rest are $50B.
    assert [x["ticker"] for x in r["candidates"]] == ["AAPL"]
    assert any("Only 1 stocks" in n and "company size" in n for n in r["notes"])


def test_spread_pick_mixes_betas():
    items = [{"ticker": str(i), "beta": b} for i, b in enumerate([0.2, 0.5, 0.8, 1.1, 1.4, 1.7, 2.0])]
    got = [x["beta"] for x in spread_pick(items, 3)]
    assert got == [0.2, 1.1, 2.0]
    assert len(spread_pick(items, 7)) == 7
