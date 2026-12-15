"""Sector mapping and values screens.

The app uses 10 sectors. GICS has 11: Materials is folded into Industrials
("Industrials & Materials") because student clubs rarely hold enough of either
to need separate caps.

Values screens are exclusion lists of GICS sub-industries. They are deliberately
simple and transparent so a club can see (and argue about) exactly what each
screen removes:

* tobacco   - Tobacco.
* weapons   - Aerospace & Defense. This also removes commercial aerospace
              (e.g. aircraft makers), since GICS does not separate the two.
* fossil    - Oil & gas producers, refiners, pipelines, equipment & services,
              and coal. Utilities that burn gas are NOT removed.
* gambling  - Casinos & Gaming.
* alcohol   - Brewers and Distillers & Vintners.
"""

APP_SECTORS = [
    "Technology",
    "Communication",
    "Health Care",
    "Financials",
    "Consumer Discretionary",
    "Consumer Staples",
    "Industrials & Materials",
    "Energy",
    "Utilities",
    "Real Estate",
]

GICS_TO_APP = {
    "Information Technology": "Technology",
    "Communication Services": "Communication",
    "Health Care": "Health Care",
    "Financials": "Financials",
    "Consumer Discretionary": "Consumer Discretionary",
    "Consumer Staples": "Consumer Staples",
    "Industrials": "Industrials & Materials",
    "Materials": "Industrials & Materials",
    "Energy": "Energy",
    "Utilities": "Utilities",
    "Real Estate": "Real Estate",
}

# Yahoo's own sector names, used for tickers outside the S&P 500 list.
YAHOO_TO_APP = {
    "Technology": "Technology",
    "Communication Services": "Communication",
    "Healthcare": "Health Care",
    "Financial Services": "Financials",
    "Consumer Cyclical": "Consumer Discretionary",
    "Consumer Defensive": "Consumer Staples",
    "Industrials": "Industrials & Materials",
    "Basic Materials": "Industrials & Materials",
    "Energy": "Energy",
    "Utilities": "Utilities",
    "Real Estate": "Real Estate",
}

VALUE_SCREENS = {
    "tobacco": {"Tobacco"},
    "weapons": {"Aerospace & Defense"},
    "fossil": {
        "Integrated Oil & Gas",
        "Oil & Gas Exploration & Production",
        "Oil & Gas Refining & Marketing",
        "Oil & Gas Storage & Transportation",
        "Oil & Gas Equipment & Services",
        "Oil & Gas Drilling",
        "Coal & Consumable Fuels",
    },
    "gambling": {"Casinos & Gaming"},
    "alcohol": {"Brewers", "Distillers & Vintners"},
}


def screens_for(sub_industry: str) -> list[str]:
    """Which values screens a GICS sub-industry fails."""
    return [k for k, subs in VALUE_SCREENS.items() if sub_industry in subs]
