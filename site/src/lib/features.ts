import published from '../content/features.json' with { type: 'json' }

// A feature is a self-contained page in public/features/<slug>/. This record only gives it a place on the front page.
export type Feature = {
  slug: string
  date: string
  until: string
  author: string
  kicker: string
  title: string
  summary: string
  action: string
  image: { wide: string; narrow: string; width: number; height: number }
}

export const features: readonly Feature[] = published

export function featurePath(feature: Pick<Feature, 'slug'>): string {
  return `/features/${encodeURIComponent(feature.slug)}/`
}

// The front page shows a feature until its date runs out. The page itself keeps its address.
export function currentFeature(list: readonly Feature[] = features, now = new Date()): Feature | undefined {
  return list.find((feature) => feature.date <= now.toISOString().slice(0, 10) && now.getTime() < Date.parse(feature.until))
}
