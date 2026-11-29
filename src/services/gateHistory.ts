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

type GateKind = 'spot' | 'futures' | 'btc'
const kinds: GateKind[] = ['spot', 'futures', 'btc']
const rawPaths = { spot: '/spot/currency_pairs', futures: '/futures/usdt/contracts', btc: '/futures/btc/contracts' }
const cache: { [kind: string]: { at: number; rows: any[] } } = {}
const inflight: { [kind: string]: Promise<any[]> } = {}
const attempted: { [kind: string]: number } = {}
const TTL = 5 * 60 * 1000
const STALE = 24 * 60 * 60 * 1000
const cacheKey = (kind: GateKind) => 'CINO_GATE_RAW_V1_' + kind

export function validateGateRows(rows: any, kind: GateKind): any[] {
  if (!Array.isArray(rows)) throw new Error('Invalid Gate catalog')
  const valid = rows.filter(x => x && (kind === 'spot'
    ? typeof x.id === 'string' && x.trade_status === 'tradable'
    : typeof x.name === 'string' && x.in_delisting !== true &&
      Number.isFinite(Number(x.quanto_multiplier)) && Number(x.quanto_multiplier) > 0 &&
      (kind === 'futures' ? /_USDT$/.test(x.name) : /_BTC$/.test(x.name))))
  // A tiny/empty response must not replace a real Spot or USDT-M catalog.
  if (valid.length < (kind === 'btc' ? 1 : 50)) throw new Error('Incomplete Gate catalog: ' + kind)
  return valid
}

function cached(kind: GateKind) {
  if (!cache[kind]) {
    try {
      const saved = JSON.parse(localStorage.getItem(cacheKey(kind)))
      if (saved && Number.isFinite(saved.at) && Date.now() - saved.at <= STALE)
        cache[kind] = { at: saved.at, rows: validateGateRows(saved.rows, kind) }
    } catch (_) { /* storage unavailable */ }
  }
  const item = cache[kind]
  return item && Date.now() - item.at <= STALE ? item : null
}

async function directGate(kind: GateKind) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 7000)
  try {
    const response = await fetch('https://api.gateio.ws/api/v4' + rawPaths[kind], {signal: controller.signal})
    if (!response.ok) throw new Error('Gate direct HTTP ' + response.status)
    return await response.json()
  } finally { clearTimeout(timer) }
}

export function gateCatalogNeedsRefresh() {
  return (['spot','futures'] as GateKind[]).some(kind => {
    const item = cached(kind)
    return (!item || Date.now() - item.at > TTL) && Date.now() - (attempted[kind] || 0) > 30000
  })
}

export async function getGateRawProducts(kind: GateKind, force = false): Promise<any[]> {
  const previous = cached(kind)
  if (!force && previous && Date.now() - previous.at < TTL) return previous.rows
  if (inflight[kind]) return inflight[kind]
  if (!force && Date.now() - (attempted[kind] || 0) < 30000) return previous ? previous.rows : []
  attempted[kind] = Date.now()
  inflight[kind] = (async () => {
    for (const load of [() => getJson('/raw-products?type=' + kind), () => directGate(kind), () => getJson('/raw-products?type=' + kind)]) {
      try {
        const rows = validateGateRows(await load(), kind)
        cache[kind] = {at: Date.now(), rows}
        try { localStorage.setItem(cacheKey(kind), JSON.stringify(cache[kind])) } catch (_) {}
        return rows
      } catch (_) { /* try next verified source */ }
    }
    return previous ? previous.rows : []
  })()
  try { return await inflight[kind] } finally { delete inflight[kind] }
}

export async function getGateProductGroups(force = false): Promise<any[][]> {
  return Promise.all(kinds.map(kind => getGateRawProducts(kind, force)))
}

export async function extendHistoryMarkets(native: string[]): Promise<string[]> {
  const original = Array.isArray(native) ? native.filter(m => !fallback.has(m)) : []
  const groups = await Promise.all((['spot','futures'] as GateKind[]).map(kind => getGateRawProducts(kind)))
  const list = groups[0].map(x => 'GATEIO:' + x.id + '-SPOT').concat(groups[1].map(x => 'GATEIO:' + x.name))
  fallback.clear()
  for (const market of list) if (original.indexOf(market) === -1) fallback.add(market)
  return Array.from(new Set(original.concat(Array.from(fallback))))
}

export function planGatePages(from: number, to: number, tf: number, now = Date.now()) {
  if (!Number.isFinite(tf) || tf <= 0 || !Number.isFinite(from) || !Number.isFinite(to)) return []
  const first = Math.ceil(from / 1000 / tf) * tf
  const last = Math.min(Math.ceil(to / 1000) - 1, Math.floor(now / 1000 / tf) * tf - 1)
  const pages: {from: number; to: number}[] = []
  let end = last
  // Limit explicit history requests to 31,000 bars, newest pages first.
  while (end >= first && pages.length < 31) {
    const start = Math.max(first, Math.floor(end / tf) * tf - 999 * tf)
    pages.push({from: start, to: end})
    end = start - 1
  }
  return pages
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
  const pages = planGatePages(from, to, timeframe)
  if (!pages.length || !supportsGateTimeframe(timeframe)) throw new Error('Gate history: unsupported or empty range')
  const lists = await Promise.all(markets.map(async market => {
    if (!isGateFallback(market)) return [] as Bar[]
    const pair = market.slice('GATEIO:'.length)
    const spot = pair.endsWith('-SPOT')
    const symbol = spot ? pair.slice(0, -5) : pair
    const bars = new Map<number, Bar>()
    for (const range of pages) {
      // Research preview only: use verified monthly AKE futures archive for an
      // explicitly requested October window. Never jump across unavailable dates.
      if (canUseArchive(market, timeframe, range.from, range.to)) {
        const archive = await fetchArchivePage(range.from, range.to)
        const batch = convertGateCandles(archive, market, range.from, range.to, timeframe)
        for (const bar of batch) bars.set(bar.time, bar)
        if (!batch.length) break
        continue
      }
      const query = new URLSearchParams({type: spot ? 'spot' : 'futures', symbol, interval: intervals[timeframe], from: String(range.from), to: String(range.to)})
      let data
      try { data = await getJson('/candles?' + query.toString()) }
      catch (_) { data = await getJson('/candles?' + query.toString()) }
      if (!Array.isArray(data.candles)) throw new Error('Invalid Gate candles')
      const batch = convertGateCandles(data.candles, market, range.from, range.to, timeframe)
      if (!batch.length) break
      for (const bar of batch) bars.set(bar.time, bar)
    }
    return Array.from(bars.values())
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

const ARCHIVE_BASE = 'https://cino-aggr-archive-research.cengiz-canbal-gc.workers.dev'
export function canUseArchive(market: string, tf: number, from: number, to: number) {
  return market === 'GATEIO:AKE_USDT' && tf === 60 &&
    Number.isInteger(from) && Number.isInteger(to) &&
    from >= 1790812800 && to < 1793491200 && to >= from && from % 60 === 0 &&
    Math.floor((to - from) / 60) < 1000
}
export async function fetchArchivePage(from: number, to: number) {
  const end = Math.floor(to / 60) * 60 + 60
  const query = new URLSearchParams({month:'202610',symbol:'AKE_USDT',from:String(from),to:String(end)})
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 20000)
  try {
    const response = await fetch(ARCHIVE_BASE + '/candles?' + query.toString(), {signal:controller.signal})
    if (!response.ok) throw new Error('Archive HTTP ' + response.status)
    const json = await response.json()
    if (!json.complete || !Array.isArray(json.candles) || json.candles.length !== (end-from)/60)
      throw new Error('Incomplete archive page')
    return json.candles
  } finally {clearTimeout(timer)}
}

export async function fetchVerifiedArchiveWindow(): Promise<HistoricalResponse> {
  const from = 1790812800, to = 1792648800, tf = 60
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 30000)
  try {
    const response = await fetch(ARCHIVE_BASE + '/bulk?month=202610&symbol=AKE_USDT&from=' + from + '&to=' + to, {signal:controller.signal})
    if (!response.ok) throw new Error('Archive bulk HTTP ' + response.status)
    const json = await response.json()
    return validateVerifiedArchiveWindow(json)
  } finally {clearTimeout(timer)}
}
export function validateVerifiedArchiveWindow(json: any): HistoricalResponse {
  const from = 1790812800, to = 1792648800, tf = 60
  if (!json || json.complete !== true || json.symbol !== 'AKE_USDT' || json.month !== '202610' ||
      !Array.isArray(json.candles) || json.candles.length !== 30600 || json.bad || json.dupes || json.gaps)
    throw new Error('Incomplete verified archive')
  const data = convertGateCandles(json.candles, 'GATEIO:AKE_USDT', from, to-1, tf)
  if (data.length !== 30600 || data.some((bar,i) => bar.time !== from + i*tf))
    throw new Error('Archive continuity failure')
  return {data,from,to:to-tf,initialPrices:{'GATEIO:AKE_USDT':data[0].close}}
}
