/**
 * Fetches a JSON file while reporting how much of it has arrived (0–1).
 *
 * `expectedBytes` is the file's uncompressed size (dataSize()): the body stream yields
 * uncompressed bytes, while Content-Length, when present, counts compressed ones.
 * Without either, progress is reported as null (unknown).
 */
export async function fetchJsonWithProgress<T>(
  url: string,
  expectedBytes: number,
  onProgress: (fraction: number | null) => void,
): Promise<T> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Could not load ${url.split('?')[0]} (${response.status})`)
  const body = response.body
  if (!body) return (await response.json()) as T
  const encoded = response.headers.get('Content-Encoding')
  const length = Number(response.headers.get('Content-Length'))
  const total = expectedBytes > 0 ? expectedBytes : !encoded && length > 0 ? length : 0
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let received = 0
  onProgress(total ? 0 : null)
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    received += value.byteLength
    // Never claim 100% before the end (the file may have grown since the build).
    onProgress(total ? Math.min(received / total, 0.99) : null)
  }
  const bytes = new Uint8Array(received)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  onProgress(1)
  return JSON.parse(new TextDecoder().decode(bytes)) as T
}
