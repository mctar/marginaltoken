type Meter = { label: string; quantity: number; per: number; usd: number }
type MeteredExample = {
  unit: string
  title: string
  source: string
  checked: string
  detail: string
  boundary: string
  meters: Meter[]
}

// Dated illustrations of specific tariffs, independent of the live text ledger.
export const featuredExample = 'claude-opus-56'
const geminiNote = '/notes/gemini-4-live-translate-audio-pricing/'

function happyWanEdit(plan: string, inputRate: number, outputRate: number): MeteredExample {
  return {
    title: 'HappyWan ' + plan + ' video edit',
    unit: 'seconds',
    checked: '2026-12-08',
    source: '/notes/happywan-standard-prime-video-seconds/',
    detail: 'Assume 20 seconds of reference footage and five seconds of generated video.',
    boundary: 'Singapore list prices for 720p output. Set source footage to zero for text-to-video.',
    meters: [
      { label: 'Source video seconds', quantity: 20, per: 1, usd: inputRate },
      { label: 'Generated video seconds', quantity: 5, per: 1, usd: outputRate },
    ],
  }
}

function nanoBananaImages(plan: 'Standard' | 'Batch'): MeteredExample {
  const perMillion = plan === 'Standard' ? 30 : 15
  return {
    title: 'Nano Banana 3 ' + plan,
    unit: 'image',
    checked: '2026-12-09',
    source: '/notes/nano-banana-3-image-resolution-batch-pricing/',
    detail: 'Assume ten 1K drafts and one 8K final for each of 100 products.',
    boundary: 'Square image output only. Inputs, text, thinking and paid searches cost extra.',
    meters: [
      { label: '1K drafts', quantity: 1000, per: 1, usd: (1120 * perMillion) / 1_000_000 },
      { label: '8K finals', quantity: 100, per: 1, usd: (11340 * perMillion) / 1_000_000 },
    ],
  }
}

export const examples = {
  'claude-opus-56': {
    unit: 'tokens',
    title: 'Claude Opus 5.6 document checks',
    checked: '2026-12-22',
    source: '/notes/claude-opus-sonnet-56-cache-costs/',
    detail: 'Assume 100 teams each check ten documents. Each team caches a 10,000-token rulebook once and reuses it nine times within five minutes.',
    boundary: 'Standard Claude API rates. Each document adds 1,000 input and 500 billed output tokens. Without caching, the default workload costs $54.',
    meters: [
      { label: 'Five-minute cache write tokens', quantity: 1_000_000, per: 1_000_000, usd: 5 },
      { label: 'Cache read tokens', quantity: 9_000_000, per: 1_000_000, usd: 0.2 },
      { label: 'Uncached input tokens', quantity: 1_000_000, per: 1_000_000, usd: 4 },
      { label: 'Billed output tokens', quantity: 500_000, per: 1_000_000, usd: 20 },
    ],
  },
  'gemini-helium': {
    unit: 'tokens',
    title: 'Gemini Helium PDF processing',
    checked: '2026-12-19',
    source: '/notes/gemini-helium-pdf-input-costs/',
    detail: 'Assume a month of PDF jobs with both page images and extracted text. Set extracted text to zero to price the default.',
    boundary: 'Google Standard rates for uncached input. Output includes thinking. Paid tools cost extra.',
    meters: [
      { label: 'Page and prompt tokens', quantity: 10000000, per: 1000000, usd: 1.5 },
      { label: 'Extracted text tokens', quantity: 2000000, per: 1000000, usd: 1.5 },
      { label: 'Output tokens', quantity: 1000000, per: 1000000, usd: 7.5 },
    ],
  },
  'nano-banana-3': nanoBananaImages('Standard'),
  'nano-banana-3-batch': nanoBananaImages('Batch'),
  'happywan-prime': happyWanEdit('Prime', 0.084, 0.14),
  'happywan-standard': happyWanEdit('Standard', 0.10, 0.10),
  'gemini-live': {
    title: 'Gemini 4 Live audio call',
    unit: 'minutes',
    checked: '2026-12-04',
    source: geminiNote,
    detail: 'The caller sends ten minutes of audio and Gemini speaks for five.',
    boundary: 'Audio-only estimate using Google’s per-minute equivalents. Screen sharing, text, thinking and paid searches can add to the bill.',
    meters: [
      { label: 'Incoming audio minutes', quantity: 10, per: 1, usd: 0.005 },
      { label: 'Generated speech minutes', quantity: 5, per: 1, usd: 0.018 },
    ],
  },
  'gemini-translate': {
    title: 'Gemini 4 Live Translate call',
    unit: 'minutes',
    checked: '2026-12-04',
    source: geminiNote,
    detail: 'Ten minutes of source audio and five minutes of translated speech.',
    boundary: 'Estimated from Google’s rounded per-minute equivalents. Google bills the audio tokens consumed.',
    meters: [
      { label: 'Incoming audio minutes', quantity: 10, per: 1, usd: 0.0053 },
      { label: 'Translated speech minutes', quantity: 5, per: 1, usd: 0.0315 },
    ],
  },
  voice: {
    unit: 'seconds',
    title: 'GPT-Live 1.1 session',
    checked: '2026-11-20',
    source: '/notes/gpt-live-11-active-standby-backend-costs/',
    detail: 'Ten minutes talking and five minutes on standby. Both meters count seconds.',
    boundary:
      'Standby requires paused WebRTC inference. Add any backend model calls and tool fees.',
    meters: [
      { label: 'Active seconds', quantity: 600, per: 60, usd: 0.05 },
      { label: 'Standby seconds', quantity: 300, per: 60, usd: 0.02 },
    ],
  },
  images: {
    unit: 'tokens',
    title: 'MiniMax H3-Image Standard',
    checked: '2026-11-11',
    source: '/notes/minimax-h3-image-api-pricing-weights-license/',
    detail:
      'Illustrative token usage for an image edit. Replace these counts with the usage returned by your API.',
    boundary:
      'Uses the published Standard list tariff. Resolution and input images affect the metered quantities.',
    meters: [
      { label: 'Text input tokens', quantity: 100, per: 1000000, usd: 2.3 },
      { label: 'Image input tokens', quantity: 4000, per: 1000000, usd: 1.5 },
      { label: 'Image output tokens', quantity: 8000, per: 1000000, usd: 3.8 },
    ],
  },
} satisfies Record<string, MeteredExample>

export function isMeteredExample(key: string | null): key is keyof typeof examples {
  return key !== null && Object.hasOwn(examples, key)
}

export function readQuantity(text: string) {
  const value = Number(text)
  return text.trim() && Number.isSafeInteger(value) && value >= 0 ? value : null
}

export function meteredTotal(meters: Meter[], values: string[]) {
  if (meters.length !== values.length) return null
  let total = 0
  for (const [i, meter] of meters.entries()) {
    const value = readQuantity(values[i])
    if (value === null) return null
    total += (value * meter.usd) / meter.per
  }
  return total
}
