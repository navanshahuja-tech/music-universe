declare const __DATA_VERSIONS__: Record<string, string>
declare const __DATA_SIZES__: Record<string, number>

/**
 * URL of a data file in public/ with its build-time content hash, e.g.
 * "/map_points.json?v=3f9a…". New data gets a new URL, so browser caches can't serve
 * a stale copy after a deploy, while unchanged files stay cached.
 */
export function dataUrl(file: string): string {
  const version = __DATA_VERSIONS__[file]
  return version ? `/${file}?v=${version}` : `/${file}`
}

/** Uncompressed size of a data file in public/ at build time, or 0 if unknown. */
export function dataSize(file: string): number {
  return __DATA_SIZES__[file] ?? 0
}
