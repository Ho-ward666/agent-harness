const TRACKING_PARAMS = new Set([
  'gclid',
  'fbclid',
  'igshid',
  'mc_cid',
  'mc_eid',
  'spm',
  'ref',
  'ref_src',
  'ref_url',
  'share',
  'xtor',
  '_hsenc',
  '_hsmi',
])

/**
 * Canonical form used for dedupe: no fragment, no tracking parameters,
 * stable parameter order, no trailing slash.
 */
export function normalizeUrl(raw: string, baseUrl?: string): string {
  const url = new URL(raw, baseUrl)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol: ${url.protocol}`)
  }

  url.hash = ''
  for (const key of [...url.searchParams.keys()]) {
    if (key.toLowerCase().startsWith('utm_') || TRACKING_PARAMS.has(key.toLowerCase())) {
      url.searchParams.delete(key)
    }
  }
  url.searchParams.sort()

  url.pathname = url.pathname.replace(/\/{2,}/g, '/')
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/$/, '')

  return url.toString()
}

export function hostOf(url: string): string {
  return new URL(url).hostname.toLowerCase()
}

export function isSameSite(url: string, domain: string): boolean {
  const host = hostOf(url)
  const allowed = domain.toLowerCase()
  return host === allowed || host.endsWith(`.${allowed}`)
}
