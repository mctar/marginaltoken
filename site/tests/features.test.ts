import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { currentFeature, featurePath, features } from '../src/lib/features.ts'

const folder = new URL('../public/', import.meta.url)

test('a feature leads the front page until its date runs out, and never before it is published', () => {
  const feature = { ...features[0], date: '2026-12-31', until: '2027-01-14T12:00:00+01:00' }
  assert.equal(currentFeature([feature], new Date('2026-12-30T23:00:00Z')), undefined)
  assert.equal(currentFeature([feature], new Date('2026-12-31T08:00:00Z')), feature)
  assert.equal(currentFeature([feature], new Date('2027-01-14T10:59:59Z')), feature)
  assert.equal(currentFeature([feature], new Date('2027-01-14T11:00:00Z')), undefined)
  assert.equal(currentFeature([], new Date('2026-12-31T08:00:00Z')), undefined)
})

test('every feature has a page under the same title, and every file that the page and the front page ask for', () => {
  for (const feature of features) {
    const home = new URL('.' + featurePath(feature), folder)
    const html = readFileSync(new URL('index.html', home), 'utf8')
    assert.ok(html.includes(`<h1>${feature.title}</h1>`), feature.slug)
    assert.ok(html.includes(`property="og:image" content="https://marginaltoken.com${featurePath(feature)}share.png"`))
    const files = [...html.matchAll(/["']([a-z0-9-]+\.(?:bin|webp|png))["']/g)].map((match) => match[1])
    assert.ok(files.length > 0)
    for (const file of new Set([...files, 'share.png', feature.image.wide, feature.image.narrow])) {
      assert.ok(existsSync(new URL(file, home)), `${feature.slug}/${file}`)
    }
    assert.doesNotMatch(html, /\b(?:src|href)="(?:file:|http:|\/home\/|\/tmp\/)/)
  }
})
