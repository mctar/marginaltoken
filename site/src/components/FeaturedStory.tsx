import { featurePath, type Feature } from '../lib/features'

export default function FeaturedStory({ feature }: { feature: Feature }) {
  const path = featurePath(feature)
  return (
    <section className="front-feature" aria-labelledby="front-feature-title">
      <div>
        <p className="reader-meta">{feature.kicker}</p>
        <h2 id="front-feature-title">
          <a href={path}>{feature.title}</a>
        </h2>
        <p className="reader-deck">{feature.summary}</p>
        <a className="reader-action" href={path}>
          {feature.action} →
        </a>
      </div>
      <a className="front-feature-art" href={path} tabIndex={-1} aria-hidden="true">
        <picture>
          <source media="(max-width: 740px)" srcSet={path + feature.image.narrow} />
          <img
            src={path + feature.image.wide}
            width={feature.image.width}
            height={feature.image.height}
            alt=""
          />
        </picture>
      </a>
    </section>
  )
}
