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
 */

type ArtistPointsUniforms = {
  baseLift: number
  fameScale: number
  dustThreshold: number
  dustRadiusFactor: number
  dustAlpha: number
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
} artistPoints;
`,
  uniformTypes: {
    baseLift: 'f32',
    fameScale: 'f32',
    dustThreshold: 'f32',
    dustRadiusFactor: 'f32',
    dustAlpha: 'f32',
  },
} as const satisfies ShaderModule<ArtistPointsUniforms>

const DECLARATIONS = `\
in float instanceFameLifts;
in float instanceDustScores;
vec3 artist_lifted(vec3 position) {
  return vec3(position.xy, position.z + artistPoints.baseLift + instanceFameLifts * artistPoints.fameScale);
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
      'project_position_to_clipspace(artist_lifted(instancePositions), instancePositions64Low',
    ],
    [
      /scatterplot\.radiusScale \* instanceRadius,/,
      'scatterplot.radiusScale * instanceRadius * (artist_is_dust() ? artistPoints.dustRadiusFactor : 1.0),',
    ],
    [
      /vFillColor = vec4\(instanceFillColors\.rgb, instanceFillColors\.a \* layer\.opacity\);/,
      `vFillColor = vec4(instanceFillColors.rgb,
  (artist_is_dust() && artistPoints.dustAlpha >= 0.0 ? artistPoints.dustAlpha : instanceFillColors.a) * layer.opacity);`,
    ],
    [
      /vLineColor = vec4\(instanceLineColors\.rgb, instanceLineColors\.a \* layer\.opacity\);/,
      'vLineColor = vec4(instanceLineColors.rgb, (artist_is_dust() ? 0.0 : instanceLineColors.a) * layer.opacity);',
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
}

type UniformProps = Required<
  Pick<ArtistPointsExtraProps<unknown>, 'baseLift' | 'fameScale' | 'dustThreshold' | 'dustRadiusFactor' | 'dustAlpha'>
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
    })
  }

  draw(params: Parameters<ScatterplotLayer<D>['draw']>[0]) {
    const { baseLift, fameScale, dustThreshold, dustRadiusFactor, dustAlpha } = this.props as unknown as UniformProps
    const uniforms: ArtistPointsUniforms = {
      baseLift,
      fameScale,
      dustThreshold,
      dustRadiusFactor,
      dustAlpha: dustAlpha < 0 ? -1 : dustAlpha / 255,
    }
    for (const model of this.getModels()) model.shaderInputs.setProps({ artistPoints: uniforms })
    super.draw(params)
  }
}
