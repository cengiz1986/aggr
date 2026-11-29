// CINO: public Gate OHLC fallback. No historical order-flow data is inferred.
import type { Bar } from '@/components/chart/chart.d'
import type { HistoricalResponse } from './historicalService'

const BASE = 'https://cino-aggr-gate-history.cengiz-canbal-gc.workers.dev'
const intervals: { [seconds: number]: string } = {
  60: '1m', 300: '5m', 900: '15m', 1800: '30m', 3600: '1h',
  14400: '4h', 28800: '8h', 86400: '1d'
}
const fallback = new Set<string>()
export const isGateFallback = (market: string) => fallback.has(market)
export const supportsGateTimeframe = (seconds: number) => !!intervals[seconds]

async function getJson(path: string) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12000)
  try {
    const response = await fetch(BASE + path, { signal: controller.signal })
    if (!response.ok) throw new Error('Gate history HTTP ' + response.status)
    return await response.json()
  } finally {
    clearTimeout(timer)
  }
}

export async function extendHistoryMarkets(native: string[]): Promise<string[]> {
  const original = Array.isArray(native) ? native : []
  const catalogs = await Promise.all(['spot', 'futures'].map(type =>
    getJson('/markets?type=' + type).then(json => {
      if (!Array.isArray(json.markets)) throw new Error('Invalid Gate catalog')
      return json.markets.map(item => item.market).filter(m =>
        typeof m === 'string' && /^GATEIO:[A-Z0-9_.-]+_[A-Z0-9]+(?:-SPOT)?$/.test(m))
    }).catch(() => [] as string[])
  ))
  fallback.clear()
  for (const list of catalogs) {
    for (const market of list) if (original.indexOf(market) === -1) fallback.add(market)
  }
  return Array.from(new Set(original.concat(Array.from(fallback))))
}

export function closedRange(from: number, to: number, tf: number, now = Date.now()) {
  const start = Math.ceil(from / 1000 / tf) * tf
  const end = Math.min(Math.ceil(to / 1000) - 1, Math.floor(now / 1000 / tf) * tf - 1)
  if (end <= start) return null
  return { from: Math.max(start, Math.floor(end / tf) * tf - 999 * tf), to: end }
}

export function convertGateCandles(candles: any[], market: string, from: number, to: number, tf: number): Bar[] {
  const pair = market.slice('GATEIO:'.length)
  const result = new Map<number, Bar>()
  for (const c of candles) {
    const time = Number(c.time), open = Number(c.open), high = Number(c.high), low = Number(c.low), close = Number(c.close)
    if (c.closed !== true || ![time, open, high, low, close].every(Number.isFinite) ||
      !Number.isInteger(time) || time % tf !== 0 || time < from || time > to ||
      low <= 0 || high < Math.max(open, close, low) || low > Math.min(open, close)) continue
    // Zero is an internal accumulator identity only; chart.ts suppresses ALL
    // non-price historical plots for these bars, rather than inventing CVD.
    result.set(time, { time, exchange: 'GATEIO', pair, open, high, low, close,
      priceOnly: true, vbuy: 0, vsell: 0, cbuy: 0, csell: 0, lbuy: 0, lsell: 0 })
  }
  return Array.from(result.values()).sort((a,b) => a.time - b.time)
}

export async function fetchGateHistory(from: number, to: number, timeframe: number, markets: string[]): Promise<HistoricalResponse> {
  const range = closedRange(from, to, timeframe)
  if (!range || !supportsGateTimeframe(timeframe)) throw new Error('Gate history: unsupported or empty range')
  const lists = await Promise.all(markets.map(async market => {
    if (!isGateFallback(market)) return [] as Bar[]
    const pair = market.slice('GATEIO:'.length)
    const spot = pair.endsWith('-SPOT')
    const symbol = spot ? pair.slice(0, -5) : pair
    const query = new URLSearchParams({type: spot ? 'spot' : 'futures', symbol, interval: intervals[timeframe], from: String(range.from), to: String(range.to)})
    const data = await getJson('/candles?' + query.toString())
    if (!Array.isArray(data.candles)) throw new Error('Invalid Gate candles')
    return convertGateCandles(data.candles, market, range.from, range.to, timeframe)
  }))
  const data = ([] as Bar[]).concat(...lists).sort((a,b) => a.time - b.time)
  if (!data.length) throw new Error('No more Gate price history')
  const initialPrices: { [market: string]: number } = {}
  for (const bar of data) {
    const market = bar.exchange + ':' + bar.pair
    if (!(market in initialPrices)) initialPrices[market] = bar.close
  }
  return { data, from: data[0].time, to: data[data.length-1].time, initialPrices }
}
