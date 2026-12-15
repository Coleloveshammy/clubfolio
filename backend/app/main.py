"""ClubFolio API: market data for the portfolio builder.

Run:  uvicorn app.main:app --reload --port 8000   (from the backend/ folder)
"""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .cache import DiskCache, default_cache
from .market import MarketData, load_universe
from .screen import ScreenRequest, screen
from .sectors import APP_SECTORS, VALUE_SCREENS

MAX_TICKERS = 120

app = FastAPI(title="ClubFolio API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

_cache: DiskCache | None = None


def market() -> MarketData:
    global _cache
    if _cache is None:
        _cache = default_cache()
    return MarketData(_cache)


def set_cache(cache: DiskCache) -> None:
    """Used by tests to point the API at a temporary cache."""
    global _cache
    _cache = cache


def parse_tickers(tickers: str) -> list[str]:
    out = [t.strip() for t in tickers.replace(" ", ",").split(",") if t.strip()]
    if not out:
        raise HTTPException(400, "Give at least one ticker, e.g. ?tickers=AAPL,MSFT")
    if len(out) > MAX_TICKERS:
        raise HTTPException(400, f"At most {MAX_TICKERS} tickers per request.")
    return out


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/universe")
def universe():
    rows = load_universe()
    return {
        "source": "S&P 500 constituents (backend/data/sp500.csv)",
        "sectors": APP_SECTORS,
        "screens": {k: sorted(v) for k, v in VALUE_SCREENS.items()},
        "count": len(rows),
        "stocks": list(rows),
    }


class ScreenBody(BaseModel):
    sectors: list[str] = Field(default_factory=lambda: list(APP_SECTORS))
    screens: list[str] = Field(default_factory=list)
    avoid: list[str] = Field(default_factory=list)
    consider: list[str] = Field(default_factory=list)
    owned: list[str] = Field(default_factory=list)
    goal: str = "balanced"
    size: str = "any"
    n: int = Field(20, ge=3, le=60)


@app.post("/api/screen")
def screen_endpoint(body: ScreenBody):
    try:
        return screen(market(), ScreenRequest(**body.model_dump()))
    except RuntimeError as e:
        raise HTTPException(502, str(e)) from e


@app.get("/api/history")
def history(tickers: str = Query(..., description="Comma-separated tickers")):
    try:
        return market().history(parse_tickers(tickers))
    except RuntimeError as e:
        raise HTTPException(502, str(e)) from e


@app.get("/api/quote")
def quote(tickers: str = Query(..., description="Comma-separated tickers")):
    return market().quotes(parse_tickers(tickers))


@app.get("/api/riskfree")
def riskfree():
    return market().riskfree()


# In production, serve the built frontend from the same origin.
_dist = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"
if _dist.is_dir():
    app.mount("/", StaticFiles(directory=_dist, html=True), name="frontend")
