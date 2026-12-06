import { describe, expect, it } from 'vitest'
import vs from '../node_modules/@deck.gl/layers/dist/scatterplot-layer/scatterplot-layer-vertex.glsl.js'
import { artistVertexShader } from '../src/lib/artistPointsLayer'

describe('artistVertexShader', () => {
  const patched = artistVertexShader(vs)

  it('lifts every use of the dot position', () => {
    expect(patched).toContain('geometry.worldPosition = artist_lifted(instancePositions);')
    expect(patched.match(/project_position_to_clipspace\(artist_lifted\(instancePositions\)/g)).toHaveLength(2)
    expect(patched).not.toMatch(/project_position_to_clipspace\(instancePositions,/)
  })

  it('applies dust to radius, fill and outline', () => {
    expect(patched).toContain('instanceRadius * (artist_is_dust() ? artistPoints.dustRadiusFactor : 1.0)')
    expect(patched).toMatch(/vFillColor = vec4\(instanceFillColors\.rgb,\s*\(artist_is_dust\(\)/)
    expect(patched).toContain('vLineColor = vec4(instanceLineColors.rgb, (artist_is_dust() ? 0.0')
  })

  it('declares its attributes once, before main', () => {
    expect(patched.match(/in float instanceFameLifts;/g)).toHaveLength(1)
    expect(patched.indexOf('in float instanceDustScores;')).toBeLessThan(patched.indexOf('void main(void)'))
  })

  it('refuses a shader it does not recognise', () => {
    expect(() => artistVertexShader('void main(void) {}')).toThrow(/ArtistPointsLayer/)
  })
})
