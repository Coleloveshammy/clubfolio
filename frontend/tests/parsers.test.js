import { describe, it, expect } from 'vitest';
import { parseHoldings, parseYahooCSV, parseCSV, parseNumber, parseTickers } from '../src/engine/parsers.js';

describe('CSV basics', () => {
  it('handles quotes, commas in fields and CRLF', () => {
    expect(parseCSV('a,"b, c","d ""q"""\r\n1,2,3\r\n')).toEqual([['a', 'b, c', 'd "q"'], ['1', '2', '3']]);
  });
  it('parses money-style numbers', () => {
    expect(parseNumber('$1,234.50')).toBe(1234.5);
    expect(parseNumber('(12.00)')).toBe(-12);
    expect(parseNumber('+3.1%')).toBe(3.1);
    expect(parseNumber('--')).toBeNaN();
  });
  it('parses ticker lists', () => {
    expect(parseTickers('aapl, msft  brk.b;aapl')).toEqual(['AAPL', 'MSFT', 'BRK.B']);
  });
});

describe('holdings parser', () => {
  it('reads pasted lines with and without cost', () => {
    const r = parseHoldings('AAPL 10 150.25\nmsft,5,300\nKO\t20\n\nnonsense line here');
    expect(r.holdings).toEqual([
      { ticker: 'AAPL', shares: 10, cost: 150.25 },
      { ticker: 'MSFT', shares: 5, cost: 300 },
      { ticker: 'KO', shares: 20, cost: null },
    ]);
    expect(r.warnings.length).toBe(1);
  });

  it('reads a broker CSV with Symbol and Quantity columns', () => {
    const csv = 'Symbol,Quantity,Price\nAAPL,10,190\nJNJ,4,150\n';
    expect(parseHoldings(csv).holdings).toEqual([
      { ticker: 'AAPL', shares: 10, cost: null },
      { ticker: 'JNJ', shares: 4, cost: null },
    ]);
  });

  it('reads a Fidelity-style positions export', () => {
    const csv = [
      'Account Number,Account Name,Symbol,Description,Quantity,Last Price,Last Price Change,Current Value,Today\'s Gain/Loss Dollar,Today\'s Gain/Loss Percent,Total Gain/Loss Dollar,Total Gain/Loss Percent,Percent Of Account,Cost Basis Total,Average Cost Basis,Type',
      'Z12345678,Investment Club,SPAXX**,HELD IN MONEY MARKET,,,,"$1,250.55",,,,,4.10%,,,Cash,',
      'Z12345678,Investment Club,AAPL,APPLE INC,25,$195.10,+$1.20,"$4,877.50",+$30.00,+0.62%,"+$1,127.50",+30.07%,16.0%,"$3,750.00",$150.00,Cash,',
      'Z12345678,Investment Club,MSFT,MICROSOFT CORP,10,$410.00,-$2.00,"$4,100.00",-$20.00,-0.49%,+$600.00,+17.1%,13.4%,"$3,500.00",$350.00,Cash,',
      'Z87654321,Second Account,AAPL,APPLE INC,5,$195.10,+$1.20,$975.50,+$6.00,+0.62%,+$75.50,+8.4%,3.2%,$900.00,$180.00,Cash,',
      'Z12345678,Investment Club,Pending Activity,,,,,-$100.00,,,,,,,,,',
      '',
      '"The data and information in this spreadsheet is provided to you solely for your use and is not for distribution."',
      '"Date downloaded 12/15/2026 4:02 PM ET"',
    ].join('\n');
    const r = parseHoldings(csv);
    expect(r.cash).toBeCloseTo(1250.55, 6);
    expect(r.holdings).toHaveLength(2);
    const aapl = r.holdings.find((h) => h.ticker === 'AAPL');
    expect(aapl.shares).toBe(30);
    expect(aapl.cost).toBeCloseTo((25 * 150 + 5 * 180) / 30, 8); // merged across accounts
    expect(r.holdings.find((h) => h.ticker === 'MSFT')).toEqual({ ticker: 'MSFT', shares: 10, cost: 350 });
  });

  it('uses total cost basis when there is no per-share column, and skips preambles', () => {
    const csv = '"Positions for account Club ...1234 as of 12/15/2026"\n\nSymbol,Description,Qty (Quantity),Price,Cost Basis\nVZ,VERIZON,"1,000",$40.00,"$38,000.00"\nCash & Cash Investments,--,--,--,--\n';
    const r = parseHoldings(csv);
    expect(r.holdings).toEqual([{ ticker: 'VZ', shares: 1000, cost: 38 }]);
  });
});

describe('Yahoo CSV parser', () => {
  it('reads monthly history and prefers Adj Close', () => {
    const csv = 'Date,Open,High,Low,Close,Adj Close,Volume\n2024-01-01,10,11,9,10,9.5,100\n2024-02-01,10,11,9,11,10.45,100\n2024-03-01,null,null,null,null,null,null\n2024-04-01,11,12,10,12,11.4,100\n';
    const r = parseYahooCSV(csv);
    expect(r.points).toEqual([
      { month: '2024-01', close: 9.5 },
      { month: '2024-02', close: 10.45 },
      { month: '2024-04', close: 11.4 },
    ]);
    expect(r.lastClose).toBe(11.4);
  });

  it('collapses daily data to the last close of each month (any row order)', () => {
    const csv = 'Date,Open,High,Low,Close,Adj Close,Volume\n2024-02-29,1,1,1,1,21,1\n2024-01-02,1,1,1,1,10,1\n2024-01-31,1,1,1,1,12,1\n2024-02-01,1,1,1,1,13,1\n2024-03-28,1,1,1,1,30,1\n';
    const r = parseYahooCSV(csv);
    expect(r.points.map((p) => p.close)).toEqual([12, 21, 30]);
  });

  it('rejects files without the expected columns', () => {
    expect(() => parseYahooCSV('foo,bar\n1,2\n')).toThrow(/Date/);
  });
});
