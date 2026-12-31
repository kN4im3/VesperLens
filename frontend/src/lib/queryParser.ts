import type { StructuredQuery } from '@/types'

export const EMPTY_STRUCTURED: StructuredQuery = {
  ip: '',
  domain: '',
  port: '',
  title: '',
  service: '',
  component: '',
  country: '',
  city: '',
  asn: '',
  org: '',
}

export function hasStructuredValues(sq: StructuredQuery): boolean {
  return Boolean(
    sq.ip?.trim() ||
      sq.domain?.trim() ||
      sq.port?.trim() ||
      sq.title?.trim() ||
      sq.service?.trim() ||
      sq.component?.trim() ||
      sq.country?.trim() ||
      sq.city?.trim() ||
      sq.asn?.trim() ||
      sq.org?.trim()
  )
}

export function cleanStructured(sq: StructuredQuery): StructuredQuery {
  const out: StructuredQuery = {}
  if (sq.domain?.trim()) out.domain = sq.domain.trim()
  if (sq.ip?.trim()) out.ip = sq.ip.trim()
  if (sq.port?.trim()) out.port = sq.port.trim()
  if (sq.title?.trim()) out.title = sq.title.trim()
  if (sq.service?.trim()) out.service = sq.service.trim()
  if (sq.component?.trim()) out.component = sq.component.trim()
  if (sq.country?.trim()) out.country = sq.country.trim()
  if (sq.city?.trim()) out.city = sq.city.trim()
  if (sq.asn?.trim()) out.asn = sq.asn.trim()
  if (sq.org?.trim()) out.org = sq.org.trim()
  return out
}

export function countStructuredFields(sq: StructuredQuery): number {
  let n = 0
  if (sq.domain?.trim()) n++
  if (sq.ip?.trim()) n++
  if (sq.port?.trim()) n++
  if (sq.title?.trim()) n++
  if (sq.service?.trim()) n++
  if (sq.component?.trim()) n++
  if (sq.country?.trim()) n++
  if (sq.city?.trim()) n++
  if (sq.asn?.trim()) n++
  if (sq.org?.trim()) n++
  return n
}

const KNOWN_KEYS: Record<string, keyof StructuredQuery> = {
  domain: 'domain',
  host: 'domain',
  site: 'domain',
  ip: 'ip',
  cidr: 'ip',
  port: 'port',
  title: 'title',
  service: 'service',
  protocol: 'service',
  proto: 'service',
  app: 'component',
  component: 'component',
  product: 'component',
  country: 'country',
  city: 'city',
  asn: 'asn',
  org: 'org',
}

/** Fields an engine knows that have no structured counterpart. */
const ENGINE_ONLY_KEYS = new Set([
  'body', 'response', 'header', 'headers', 'server', 'cert', 'ssl', 'favicon', 'icon_hash', 'iconhash', 'icp',
  'hostname', 'status_code', 'is_domain', 'country_cn', 'city_cn', 'province', 'province_cn', 'os', 'banner',
])

/**
 * Whether the input is one engine's own syntax, which the structured fields cannot express: NOT, OR,
 * `!=`, grouping or a field only that engine has. Splitting it into fields would change what it asks
 * for (`NOT title:"x"` would search for x), so it has to be sent as typed.
 */
export function isRawSyntax(raw: string): boolean {
  // what is inside quotes is a value, not syntax
  const bare = raw.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""')
  if (/\|\||!=/.test(bare)) return true

  let hasField = false
  for (const [, name, value] of bare.matchAll(/(?:^|[\s(])([a-zA-Z_][\w.]*)\s*(?:==|[:=])\s*(""|[^\s()]*)/g)) {
    const key = name.toLowerCase()
    const engineOnly = !KNOWN_KEYS[key] && (value === '""' || ENGINE_ONLY_KEYS.has(key) || key.startsWith('http.'))
    if (engineOnly) return true
    if (KNOWN_KEYS[key]) hasField = true
  }
  // only beside a field: "404 NOT FOUND" on its own is a title to look for
  return (
    hasField &&
    (/\b(NOT|OR)\b/.test(bare) || /\b(not|or)\s*(\(|[\w.]+\s*[:=])/i.test(bare) || /\(\s*[\w.]+\s*[:=]/.test(bare))
  )
}

const IPV4_OR_CIDR_RE = /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/
const IPV6_OR_CIDR_RE = /^[0-9a-fA-F:]+(\/\d{1,3})?$/
const DOMAIN_LIKE_RE = /^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/

function stripQuotesAndUnescape(val: string): string {
  const s = val.trim()
  if ((s.startsWith('"') && s.endsWith('"') && s.length >= 2) || (s.startsWith("'") && s.endsWith("'") && s.length >= 2)) {
    return s.slice(1, -1).replace(/\\(["'])/g, '$1').trim()
  }
  return s.replace(/\\(["'])/g, '$1').trim()
}

function tokenizeSearchInput(raw: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quoteChar: '"' | "'" | null = null
  let escaped = false

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (escaped) {
      current += ch
      escaped = false
      continue
    }
    if (ch === '\\') {
      current += ch
      escaped = true
      continue
    }
    if (quoteChar) {
      current += ch
      if (ch === quoteChar) {
        quoteChar = null
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      quoteChar = ch
      current += ch
      continue
    }
    if (/\s/.test(ch)) {
      if (current.trim()) {
        tokens.push(current.trim())
      }
      current = ''
      continue
    }
    current += ch
  }
  if (current.trim()) {
    tokens.push(current.trim())
  }
  return tokens
}

function normalizeHostCandidate(tok: string): string {
  let s = tok.trim()
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s)
      return u.hostname
    } catch {
      s = s.replace(/^https?:\/\//i, '').split('/')[0].split(':')[0]
    }
  }
  return s
}

function splitFieldExpression(token: string): { field: keyof StructuredQuery; value: string } | null {
  const eqIdx = token.indexOf('=')
  const colonIdx = token.indexOf(':')
  let sepIdx = -1
  let sepLen = 1

  if (eqIdx > 0 && (colonIdx < 0 || eqIdx < colonIdx)) {
    sepIdx = eqIdx
    sepLen = token[eqIdx + 1] === '=' ? 2 : 1
  } else if (colonIdx > 0) {
    const candidateKey = token.slice(0, colonIdx).toLowerCase()
    if (KNOWN_KEYS[candidateKey]) {
      sepIdx = colonIdx
      sepLen = 1
    }
  }

  if (sepIdx <= 0) return null
  const rawKey = token.slice(0, sepIdx).toLowerCase()
  const mappedField = KNOWN_KEYS[rawKey]
  if (!mappedField) return null

  const value = stripQuotesAndUnescape(token.slice(sepIdx + sepLen))
  return { field: mappedField, value }
}

export function parseUnifiedSearchInput(raw: string): StructuredQuery {
  const out: StructuredQuery = { ...EMPTY_STRUCTURED }
  const trimmed = raw.trim()
  if (!trimmed || isRawSyntax(trimmed)) return out

  const tokens = tokenizeSearchInput(trimmed)
  const bareWords: string[] = []

  for (const token of tokens) {
    if (token === '&&' || token === 'AND' || token === 'and') {
      continue
    }
    const expr = splitFieldExpression(token)
    if (expr) {
      if (expr.value) {
        if (expr.field === 'domain') {
          out.domain = normalizeHostCandidate(expr.value)
        } else {
          out[expr.field] = expr.value
        }
      }
      continue
    }

    const cleanBare = stripQuotesAndUnescape(token)
    if (!cleanBare) continue
    const hostCandidate = normalizeHostCandidate(cleanBare)

    if (
      !out.ip &&
      (IPV4_OR_CIDR_RE.test(hostCandidate) ||
        (hostCandidate.includes(':') && (hostCandidate.match(/:/g)?.length ?? 0) >= 2 && IPV6_OR_CIDR_RE.test(hostCandidate)))
    ) {
      out.ip = hostCandidate
      continue
    }
    if (!out.domain && DOMAIN_LIKE_RE.test(hostCandidate) && /[a-zA-Z]/.test(hostCandidate)) {
      out.domain = hostCandidate
      continue
    }
    bareWords.push(cleanBare)
  }

  if (bareWords.length > 0) {
    const joined = bareWords.join(' ')
    out.title = out.title ? `${out.title} ${joined}` : joined
  }

  return out
}

function formatTokenValue(val: string): string {
  const v = val.trim()
  if (/[\s"'=:]/.test(v) || /[^\x20-\x7e]/.test(v)) {
    return `"${v.replace(/"/g, '\\"')}"`
  }
  return v
}

export function formatStructuredToSearchText(sq: StructuredQuery): string {
  const parts: string[] = []
  const order: Array<[keyof StructuredQuery, string]> = [
    ['domain', 'domain'],
    ['ip', 'ip'],
    ['port', 'port'],
    ['title', 'title'],
    ['service', 'service'],
    ['component', 'app'],
    ['country', 'country'],
    ['city', 'city'],
    ['asn', 'asn'],
    ['org', 'org'],
  ]
  for (const [field, label] of order) {
    const val = sq[field]?.trim()
    if (val) {
      parts.push(`${label}=${formatTokenValue(val)}`)
    }
  }
  return parts.join(' ')
}

/** A stored query as people read it: structured queries are saved as JSON. */
export function describeQuery(query: string): string {
  if (query.startsWith('{')) {
    try {
      return formatStructuredToSearchText({ ...EMPTY_STRUCTURED, ...(JSON.parse(query) as StructuredQuery) }) || query
    } catch {
      return query
    }
  }
  return query
}

/** Reads back "quake: … | fofa: …", the form a query written per engine is stored in. */
export function parseProviderOverrideQuery(raw: string): Record<string, string> | null {
  const segments: string[] = []
  let inQuotes = false
  let escaped = false
  let start = 0

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (escaped) {
      escaped = false
      continue
    }
    if (ch === '\\') {
      escaped = true
      continue
    }
    if (ch === '"') {
      inQuotes = !inQuotes
      continue
    }
    if (!inQuotes && raw.startsWith(' | ', i)) {
      segments.push(raw.slice(start, i))
      start = i + 3
      i += 2
    }
  }
  segments.push(raw.slice(start))

  const perEngine: Record<string, string> = {}
  for (const seg of segments) {
    const m = seg.match(/^(quake|zoomeye|fofa):\s+(.+)$/i)
    if (!m) return null
    perEngine[m[1].toLowerCase()] = m[2].trim()
  }
  return Object.keys(perEngine).length > 0 ? perEngine : null
}
