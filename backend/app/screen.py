"""Pick N candidate stocks for a club profile.

1. Filter the S&P 500 list: allowed sectors, values screens (GICS sub-industry
   exclusions, see sectors.py) and the club's avoid list.
2. Download 5 years of monthly history for that pool (one cached batch) and
   estimate each stock's beta vs SPY and trailing dividend yield.
3. Split the slots left after the must-include tickers (tickers to consider and
   tickers the club already owns) evenly across the allowed sectors.
4. Inside each sector, rank by goal (income: dividend payers first; growth:
   stronger 5-year return first; balanced: no tilt), then choose stocks spread
   evenly across the sector's beta range so the optimizer sees a mix of
   defensive and aggressive names.
5. Company size needs market caps; when a size is chosen they are fetched for the
   pool in one parallel, cached batch and applied before slots are split.
"""

from __future__ import annotations

import statistics
from dataclasses import dataclass, field

from .market import MARKET, MIN_MONTHS, MarketData, load_universe, norm_ticker
from .sectors import APP_SECTORS

INCOME_MIN_YIELD = 0.015


@dataclass
class ScreenRequest:
    sectors: list[str] = field(default_factory=lambda: list(APP_SECTORS))
    screens: list[str] = field(default_factory=list)
    avoid: list[str] = field(default_factory=list)
    consider: list[str] = field(default_factory=list)
    owned: list[str] = field(default_factory=list)
    goal: str = "balanced"
    size: str = "any"
    n: int = 20


def size_ok(size: str, cap: float | None) -> bool:
    if size == "any" or cap is None:
        return True
    if size == "mega":
        return cap >= 200e9
    if size == "large":
        return 10e9 <= cap < 200e9
    if size == "mid":
        return cap < 10e9
    return True


def beta_and_growth(md: MarketData, rec: dict, mkt: dict[str, float]) -> tuple[float | None, float | None]:
    r = md.returns_of(rec)
    common = [m for m in r if m in mkt]
    if len(common) < MIN_MONTHS:
        return None, None
    x = [mkt[m] for m in common]
    y = [r[m] for m in common]
    mx, my = statistics.fmean(x), statistics.fmean(y)
    sxx = sum((a - mx) ** 2 for a in x)
    beta = sum((a - mx) * (b - my) for a, b in zip(x, y)) / sxx if sxx else 0.0
    return beta, my * 12


def spread_pick(items: list[dict], k: int) -> list[dict]:
    """Pick k items evenly across a list sorted by beta (low, high and in between)."""
    if k <= 0 or not items:
        return []
    if k >= len(items):
        return list(items)
    s = sorted(items, key=lambda c: c["beta"])
    if k == 1:
        return [s[len(s) // 2]]
    idx = sorted({round(j * (len(s) - 1) / (k - 1)) for j in range(k)})
    # Fill any collisions with the nearest unused items.
    j = 0
    while len(idx) < k:
        if j not in idx:
            idx.append(j)
        j += 1
    return [s[i] for i in sorted(idx)]


def screen(md: MarketData, req: ScreenRequest) -> dict:
    avoid = {norm_ticker(t) for t in req.avoid}
    forced = [t for t in dict.fromkeys(norm_ticker(t) for t in req.consider + req.owned) if t and t not in avoid]
    allowed = [s for s in APP_SECTORS if s in set(req.sectors)]
    screens = set(req.screens)

    pool = [
        r
        for r in load_universe()
        if r["sector"] in allowed
        and r["ticker"] not in avoid
        and r["ticker"] not in forced
        and not (screens & set(r["screens"]))
    ]
    raw = md.raw_history([r["ticker"] for r in pool] + [MARKET])
    mkt = md.returns_of(raw[MARKET])
    if len(mkt) < MIN_MONTHS:
        raise RuntimeError("Could not download market (SPY) history from Yahoo Finance.")

    by_sector: dict[str, list[dict]] = {s: [] for s in allowed}
    for r in pool:
        rec = raw.get(r["ticker"], {})
        beta, growth = beta_and_growth(md, rec, mkt)
        if beta is None:
            continue
        by_sector[r["sector"]].append({**r, "beta": beta, "growth": growth, "divYield": md.trailing_yield(rec)})

    if req.size != "any":
        # One parallel, cached batch of market caps, then filter before splitting slots
        # so sectors with no stocks of that size hand their slots to the others.
        caps = md.market_caps([c["ticker"] for cs in by_sector.values() for c in cs])
        for sec in by_sector:
            by_sector[sec] = [c for c in by_sector[sec] if size_ok(req.size, caps.get(c["ticker"]))]

    slots = max(0, req.n - len(forced))
    live = [s for s in allowed if by_sector[s]]
    quota = {s: 0 for s in live}
    # Round-robin, larger sectors first, so slots spread across sectors.
    order = sorted(live, key=lambda s: -len(by_sector[s]))
    i = 0
    while slots > 0 and any(quota[s] < len(by_sector[s]) for s in order):
        s = order[i % len(order)]
        if quota[s] < len(by_sector[s]):
            quota[s] += 1
            slots -= 1
        i += 1

    picks: list[dict] = []
    notes: list[str] = []
    for s in order:
        cands = by_sector[s]
        if req.goal == "income":
            payers = [c for c in cands if c["divYield"] >= INCOME_MIN_YIELD]
            cands = payers if len(payers) >= quota[s] else sorted(cands, key=lambda c: -c["divYield"])
            if len(payers) < quota[s]:
                notes.append(f"Few dividend payers in {s}; included the highest yielders available.")
        elif req.goal == "growth":
            keep = max(quota[s], int(len(cands) * 0.6 + 0.5))
            cands = sorted(cands, key=lambda c: -(c["growth"] or 0))[:keep]

        chosen = spread_pick(cands, quota[s])
        for c in chosen:
            c["reason"] = f"{s}, beta ≈ {c['beta']:.2f}" + (f", yield {c['divYield'] * 100:.1f}%" if c["divYield"] > 0 else "")
        picks += chosen

    if len(picks) < max(0, req.n - len(forced)):
        msg = f"Only {len(picks)} stocks in the S&P 500 match your filters"
        msg += " and company size." if req.size != "any" else "."
        if req.size == "mid":
            msg += " The universe is large US companies, so few are under $10B."
        notes.append(msg)

    uni = {r["ticker"]: r for r in load_universe()}
    outside = [t for t in forced if t not in uni]
    extra = md.quotes(outside)["quotes"] if outside else {}
    must = []
    for t in forced:
        q = extra.get(t, {})
        u = uni.get(t) or {
            "ticker": t,
            "name": q.get("name") or t,
            "sector": q.get("sector"),
            "subIndustry": q.get("subIndustry"),
            "screens": [],
        }
        why = "you own it" if t in {norm_ticker(x) for x in req.owned} else "on your consider list"
        must.append({**u, "reason": f"Included because {why}", "forced": True})

    cands = must + [
        {k: c[k] for k in ("ticker", "name", "sector", "gicsSector", "subIndustry", "screens", "reason")} | {"betaEstimate": round(c["beta"], 3)}
        for c in picks
    ]
    excluded = len(load_universe()) - len(pool) - len([t for t in forced if t in uni])
    return {"candidates": cands, "poolSize": len(pool), "excludedCount": excluded, "notes": notes}
