import { profiles } from '../lib/field-guide'
import HostingPanel from '../components/HostingPanel'
import ModelHistory from '../components/ModelHistory'
import { serviceAccessEvents } from '../lib/register'
import WeightsReview from '../components/WeightsReview'
import { useState } from 'react'
import OfferPanel from '../components/OfferPanel'
import ShareImageButton from '../components/ShareImageButton'
import { cheaperMatches } from '../lib/alternatives'
import { comparisonPath, modelComparisonPath } from '../lib/compare'
import { currentVerification, weightsLabel } from '../lib/decisions'
import { contextSize, longDate, price, providerName } from '../lib/format'
import { capabilityTags, modalityList, modelPath } from '../lib/models'
import { createModelShareImage } from '../lib/share-image'
import { shareImageFilename } from '../lib/share'
import type { BillingPlan, DecisionModel, OfferModel, PriceModel, HistoryFeed, ChangesFeed } from '../lib/types'

async function copyText(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value)
    return
  }

  const field = document.createElement('textarea')
  field.value = value
  field.setAttribute('readonly', '')
  field.style.position = 'fixed'
  field.style.opacity = '0'
  document.body.append(field)
  field.select()
  const copied = document.execCommand('copy')
  field.remove()
  if (!copied) throw new Error('Copy unavailable')
}

function modelSource(model: PriceModel): { href: string; label: string } {
  if (model.source === 'firstparty' && model.sourceUrl) {
    return { href: model.sourceUrl, label: 'First-party pricing' }
  }
  return { href: model.sourceUrl ?? `https://openrouter.ai/${model.routedId ?? model.key}`, label: 'OpenRouter listing' }
}

const directTables: Record<string, { provider: string; detail: string; writes: [keyof BillingPlan, string][] }> = {
  'qwen/qwen4-max': { provider: 'Alibaba Cloud', detail: 'Output includes reasoning tokens.',
    writes: [['cache_write_mtok', '5-minute write'], ['cacheWriteHour_mtok', '1-hour write']] },
  'amazon/ergo-1.0': { provider: 'Amazon Bedrock', detail: 'Choose the inference profile used by your application.',
    writes: [['cacheWrite30Minute_mtok', '30-minute write']] },
  'z-ai/glm-5.4': { provider: 'Z.ai', detail: '', writes: [] },
}

export default function ModelPage({
  model,
  models,
  asOf,
  offerModel,
  offersAsOf,
  decision, history, changes,
}: {
  model: PriceModel
  models: PriceModel[]
  asOf: string
  offerModel: OfferModel | null
  offersAsOf: string | null
  decision?: DecisionModel
  history: HistoryFeed
  changes: ChangesFeed
}) {
  const [shareStatus, setShareStatus] = useState('')
  const profile = profiles.find(p => p.ledgerKey === model.key)
  const tags = capabilityTags(model)
  const source = modelSource(model)
  const path = modelPath(model.key)
  const alternatives = cheaperMatches(model, models)
  const accessEvents = serviceAccessEvents(model.key)
  const table = directTables[model.key]
  const regionalBilling = table && decision?.billing && currentVerification(decision.billing)
    ? decision.billing : undefined

  const shareLink = async () => {
    const url = `${window.location.origin}${path}`
    const text = `${model.display}: ${price(model.input_mtok)} input and ${price(model.output_mtok)} output per million tokens.`

    if (navigator.share) {
      try {
        await navigator.share({ title: `${model.display} — The Marginal Token`, text, url })
        setShareStatus('Shared')
        return
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
      }
    }

    try {
      await copyText(url)
      setShareStatus('Link copied')
    } catch {
      setShareStatus('Copy unavailable — use the address bar')
    }
  }

  return (
    <main id="main" className="model-page mx-auto max-w-publication px-4 pt-8 sm:px-6 sm:pt-12">
      <a className="model-breadcrumb" href="/tape/">← Back to The Tape</a>

      <article className="model-card">
        <header className="model-card-header">
          <div>
            <p className="section-kicker">Model card · {providerName(model.provider)}</p>
            <h1>{model.display}</h1>
            <p className="model-key">{model.key}</p>
          </div>
          <div className="model-share">
            <div className="model-share-actions">
              <a href={modelComparisonPath(model.key)}>Compare cost</a>
              <ShareImageButton
                createImage={() => createModelShareImage({ model, asOf, path })}
                filename={shareImageFilename(model.display)}
                shareTitle={`${model.display} — The Marginal Token`}
                shareText={`${model.display}: current standard input and output API prices.`}
              />
              <button className="share-link-button" type="button" onClick={shareLink}>Share link</button>
            </div>
            <span className="share-link-status" aria-live="polite">{shareStatus}</span>
          </div>
        </header>

        <section className="model-intro" aria-label="Model overview">
          <p>{profile?.summary ?? (model.inputModalities?.length && model.outputModalities?.length ? 'This listing accepts ' + model.inputModalities.join(', ') + ' input and produces ' + model.outputModalities.join(', ') + ' output.' : 'This listing records the posted cost of accessing the model through an API.')}</p>
          <p>{source.label} · <a href={source.href}>Check the quoted service</a>{profile && <> · <a href={'/explore/#'+profile.id}>Access &amp; deployment</a></>}</p>
        </section>
        <section className="model-price-grid" aria-label="Standard token prices">
          <div>
            <span>Input</span>
            <strong>{price(model.input_mtok)}</strong>
            <small>per million tokens</small>
          </div>
          <div>
            <span>Output</span>
            <strong>{price(model.output_mtok)}</strong>
            <small>per million tokens</small>
          </div>
          <div>
            <span>Context</span>
            <strong>{contextSize(model.context)}</strong>
            <small>input tokens</small>
          </div>
        </section>

        {regionalBilling && <section className="plan-panel" aria-label="Direct API pricing">
          <h2>{regionalBilling.plans.length > 1 ? 'Regional direct pricing' : 'Direct API pricing'}</h2>
          <p>USD per million tokens. {table.detail}</p>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead><tr>
                {['Direct plan', 'Input', 'Output', 'Cache read', ...table.writes.map(([, label]) => label)].map(label =>
                  <th className="p-2" scope="col" key={label}>{label}</th>)}
              </tr></thead>
              <tbody>{regionalBilling.plans.map(plan => <tr key={plan.id}>
                <th className="p-2" scope="row">{plan.label}</th>
                {[plan.input_mtok, plan.output_mtok, plan.cached_input_mtok, ...table.writes.map(([field]) => plan[field])].map((rate, i) =>
                  <td className="p-2" key={i}>{typeof rate === 'number' ? price(rate) : 'Unlisted'}</td>)}
              </tr>)}</tbody>
            </table>
          </div>
          {model.key === 'z-ai/glm-5.4' && <p>{regionalBilling.plans[0]?.notes}</p>}
          <p><a href={regionalBilling.sourceUrl}>{table.provider} pricing</a> · {regionalBilling.status === 'last_good' ? 'Last successful check' : 'Verified'} {longDate(regionalBilling.verifiedAt.slice(0, 10))}</p>
        </section>}

        {accessEvents.length > 0 && <section className="plan-panel" aria-label="First-party service access">
          <h2>First-party service access</h2>
          {accessEvents.map((event) => <p key={`${event.date}:${event.sourceUrl}`}>
            {event.label}{' '}<a href={event.sourceUrl}>Official access notice →</a>
          </p>)}
        </section>}

        <section className="model-card-body">
          <div className="model-facts">
            <h2>Profile</h2>
            <dl>
              <div>
                <dt>Provider</dt>
                <dd>{providerName(model.provider)}</dd>
              </div>
              <div>
                <dt>Release stage</dt>
                <dd>{model.releaseStage ? providerName(model.releaseStage) : 'Unspecified'}</dd>
              </div>
              <div>
                <dt>Input modes</dt>
                <dd>{modalityList(model.inputModalities)}</dd>
              </div>
              <div>
                <dt>Output modes</dt>
                <dd>{modalityList(model.outputModalities)}</dd>
              </div>
              {model.maxOutputTokens && (
                <div>
                  <dt>Maximum output</dt>
                  <dd>{model.maxOutputTokens.toLocaleString('en-US')} tokens</dd>
                </div>
              )}
              {model.knowledgeCutoff && (
                <div>
                  <dt>Knowledge cutoff</dt>
                  <dd>{model.knowledgeCutoff}</dd>
                </div>
              )}
              {model.expirationDate && (
                <div>
                  <dt>Expiration</dt>
                  <dd>{longDate(model.expirationDate)}</dd>
                </div>
              )}
            </dl>
          </div>

          <div className="model-capabilities">
            <h2>Capabilities</h2>
            {tags.length > 0 ? (
              <ul>
                {tags.map((tag) => <li key={tag}>{tag}</li>)}
              </ul>
            ) : (
              <p>No additional capability metadata is published for this listing.</p>
            )}
          </div>
        </section>

        <footer className="model-provenance">
          <div>
            <span>Price file</span>
            <strong>As of {longDate(asOf)}</strong>
          </div>
          <div>
            <span>Source</span>
            <a href={source.href}>{source.label}</a>
            {model.checked && <small>Checked {longDate(model.checked)}</small>}
            {model.verificationStatus && <small>Verification: {model.verificationStatus.replace('_', ' ')}</small>}
          </div>
          {model.rateNote && (
            <div>
              <span>Rate note</span>
              <strong>{model.rateNote}</strong>
            </div>
          )}
          {model.huggingFaceId && (
            <div>
              <span>Model weights</span>
              <a href={`https://huggingface.co/${model.huggingFaceId}`}>Hugging Face</a>
            </div>
          )}
        </footer>
      </article>
      <HostingPanel model={model} offerModel={offerModel} />
      <ModelHistory modelKey={model.key} model={model} history={history} changes={changes} asOf={asOf} />

      {decision?.weights && decision.weights.repository === model.huggingFaceId && <section className="model-weights decision-entry"><strong>{weightsLabel(decision.weights)}</strong><a href={decision.weights.licenseUrl}>{decision.weights.licenseName} · license terms →</a><span>{decision.weights.gated ? 'Gated repository · ' : ''}Verified {decision.weights.verifiedAt.slice(0,10)}</span><a href={model.releaseStage === 'preview' ? '/open/?previews=1' : '/open/'}>Explore open models →</a></section>}
      <WeightsReview repository={model.huggingFaceId} modelKey={model.key} />
      {offerModel && offersAsOf && <OfferPanel model={model} offerModel={offerModel} asOf={offersAsOf} />}

      <section className="model-alternatives" aria-labelledby="cheaper-matches-title">
        <header className="model-alternatives-heading">
          <div>
            <p className="section-kicker">On the tape</p>
            <h2 id="cheaper-matches-title">Cheaper matches</h2>
          </div>
          <p>
            Stable models that preserve every recorded modality and API capability, meet or exceed this context window, and cost less on both sides.
          </p>
        </header>

        {alternatives.length > 0 ? (
          <div className="alternative-grid">
            {alternatives.map((alternative) => (
              <article className="alternative-card" key={alternative.model.key}>
                <span>{providerName(alternative.model.provider)}</span>
                <h3><a href={modelPath(alternative.model.key)}>{alternative.model.display}</a></h3>
                <small>{contextSize(alternative.model.context)} context</small>
                <dl>
                  <div>
                    <dt>Input</dt>
                    <dd>{price(alternative.model.input_mtok)} <small>−{alternative.inputSavingsPct.toFixed(0)}%</small></dd>
                  </div>
                  <div>
                    <dt>Output</dt>
                    <dd>{price(alternative.model.output_mtok)} <small>−{alternative.outputSavingsPct.toFixed(0)}%</small></dd>
                  </div>
                </dl>
                <a className="alternative-compare" href={comparisonPath([model.key, alternative.model.key])}>
                  Compare both →
                </a>
              </article>

            ))}
          </div>
        ) : (
          <div className="alternative-empty">
            <strong>No strict cheaper match.</strong>
            <p>No current stable listing lowers both rates while preserving every recorded specification.</p>
          </div>
        )}
        <p className="alternative-disclaimer">API specifications and posted price only. No quality equivalence is implied.</p>
      </section>

      <p className="model-card-note">
        Standard published API rates, excluding batch, cache, flex, priority, regional, and long-context adjustments unless noted. Price is not a measure of model quality.
      </p>
    </main>
  )
}

export function MissingModelPage({modelKey,history,changes,asOf}: {modelKey?:string|null;history?:HistoryFeed;changes?:ChangesFeed;asOf?:string}) {
  return (
    <main id="main" className="model-page mx-auto max-w-publication px-4 pt-10 sm:px-6 sm:pt-14">
      <header className="page-heading">
        <p className="section-kicker">Model card</p>
        <h1>{modelKey && history?.points.some((p) => p.key===modelKey) ? 'Archived model listing' : 'Model not found'}</h1>
        <p>This listing is not in the current price file. It may have moved or been delisted.</p>
      </header>
      <a className="model-breadcrumb model-missing-link" href="/tape/">Browse The Tape →</a>
      {modelKey && history && changes && asOf && <ModelHistory modelKey={modelKey} history={history} changes={changes} asOf={asOf}/>}
    </main>
  )
}
