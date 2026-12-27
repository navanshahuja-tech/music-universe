/** An HTML answer from a Function; public/_headers doesn't apply to these. */
export const html = (body: string, status: number, cache: string) =>
  new Response(body, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': cache,
      'content-security-policy': "frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      ...(status === 503 ? { 'retry-after': '300' } : {}),
    },
  })

export const edgeCache = () => (globalThis as unknown as { caches?: { default: Cache } }).caches?.default
