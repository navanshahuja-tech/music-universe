import { ScatterplotLayer } from '@deck.gl/layers'
import type { ScatterplotLayerProps } from '@deck.gl/layers'
import type { Accessor, DefaultProps } from '@deck.gl/core'
import type { ShaderModule } from '@luma.gl/shadertools'

/**
 * The artist dots: a ScatterplotLayer whose zoom-dependent parts run on the GPU.
 *
 * Two things change as you zoom, and both used to live in accessors, so all ~155k
 * dots were recomputed on the main thread. To keep that rare they were rounded to
 * half zoom levels, which made zooming stutter on phones and, on the globe, made
 * lifted dots jump at each step. Here they are uniforms, so a zoom frame costs nothing:
 *
 * - Height above the globe: `baseLift + fameLift × fameScale` meters, where
 *   `getFameLift` is read once per dataset. `getPosition` stays on the surface.
 * - Star or dust: a dot whose `getDustScore` (its size score, or -1 if it can never be
 *   dust) is at most `dustThreshold` draws at `dustRadiusFactor` of its radius,
 *   without an outline, and with fill alpha `dustAlpha` (if `dustAlpha` ≥ 0).
 *
 * It also morphs between two globes (music universe ↔ world map): `getWorldPosition`
 * is each dot's second spot ([lon, lat, 1], or [0, 0, 0] for none) and `morph` (0–1)
 * how far along every dot is. Each dot starts a little later than the last by
 * `getMorphDelay` (0–1), eases in and out, and travels along a great circle. Dots
 * with no second spot shrink and fade away instead. Only the uniform changes per
 * frame, so a morph of all ~155k dots costs nothing on the main thread.
 */

type ArtistPointsUniforms = {
  baseLift: number
  fameScale: number
  dustThreshold: number
  dustRadiusFactor: number
  dustAlpha: number
  morph: number
}

/** Share of the morph spread over the dots' start delays (see morphProgress). */
export const MORPH_STAGGER = 0.35

/** One dot's eased progress (0–1) at overall morph `morph`, as the shader works it out. */
export function morphProgress(morph: number, delay: number): number {
  const t = Math.min(1, Math.max(0, (morph - delay * MORPH_STAGGER) / (1 - MORPH_STAGGER)))
  return t * t * (3 - 2 * t)
}

const artistPointsUniforms = {
  name: 'artistPoints',
  vs: `\
layout(std140) uniform artistPointsUniforms {
  float baseLift;
  float fameScale;
  float dustThreshold;
  float dustRadiusFactor;
  float dustAlpha;
  float morph;
} artistPoints;
`,
  uniformTypes: {
    baseLift: 'f32',
    fameScale: 'f32',
    dustThreshold: 'f32',
    dustRadiusFactor: 'f32',
    dustAlpha: 'f32',
    morph: 'f32',
  },
} as const satisfies ShaderModule<ArtistPointsUniforms>

const DECLARATIONS = `\
in float instanceFameLifts;
in float instanceDustScores;
in vec3 instanceWorldPositions;
in float instanceMorphDelays;
float artist_morph_t() {
  float t = clamp((artistPoints.morph - instanceMorphDelays * ${MORPH_STAGGER.toFixed(4)}) / ${(1 - MORPH_STAGGER).toFixed(4)}, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
// 1 while the dot is shown, falling to 0 as a dot with no second spot fades out.
float artist_presence() {
  return instanceWorldPositions.z > 0.5 ? 1.0 : 1.0 - artist_morph_t();
}
vec3 artist_unit(vec2 lonLat) {
  vec2 r = radians(lonLat);
  return vec3(cos(r.y) * cos(r.x), cos(r.y) * sin(r.x), sin(r.y));
}
vec3 artist_morphed(vec3 position) {
  float t = artist_morph_t();
  if (t <= 0.0 || instanceWorldPositions.z < 0.5) return position;
  if (t >= 1.0) return vec3(instanceWorldPositions.xy, position.z);
  vec3 a = artist_unit(position.xy);
  vec3 b = artist_unit(instanceWorldPositions.xy);
  float angle = acos(clamp(dot(a, b), -1.0, 1.0));
  vec3 v = angle < 1e-4 || angle > 3.1415 ? normalize(mix(a, b, t) + vec3(0.0, 0.0, 1e-6))
    : (sin((1.0 - t) * angle) * a + sin(t * angle) * b) / sin(angle);
  return vec3(degrees(atan(v.y, v.x)), degrees(asin(clamp(v.z, -1.0, 1.0))), position.z);
}
vec3 artist_low(vec3 low) {
  return artistPoints.morph > 0.0 ? vec3(0.0) : low;
}
vec3 artist_lifted(vec3 position) {
  vec3 p = artist_morphed(position);
  return vec3(p.xy, p.z + artistPoints.baseLift + instanceFameLifts * artistPoints.fameScale);
}
bool artist_is_dust() {
  return instanceDustScores >= 0.0 && instanceDustScores <= artistPoints.dustThreshold;
}
void main(void) {`

/** The scatterplot vertex shader with lifted positions and dust applied. */
export function artistVertexShader(vs: string): string {
  const steps: Array<[RegExp, string]> = [
    [/void main\(void\) \{/, DECLARATIONS],
    [/geometry\.worldPosition = instancePositions;/, 'geometry.worldPosition = artist_lifted(instancePositions);'],
    [
      /project_position_to_clipspace\(instancePositions, instancePositions64Low/g,
      'project_position_to_clipspace(artist_lifted(instancePositions), artist_low(instancePositions64Low)',
    ],
    [
      /scatterplot\.radiusScale \* instanceRadius,/,
      'scatterplot.radiusScale * instanceRadius * (artist_is_dust() ? artistPoints.dustRadiusFactor : 1.0) * artist_presence(),',
    ],
    [
      /vFillColor = vec4\(instanceFillColors\.rgb, instanceFillColors\.a \* layer\.opacity\);/,
      `vFillColor = vec4(instanceFillColors.rgb,
  (artist_is_dust() && artistPoints.dustAlpha >= 0.0 ? artistPoints.dustAlpha : instanceFillColors.a) * layer.opacity * artist_presence());`,
    ],
    [
      /vLineColor = vec4\(instanceLineColors\.rgb, instanceLineColors\.a \* layer\.opacity\);/,
      'vLineColor = vec4(instanceLineColors.rgb, (artist_is_dust() ? 0.0 : instanceLineColors.a) * layer.opacity * artist_presence());',
    ],
  ]
  return steps.reduce((source, [pattern, replacement]) => {
    // Fail loudly if a deck.gl upgrade changes the shader, rather than draw it wrong.
    if (source.search(pattern) < 0) throw new Error(`ArtistPointsLayer: shader has no ${pattern}`)
    return source.replace(pattern, replacement)
  }, vs)
}

type ArtistPointsExtraProps<D> = {
  /** Height in meters at fameScale 1, per dot. */
  getFameLift?: Accessor<D, number>
  /** The dot's size score if it can be dust, else -1. */
  getDustScore?: Accessor<D, number>
  /** Height in meters added to every dot. */
  baseLift?: number
  /** Share of each dot's fame height to apply (0–1). */
  fameScale?: number
  /** Dots with a dust score at most this are dust (-1: none). */
  dustThreshold?: number
  dustRadiusFactor?: number
  /** Fill alpha of dust, 0–255; negative keeps the dot's own. */
  dustAlpha?: number
  /** The dot's spot on the other globe: [lon, lat, 1], or [0, 0, 0] for none. */
  getWorldPosition?: Accessor<D, [number, number, number]>
  /** When the dot starts moving, 0–1 (scaled by MORPH_STAGGER). */
  getMorphDelay?: Accessor<D, number>
  /** How far the morph to the other globe is, 0–1. */
  morph?: number
}

export type ArtistPointsLayerProps<D> = ScatterplotLayerProps<D> & ArtistPointsExtraProps<D>

const defaultProps: DefaultProps<ArtistPointsLayerProps<unknown>> = {
  ...ScatterplotLayer.defaultProps,
  getFameLift: { type: 'accessor', value: 0 },
  getDustScore: { type: 'accessor', value: -1 },
  baseLift: { type: 'number', value: 0 },
  fameScale: { type: 'number', value: 0 },
  dustThreshold: { type: 'number', value: -1 },
  dustRadiusFactor: { type: 'number', value: 1 },
  dustAlpha: { type: 'number', value: -1 },
  getWorldPosition: { type: 'accessor', value: [0, 0, 0] },
  getMorphDelay: { type: 'accessor', value: 0 },
  morph: { type: 'number', value: 0 },
}

type UniformProps = Required<
  Pick<ArtistPointsExtraProps<unknown>, 'baseLift' | 'fameScale' | 'dustThreshold' | 'dustRadiusFactor' | 'dustAlpha' | 'morph'>
>

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export class ArtistPointsLayer<D = any> extends ScatterplotLayer<D, ArtistPointsExtraProps<D>> {
  static layerName = 'ArtistPointsLayer'
  static defaultProps = defaultProps

  getShaders() {
    const shaders = super.getShaders()
    return { ...shaders, vs: artistVertexShader(shaders.vs), modules: [...shaders.modules, artistPointsUniforms] }
  }

  initializeState() {
    super.initializeState()
    this.getAttributeManager()!.addInstanced({
      instanceFameLifts: { size: 1, accessor: 'getFameLift', defaultValue: 0 },
      instanceDustScores: { size: 1, accessor: 'getDustScore', defaultValue: -1 },
      instanceWorldPositions: { size: 3, accessor: 'getWorldPosition', defaultValue: [0, 0, 0] },
      instanceMorphDelays: { size: 1, accessor: 'getMorphDelay', defaultValue: 0 },
    })
  }

  draw(params: Parameters<ScatterplotLayer<D>['draw']>[0]) {
    const { baseLift, fameScale, dustThreshold, dustRadiusFactor, dustAlpha, morph } = this.props as unknown as UniformProps
    const uniforms: ArtistPointsUniforms = {
      baseLift,
      fameScale,
      dustThreshold,
      dustRadiusFactor,
      dustAlpha: dustAlpha < 0 ? -1 : dustAlpha / 255,
      morph,
    }
    for (const model of this.getModels()) model.shaderInputs.setProps({ artistPoints: uniforms })
    super.draw(params)
  }
}
