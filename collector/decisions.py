#!/usr/bin/env python3
"""Collect independently sourced weights metadata and detailed lab billing plans.

No license or serving price is inferred from a provider name. Failed sources
retain dated last-good records; consumers must disclose that status. This feed
never changes the standard price tape or frontier basket.
"""
from __future__ import annotations
import hashlib, json, re, urllib.request
from urllib.parse import quote, unquote, urlsplit
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo
try:
    from collector.collect import atomic_write_json, atomic_write_text
    from collector.official import (
        PROVIDER_PUBLIC_URLS, PROVIDER_URLS, QWEN_PRICING_URL, _money_values, fetch_source,
        google_markdown_modes, openai_price_rows, openai_rate, qwen_max_region,
        qwen_standard_rates, qwen_table_rows, qwen_usd, visible_text,
    )
except ModuleNotFoundError:
    from collect import atomic_write_json, atomic_write_text
    from official import (
        PROVIDER_PUBLIC_URLS, PROVIDER_URLS, QWEN_PRICING_URL, _money_values, fetch_source,
        google_markdown_modes, openai_price_rows, openai_rate, qwen_max_region,
        qwen_standard_rates, qwen_table_rows, qwen_usd, visible_text,
    )
ROOT = Path(__file__).resolve().parent.parent
PERMISSIVE = {'apache-2.0', 'mit', 'bsd-2-clause', 'bsd-3-clause', 'isc', 'cc-by-4.0', 'cc0-1.0'}
WEIGHTS_SCHEMA = 2
ANTHROPIC_BILLING_SCHEMA = 2
OPENAI_BILLING_SCHEMA = 3
OPENAI_GPT62_IDS = {"gpt-6.2-sol", "gpt-6.2-astra"}
GOOGLE_BILLING_SCHEMA = 2
GOOGLE_IMPLICIT_CACHE_MODELS = {
    'google/gemini-4-argon', 'google/gemini-4-carbon', 'google/gemini-4-hydrogen',
}
GOOGLE_FLASH_SCHEDULE_KEY = 'google/gemini-3.8-flash'
GOOGLE_REVIEWED_BILLING_MODELS = GOOGLE_IMPLICIT_CACHE_MODELS | {GOOGLE_FLASH_SCHEDULE_KEY}
PARTICLE_BILLING_SCHEMA = 1
PARTICLE_BILLING_URL = 'https://docs.particle.ai/usage-billing'
META_BILLING_SCHEMA = 1
META_BILLING_URL = 'https://dev.meta.ai/docs/pricing-rate-limits'
META_EMBER_KEY = 'meta/muse-ember'
MISTRAL_BILLING_SCHEMA = 1
MISTRAL_BILLING_URL = 'https://docs.mistral.ai/inference/pricing'
QWEN4_MAX = 'qwen/qwen4-max'
QWEN_BILLING_SCHEMA = 2
MOONSHOT_BILLING_SCHEMA = 1
MOONSHOT_BILLING_URL = 'https://platform.kimi.ai/docs/pricing/chat'
WEIGHTS_REVIEWS = json.loads((ROOT/'collector/weights-reviewed.json').read_text())['repositories']

def license_file(repository, payload):
    """Accept a card link only when it names a file in this exact repository."""
    files = {s.get('rfilename', '') for s in payload.get('siblings', []) if isinstance(s, dict)}
    card = payload.get('cardData') or {}
    link = card.get('license_link')
    if isinstance(link, str):
        parsed = urlsplit(link)
        prefix = f'/{repository}/blob/main/'
        candidate = unquote(parsed.path[len(prefix):]) if parsed.path.startswith(prefix) else ''
        if (parsed.scheme == 'https' and parsed.netloc == 'huggingface.co'
                and not parsed.query and not parsed.fragment and candidate in files
                and all(part not in ('', '.', '..') for part in candidate.split('/'))):
            return candidate
    return next((name for name in ('LICENSE', 'LICENSE.txt', 'LICENSE.md', 'LICENSE-TEXT') if name in files), None)

def weights_record(repository, payload, now, license_bytes=None):
    if str(payload.get('id', '')).lower() != repository.lower():
        raise ValueError('Repository identity does not match')
    files = [s.get('rfilename', '') for s in payload.get('siblings', []) if isinstance(s, dict)]
    has_weights = any(re.search(r'\.(?:safetensors|gguf|bin)$', f) and not re.search(r'(?:optimizer|training_args|adapter)', f, re.I) for f in files)
    if not has_weights:
        raise ValueError('No model weights listed')
    tags = [t.split(':', 1)[1] for t in payload.get('tags', []) if isinstance(t, str) and t.startswith('license:')]
    license_id = tags[0] if len(tags) == 1 else 'unknown'
    card = payload.get('cardData') or {}
    filename = license_file(repository, payload)
    name = str(card.get('license_name') or license_id)
    review = WEIGHTS_REVIEWS.get(repository)
    reviewed = bool(review and review.get('licenseSha256') and review['licenseId'] == license_id and review['licenseFile'] == filename
            and license_bytes is not None and hashlib.sha256(license_bytes).hexdigest() == review['licenseSha256'])
    if reviewed:
        name = review['licenseName']
    return {'repository': repository, 'sourceUrl': f'https://huggingface.co/{repository}',
            'licenseUrl': f'https://huggingface.co/{repository}/blob/main/{quote(filename, safe="/")}' if filename else f'https://huggingface.co/{repository}',
            'license': license_id, 'licenseName': name,
            'licenseClass': 'permissive' if license_id in PERMISSIVE else 'unknown' if license_id == 'unknown' else 'custom',
            'gated': bool(payload.get('gated')), 'verifiedAt': now, 'status': 'fresh', 'weightsAvailable': True,
            'metadataSchema': WEIGHTS_SCHEMA,
            **({'reviewedLicenseSha256': review['licenseSha256']} if reviewed else {})}

def prices(cells):
    result = []
    for c in cells:
        m = re.search(r'\$\s*(\d+(?:\.\d+)?)', c)
        result.append(float(m.group(1)) if m else None)
    return result

def tier(label, vals, **extra):
    if len(vals) < 4 or vals[0] is None or vals[3] is None:
        return None
    result = {'id': label.lower().replace(' ', '-'), 'label': label, 'input_mtok': vals[0], 'output_mtok': vals[3], **extra}
    for field, value in [('cached_input_mtok', vals[1]), ('cache_write_mtok', vals[2])]:
        if value is not None: result[field] = value
    return result

def claude_fast_plan(text, standard, display):
    """Read a reviewed speed option without inventing missing cache rates."""
    section = re.search(r'Fast mode pricing(.*?)(?=Batch processing|\Z)', text, re.S)
    if not section:
        return None
    body = section.group(1)
    if not re.search(r'\| Model \| Input \| Output \|', body):
        return None
    rows = re.findall(rf'\| {re.escape(display)} \| ([^|]+) \| ([^|]+) \|', body)
    if len(rows) != 1:
        return None
    rates = [re.fullmatch(r'\s*\$\s*(\d+(?:\.\d+)?)\s*(?:USD\s*)?/\s*MTok\s*', cell) for cell in rows[0]]
    if not all(rates):
        return None
    inp, output = (float(value.group(1)) for value in rates)
    if inp <= 0 or output <= 0 or standard['input_mtok'] <= 0:
        return None
    notes = ('Optional faster inference of the same Opus 5.5 model. Claude API: speed="fast"; access is available in Start, Build and Scale tiers. Also available on Azure-hosted Microsoft Foundry. No Batch or Priority Tier combination. Cache and data-residency modifiers stack on Fast rates; switching speeds invalidates the prompt cache. Cache-use assumptions must describe requests at this speed.'
             if display == 'Claude Opus 5.5' else
             'Optional Fast serving mode on the direct Claude API. Check account eligibility. Batch cannot be combined with Fast. Cache and data residency modifiers apply to the Fast rates.')
    plan = {'id': 'fast', 'label': 'Fast', 'input_mtok': inp, 'output_mtok': output, 'notes': notes}
    # Derive only the cache rates present in the independently parsed Standard
    # row, and only while the source explicitly confirms the multiplier rule.
    cache_rule = re.sub(r'\[Prompt caching multipliers\]\(https://platform\.claude\.com/docs/en/about-claude/pricing#prompt-caching\)',
                        'Prompt caching multipliers', body)
    if re.search(r'Prompt caching multipliers\s*\|?\s*apply on top of fast mode pricing', cache_rule):
        multiplier = inp / standard['input_mtok']
        for field in ['cached_input_mtok', 'cache_write_mtok', 'cacheWriteHour_mtok']:
            if field in standard:
                plan[field] = round(standard[field] * multiplier, 8)
    return plan

def google_scheduled_billing(segment, implicit_cache):
    """Read dated tariffs without treating a future rate as a context tier."""
    date_pattern = r'([A-Z][a-z]+ \d{1,2}, \d{4})'
    def dated_rates(cell):
        plain = re.findall(r'\$\s*([0-9]+(?:\.[0-9]+)?)', cell)
        if len(plain) == 1 and not re.search(r'through|starting', cell):
            return {'current': (float(plain[0]), None)}
        matches = re.findall(r'\$([0-9.]+)\s+(through|starting)\s+' + date_pattern, cell)
        if len(matches) != 2 or len(plain) != 2:
            raise ValueError('Google dated price is missing or ambiguous')
        rates = {kind: (float(value), datetime.strptime(date, '%B %d, %Y').date())
                 for value, kind, date in matches}
        if set(rates) != {'through', 'starting'} or rates['starting'][1] != rates['through'][1] + timedelta(days=1):
            raise ValueError('Google price dates do not form consecutive periods')
        return rates
    plans = []
    for mode in ['Standard', 'Batch', 'Flex', 'Priority']:
        match = re.search(rf'\| {mode} \|(?P<body>.*?)(?=\| (?:Standard|Batch|Flex|Priority) \||\Z)', segment, re.S)
        if not match: raise ValueError(f'Google {mode} billing section missing')
        body = match.group('body')
        inp = re.search(r'Input price(.*?)Output price', body, re.S)
        output = re.search(r'Output price \(including thinking tokens\)(.*?)Context caching price', body, re.S)
        cache = re.search(r'Context caching price(.*?)(?:Grounding|Used to improve)', body, re.S)
        if not inp or not output or not cache:
            raise ValueError(f'Google {mode} billing columns changed')
        cache_cell = cache.group(1)
        metadata = {'id': mode.lower(), 'label': mode}
        cells = [inp.group(1), output.group(1), cache_cell]
        fields = ['input_mtok', 'output_mtok', 'cached_input_mtok']
        if implicit_cache:
            if 'Implicit caching only (explicit caching is not supported)' not in cache_cell:
                raise ValueError(f'Google {mode} implicit cache policy changed')
            metadata.update(cacheMode='implicit', minimumCachePromptTokens=4096,
                            contextWindowTokens=1048576, maximumOutputTokens=65536,
                            notes='Implicit cache hits only. Thinking is billed as output. The calculator uses the 65,536-token synchronous output limit. Input and generated tokens share the 1,048,576-token window.')
        else:
            storage = re.search(r'\$[0-9.]+ / 1,000,000 tokens per hour \(storage price\)', cache_cell)
            if not storage:
                raise ValueError(f'Google {mode} explicit cache storage price missing')
            cells[-1] = cache_cell[:storage.start()]
            cells.append(cache_cell[storage.start():].replace(' / 1,000,000 tokens per hour (storage price)', ''))
            fields.append('cache_storage_mtok_hour')
        rates = [dated_rates(cell) for cell in cells]
        if all('current' in r for r in rates):
            plans.append({**metadata, **{field: r['current'][0] for field, r in zip(fields, rates)}})
            continue
        if any('current' in r for r in rates):
            raise ValueError('Google mixes dated and undated price columns')
        if any(r['through'][1] != rates[0]['through'][1] or r['starting'][1] != rates[0]['starting'][1] for r in rates):
            raise ValueError('Google input, output and cache dates disagree')
        current = {field: r['through'][0] for field, r in zip(fields, rates)}
        future = {field: r['starting'][0] for field, r in zip(fields, rates)}
        plans.append({**metadata, **current,
                      'validThrough': rates[0]['through'][1].isoformat(),
                      'scheduledRates': [{'effectiveFrom': rates[0]['starting'][1].isoformat(), **future}]})
    return plans

def moonshot_plan(source, api_id, label='Standard'):
    """Read the published DocTable's named columns as data, without executing MDX."""
    columns = {'Input': 'input_mtok', 'Output': 'output_mtok',
               'Cached Input': 'cached_input_mtok', '5m writes': 'cache_write_mtok',
               '1h writes': 'cacheWriteHour_mtok'}
    found = []
    for table in re.finditer(r'columns:\[(.*?)\],rows:\[(.*?)\]\}\)', source, re.S):
        header = re.findall(r'(?:title|children):`([^`]+)`', table.group(1))
        if len(header) != 6 or len(set(header)) != 6 or set(header) != {'Model', *columns}:
            continue
        # Model is the link cell; the numeric columns may be reordered.
        if header[0] != 'Model': continue
        for row in re.finditer(r'\[_jsx\(_components\.a,\{[^{}]*children:`([^`]+)`\}\),(.*?)\]', table.group(2), re.S):
            if row.group(1) != api_id: continue
            cells = row.group(2).split(',')
            rates = [re.fullmatch(r'`\$([0-9]+(?:\.[0-9]+)?) / MTok`', cell.strip()) for cell in cells]
            if len(rates) != 5 or not all(rates):
                raise ValueError(f'Moonshot {api_id} billing row malformed')
            found.append({columns[name]: float(rate.group(1)) for name, rate in zip(header[1:], rates)})
    # Hydration may repeat identical data; disagreement cannot verify a price.
    unique = {json.dumps(row, sort_keys=True) for row in found}
    if len(unique) != 1: raise ValueError(f'Moonshot {api_id} billing row missing or ambiguous')
    return {'id': label.lower(), 'label': label, **json.loads(unique.pop()),
            'contextWindowTokens': 1048576,
            'notes': f'Kimi API model: {api_id}. Flat rates across the context window. Cache writes use a 5-minute TTL by default, or the selected 1-hour TTL; hits refresh that TTL without another write charge. Allocate each input token to uncached input, cache reads or cache writes once. No separate storage rate is published.'}


def particle_plans(source):
    """Verify the reviewed direct model and named rates; never inherit route rules."""
    text = source.replace('\\$', '$').replace('\\_', '_')
    section = re.search(r'^## Prices\s*\n(.*?)(?=^### Flex pricing|\Z)', text, re.S | re.M)
    if not section:
        raise ValueError('Particle pricing section missing')
    headers = None; rows = []
    expected = {'Model', 'Input (uncached)', 'Cached input', 'Output'}
    for line in section.group(1).splitlines():
        if not line.strip().startswith('|'): continue
        cells = [c.strip().strip('`') for c in line.strip().strip('|').split('|')]
        if set(cells) == expected and len(cells) == 4:
            headers = cells
        elif headers and 'particle-1' in cells:
            if len(cells) != 4 or cells[headers.index('Model')] != 'particle-1':
                raise ValueError('Particle pricing row malformed')
            rates = {}
            for column, field in [('Input (uncached)', 'input_mtok'), ('Cached input', 'cached_input_mtok'), ('Output', 'output_mtok')]:
                match = re.fullmatch(r'\$([0-9]+(?:\.[0-9]+)?)', cells[headers.index(column)])
                if not match: raise ValueError('Particle price missing or ambiguous')
                rates[field] = float(match.group(1))
            rows.append(rates)
    if len(rows) != 1:
        raise ValueError('Particle exact model row missing or duplicated')
    # Discount plans are verified independently from the standard rate row.
    clean = re.sub(r'[*`]', '', text)
    if not (re.search(r'\| Off-peak \| 20:30 [–-] 04:00 \|', clean)
            and 'America/New_York, follows DST' in clean
            and '50% of the peak defaults' in clean
            and re.search(r'### Flex pricing.*?effective.*?flex.*?50% off', clean, re.S)):
        raise ValueError('Particle scheduled/Flex discount policy changed')
    explicit = re.search(r'Off-peak defaults are.*?\$([0-9.]+) input / \$([0-9.]+) cached input / \$([0-9.]+) output on.*?particle-1', clean, re.S)
    if not explicit or any(abs(float(value) - rows[0][field] * .5) > 1e-9
            for value, field in zip(explicit.groups(), ['input_mtok', 'cached_input_mtok', 'output_mtok'])):
        raise ValueError('Particle explicit off-peak rates disagree with discount rule')
    notes = ('Particle direct API only; do not apply these rules to a routed quote. '
             'Peak: 04:00–20:30; off-peak: 20:30–04:00 America/New_York (follows DST). '
             'Choose the period for the requests being budgeted; it is selected after routing and locked for each request. '
             'Flex requires an eligible account and effective X-Particle-Service-Tier: flex; requesting it alone is insufficient. '
             'Account-specific overrides may differ. Reasoning is included in output: do not count it twice. '
             'All steering generations, including the original hidden tail, remain billable; usage: null is not zero usage. '
             'Default web search adds $0.0025 per successful search, unchanged by Flex; add tool fees separately. '
             'Cached input is the observed cache-hit portion; no cache-write/storage tariff is published.')
    return [dict(id=id, label=label, **{k:round(v*factor, 8) for k,v in rows[0].items()},
                 contextWindowTokens=1048576, maximumOutputTokens=131072, notes=notes)
            for id,label,factor in [('standard','Direct peak',1), ('off-peak','Direct off-peak',.5),
                                    ('flex','Direct peak · Flex',.5), ('off-peak-flex','Direct off-peak · Flex',.25)]]


def mistral_large4_plan(source):
    """Exact reviewed direct model, named columns, explicitly selected Standard/USD."""
    if not re.search(r'<button\b[^>]*aria-pressed="true"[^>]*>Standard</button>', source):
        raise ValueError('Standard tier not selected')
    if not re.search(r'<button\b[^>]*aria-pressed="true"[^>]*>USD</button>', source):
        raise ValueError('USD currency not selected')
    matches = []
    for table in re.findall(r'<table\b[^>]*>.*?</table>', source, re.I | re.S):
        headers = None
        for row in re.findall(r'<tr\b[^>]*>(.*?)</tr>', table, re.I | re.S):
            cells = [visible_text(re.sub(r'<del\b[^>]*>.*?</del>', '', c, flags=re.I | re.S))
                     for c in re.findall(r'<t[dh]\b[^>]*>(.*?)</t[dh]>', row, re.I | re.S)]
            if len(cells) == 4 and set(cells) == {'Model','Input','Cached input','Output'}:
                headers = cells
            elif headers and len(cells) == 4:
                values = dict(zip(headers, cells))
                if re.fullmatch(r'Mistral Large 4(?:\s*\|\s*↗)?', values['Model']):
                    rates = [re.fullmatch(r'\$\s*([0-9]+(?:\.[0-9]+)?)', values[k])
                             for k in ['Input','Cached input','Output']]
                    if not all(rates): raise ValueError('Ambiguous Mistral rate')
                    matches.append([float(r[1]) for r in rates])
    if len(matches) != 1: raise ValueError('Missing or duplicate exact Mistral row')
    inp, cached, output = matches[0]
    if min(inp,cached,output) <= 0: raise ValueError('Nonpositive Mistral rate')
    return {'id':'standard','label':'Direct Standard','input_mtok':inp,
            'cached_input_mtok':cached,'output_mtok':output,
            'notes':'Mistral direct Standard API in USD only; routed quotes have separate terms. Cached input means observed cache hits. No cache-write or storage rate inferred. Batch, Priority and regional modifiers are not included. Reasoning is billable output: include it once in total output. Tool fees and other charges require separate assumptions.'}

def muse_ember_plans(source):
    """Read the two published direct tariffs for the exact Muse Ember API ID."""
    text = visible_text(source)
    sections = re.findall(
        r'(?:^|\| )Muse Ember \| Model: \| muse-ember-1\.0 \| , in Standard mode only\. (.*?) \| Token pricing notes \|',
        text, re.S)
    if len(sections) != 1:
        raise ValueError('Missing or duplicate Muse Ember Standard pricing section')
    section = sections[0]
    header = ('| Usage | Up to 200K input tokens (per 1M tokens) | '
              'Over 200K input tokens (per 1M tokens) |')
    if header not in section or 'billed at the long-context rates in full' not in section:
        raise ValueError('Muse Ember context billing rule changed')
    table = section.split(header, 1)[1]
    cells = [part.strip() for part in table.strip(' |').split('|')]
    if len(cells) != 9 or set(cells[::3]) != {'Input', 'Cached input', 'Output'}:
        raise ValueError('Muse Ember pricing rows changed')
    rows = {}
    for label, standard, long_context in zip(cells[::3], cells[1::3], cells[2::3]):
        amounts = [re.fullmatch(r'\$([0-9]+(?:\.[0-9]+)?)', rate)
                   for rate in (standard, long_context)]
        if not all(amounts):
            raise ValueError('Ambiguous Muse Ember rate')
        rows[label] = [float(amount[1]) for amount in amounts]
    notes = ('Meta Model API Standard only. Above 200,000 input tokens, the long-context rates apply to the entire request. '
             'Count cached input and any restored conversation history in input tokens. Add tool fees separately.')
    return [
        tier(label, [rows['Input'][i], rows['Cached input'][i], None, rows['Output'][i]],
             **bounds, contextWindowTokens=1048576, maximumOutputTokens=524288, notes=notes)
        for i, (label, bounds) in enumerate([
            ('Standard', {'maximumPromptTokens': 200000}),
            ('Standard long context', {'minimumPromptTokens': 200001}),
        ])
    ]


def qwen4_max_plan(source, region):
    virginia = region == 'Virginia'
    section = qwen_max_region(source, 'United States (Virginia)' if virginia else 'Singapore')
    inp, output = qwen_standard_rates(section, 'qwen4-max', 'Virginia' if virginia else 'International')
    cache_suffix = re.escape(' (Virginia)' if virginia else '')
    tables = re.findall(
        rf'<strong\b[^>]*>qwen4-max — Cache (?:price|unit prices) \(per million tokens\){cache_suffix}</strong>\s*</p>\s*(<table\b[^>]*>.*?</table>)',
        section, re.I | re.S,
    )
    columns = (
        {'Cache write (5m)': 'cache_write_mtok', 'Cache write (1h)': 'cacheWriteHour_mtok',
         'Explicit/implicit cache read': 'cached_input_mtok'},
        {'Cache creation (5m)': 'cache_write_mtok', 'Cache creation (1h)': 'cacheWriteHour_mtok',
         'Explicit/implicit cache hit': 'cached_input_mtok'},
    )
    rows = qwen_table_rows(tables[0]) if len(tables) == 1 else []
    headers = next((fields for fields in columns if rows and set(rows[0]) == fields.keys()), None)
    if headers is None or len(rows) != 2 or len(rows[0]) != 3 or len(rows[1]) != 3:
        raise ValueError(f'Missing or ambiguous Qwen4-Max {region} cache tariff')
    rates = {headers[header]: qwen_usd(value, header) for header, value in zip(*rows)}
    return {
        'id': 'standard-virginia' if virginia else 'standard', 'label': f'Direct Standard ({region})',
        'input_mtok': inp, 'output_mtok': output,
        **rates,
        'contextWindowTokens': 1000000,
        **({} if virginia else {'maximumOutputTokens': 262144}),
        'notes': (('Virginia deployment. ' if virginia else
                   'International deployment in Singapore. Non-thinking responses are limited to 131,072 output tokens. ')
                  + 'Output includes thinking. Cache reads apply to both '
                  'implicit and explicit hits. Write rates apply to explicit caching for the selected lifetime.'),
    }


def openai_billing_rates(cells, prefix):
    rates = {
        'input_mtok': openai_rate(cells, prefix+'input'),
        'output_mtok': openai_rate(cells, prefix+'output'),
    }
    for column, field in [('cached input', 'cached_input_mtok'),
                          ('cache writes', 'cache_write_mtok'),
                          ('30m write', 'cacheWrite30Minute_mtok'),
                          ('12h write', 'cacheWrite12Hour_mtok')]:
        if prefix+column in cells and cells[prefix+column] != '-':
            rates[field] = openai_rate(cells, prefix+column)
    return rates


def openai_ultrafast_schedule(source, names):
    switch = re.search(
        r'For GPT[-‑]6\.2 Astra and GPT[-‑]6\.2 Sol, Ultrafast costs 3 times the Standard rate through '
        r'([A-Za-z]+ \d{1,2}, \d{4}), and 6 times the Standard rate starting '
        r'([A-Za-z]+ \d{1,2}, \d{4}) \(Pacific time\)\.', source,
    )
    if not switch:
        return None
    last_day, first_day = (datetime.strptime(day, '%B %d, %Y') for day in switch.groups())
    if first_day - last_day != timedelta(days=1):
        raise ValueError('OpenAI Ultrafast promotion and list dates do not align')
    effective = first_day.replace(tzinfo=ZoneInfo('America/Los_Angeles')).astimezone(timezone.utc)
    promo = openai_price_rows(source, 'Ultrafast promotion', names)
    list_rates = openai_price_rows(source, 'Ultrafast list', names)
    if set(promo) != names or set(list_rates) != names:
        raise ValueError('OpenAI Ultrafast promotion or list rate missing')
    return promo, list_rates, effective.strftime('%Y-%m-%dT%H:%M:%SZ'), first_day.date().isoformat()


def openai_billing_plans(source, models):
    names = {model['key'].split('/', 1)[1] for model in models}
    sections = {mode: openai_price_rows(source, mode, names) for mode in ['Standard', 'Batch']}
    gpt62 = names & OPENAI_GPT62_IDS
    terra = names & {'gpt-6.1-terra'}
    if terra:
        flex = re.search(r'^#### Flex\s*\n(?P<body>.*?)(?=^#### |^### |\Z)', source, re.S | re.M)
        if re.search(r'^### Flex pricing data\s*$', source, re.M):
            sections['Flex'] = openai_price_rows(source, 'Flex', terra)
        elif flex:
            sections['Flex'] = openai_price_rows('### Flex pricing data\n'+flex.group('body'), 'Flex', terra)
    if gpt62 | terra and re.search(r'^### Fast pricing data\s*$', source, re.M):
        sections['Fast'] = openai_price_rows(source, 'Fast', gpt62 | terra)
    ultrafast = openai_ultrafast_schedule(source, gpt62) if gpt62 else None
    if ultrafast:
        sections['Ultrafast'] = ultrafast[0]

    result = {}
    for model in models:
        name = model['key'].split('/', 1)[1]
        plans = []
        for mode, rows in sections.items():
            cells = rows.get(name)
            if cells is None:
                continue
            # Qualified legacy rows have different naming and need separate review.
            for prefix, label in [('Short context ', mode), ('Long context ', mode+' long context')]:
                if prefix+'input' not in cells:
                    continue
                plan = {'id': label.lower().replace(' ', '-'), 'label': label,
                        **openai_billing_rates(cells, prefix)}
                notes = []
                if 'cacheWrite30Minute_mtok' in plan or 'cacheWrite12Hour_mtok' in plan:
                    notes.append('Cache writes have separate 30-minute and 12-hour rates. Select the retention duration used by your requests.')
                if name in gpt62 | terra:
                    plan.update(contextWindowTokens=1050000, maximumOutputTokens=128000)
                    if prefix == 'Short context ':
                        plan['maximumPromptTokens'] = 272000
                    else:
                        plan['minimumPromptTokens'] = 272001
                    notes.append('Above 272,000 input tokens the long-context rates apply to the entire request.')
                    notes.append('Regional processing adds 10% where available. Tool fees are additional. Check serving-mode availability for your account.')
                    if name in terra:
                        notes.append('Tool calling requires the Responses API.')
                if mode == 'Ultrafast':
                    _, list_rates, effective, local_date = ultrafast
                    plan['scheduledRates'] = [{'effectiveFrom': effective, **openai_billing_rates(list_rates[name], prefix)}]
                    notes.append(f'Ultrafast costs three times Standard before {local_date} and six times Standard from that date, Pacific time.')
                if notes:
                    plan['notes'] = ' '.join(notes)
                plans.append(plan)
        if plans:
            result[model['key']] = plans
    return result


ERGO_URL = 'https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0.html'
GLM54_URL = 'https://docs.z.ai/guides/overview/pricing.md'


def direct_usd(cell):
    match = re.fullmatch(r'\$([0-9]+(?:\.[0-9]+)?)', cell.removeprefix(chr(92)))
    if not match:
        raise ValueError(f'Expected a single USD price: {cell}')
    return float(match[1])


def ergo_plans(source):
    header = ['Inference option', 'Input', 'Output', 'Cache read', 'Cache write (TTL 30 mins)']
    if 'on-demand prices per 1 million tokens' not in source or 'amazon.ergo-1.0' not in source:
        raise ValueError('Missing Ergo model or pricing unit')
    tables = [qwen_table_rows(t) for t in re.findall(r'<table\b[^>]*>(.*?)</table>', source, re.I | re.S)]
    matches = [rows for rows in tables if rows and rows[0] == header]
    if len(matches) != 1:
        raise ValueError('Missing or ambiguous Bedrock pricing table')
    plans = []
    for region, plan_id, prefix in [('Global', 'standard', 'global'), ('US', 'us-standard', 'us')]:
        rows = [r for r in matches[0][1:] if r and r[0] == f'{region} CRIS (Standard tier)']
        if len(rows) != 1 or len(rows[0]) != len(header):
            raise ValueError(f'Missing or ambiguous {region} Bedrock rates')
        inp, out, hit, write = map(direct_usd, rows[0][1:])
        plans.append({'id': plan_id, 'label': f'Bedrock {region} cross-region Standard', 'input_mtok': inp,
                      'output_mtok': out, 'cached_input_mtok': hit, 'cacheWrite30Minute_mtok': write,
                      'notes': f'Inference profile {prefix}.amazon.ergo-1.0. Cache writes have a 30-minute lifetime.'})
    return plans


def glm54_plans(source):
    if 'All prices are in USD' not in source:
        raise ValueError('Missing Z.ai currency')
    section = source.partition('### Latest Models')[2].split('### ', 1)[0]
    header = ['Model', 'Input', 'Cached Input', 'Cached Input Storage', 'Output']
    rows = [[c.strip() for c in line.strip().strip('|').split('|')]
            for line in section.splitlines() if line.startswith('|')]
    matches = [r for r in rows if r[0] == 'GLM-5.4']
    if ('Prices per 1M tokens' not in section or not rows or rows[0] != header or len(matches) != 1
            or len(matches[0]) != len(header) or matches[0][3] != 'Limited-time Free'):
        raise ValueError('GLM-5.4 pricing table or cache terms changed')
    _, inp, hit, _, out = matches[0]
    return [{'id': 'standard', 'label': 'Z.ai Standard', 'input_mtok': direct_usd(inp),
             'cached_input_mtok': direct_usd(hit), 'output_mtok': direct_usd(out),
             'cache_storage_mtok_hour': 0, 'notes': 'Z.ai lists cache storage as free for a limited time.'}]


def parse_billing(provider, source, models):
    result = {}
    if provider == 'meta':
        if any(m['key'] == META_EMBER_KEY for m in models):
            result[META_EMBER_KEY] = muse_ember_plans(source)
    elif provider == 'mistralai':
        if any(m['key'] == 'mistralai/mistral-large-4' for m in models):
            result['mistralai/mistral-large-4'] = [mistral_large4_plan(source)]
    elif provider == 'qwen':
        if any(m['key'] == QWEN4_MAX for m in models):
            result[QWEN4_MAX] = [qwen4_max_plan(source, region) for region in ('Singapore', 'Virginia')]
    elif provider == 'particle-ai':
        if any(m['key'] == 'particle-ai/particle-1' for m in models):
            result['particle-ai/particle-1'] = particle_plans(source)
    elif provider == 'moonshotai':
        for model in models:
            name = model['key'].split('/', 1)[1]
            if name not in {'kimi-k3', 'kimi-k3.1-pro'}: continue
            try: standard = moonshot_plan(source, name)
            except ValueError: continue
            plans = [standard]
            if name == 'kimi-k3.1-pro':
                try: plans.append(moonshot_plan(source, 'kimi-k3.1-pro-highspeed', 'Highspeed'))
                except ValueError: pass
            result[model['key']] = plans
    elif provider == 'openai':
        result = openai_billing_plans(source, models)
    elif provider == 'anthropic':
        text = visible_text(source); start = text.find('The following table shows pricing for all Claude models:')
        boundaries = [text.find(label, start) for label in ['Cloud platform pricing', 'Feature-specific pricing', 'Fast mode pricing', 'Batch processing']]
        end = min((position for position in boundaries if position >= 0), default=-1)
        if start < 0 or end < 0: raise ValueError('Claude pricing table missing')
        table = text[start:end]
        header = table.split(' | Claude ', 1)[0]
        reordered = bool(re.search(r'Name\s*\|\s*Input\s*\|\s*Output\s*\|\s*5m writes\s*\|\s*1h writes\s*\|\s*Hits and refreshes', header))
        if not reordered and not re.search(r'Base input tokens\s*\|\s*5m cache writes\s*\|\s*1h cache writes\s*\|\s*Cache hits and refreshes\s*\|\s*Output tokens', header):
            raise ValueError('Claude billing columns changed')
        for model in models:
            display = model['display']; pattern = rf'\|\s*{re.escape(display)}(?:\s*\([^|]*\))?\s*\|'
            matches = list(re.finditer(pattern, table)); plans = []
            for m in matches:
                nextrow = table.find(' | Claude ', m.end()); segment = table[m.start():nextrow if nextrow>=0 else len(table)]
                vals = [float(v) for v in _money_values(segment)]
                blocks = [(vals, segment)] if len(vals) == 5 else []
                # The current table puts both Haiku tariffs in one named row.
                if model['key'] == 'anthropic/claude-haiku-5.5' and len(vals) == 10:
                    money = list(re.finditer(r'\$\s*[0-9]+(?:\.[0-9]+)?\s*(?:\|\s*)*/\s*(?:\|\s*)*MTok', segment, re.I))
                    boundary = money[5].start()
                    blocks = [(vals[:5], segment[:boundary]), (vals[5:], segment[boundary:])]
                for values, block in blocks:
                    short = 'up to 100,000 tokens' in block
                    long = 'over 100,000 tokens' in block
                    if short and long: continue
                    if model['key'] == 'anthropic/claude-haiku-5.5' and not (short or long): continue
                    name = 'Standard long context' if long else 'Standard'
                    inp, output, write, hour, hit = values if reordered else [values[0], values[4], values[1], values[2], values[3]]
                    p = tier(name, [inp, hit, write, output], cacheWriteHour_mtok=hour)
                    if p:
                        if long: p['minimumPromptTokens'] = 100001
                        elif short: p['maximumPromptTokens'] = 100000
                        plans.append(p)
            if len({p['id'] for p in plans}) != len(plans): plans = []
            plans.sort(key=lambda p: p['id'] != 'standard')
            # Batch plus cache is supported by Claude; multipliers stack.
            if (plans and re.search(r'50(?:%| percent) discount on both input and output tokens', text)
                    and 'Prompt caching and batch processing discounts apply' in text):
                for p in list(plans):
                    b = dict(p); b['id'] = p['id'].replace('standard','batch'); b['label'] = p['label'].replace('Standard','Batch')
                    for f in ['input_mtok','output_mtok','cached_input_mtok','cache_write_mtok','cacheWriteHour_mtok']:
                        if f in b: b[f] *= .5
                    plans.append(b)
            # Fast is a serving option, never a successor or a discounted Batch
            # variant. Only this explicitly reviewed model is eligible.
            if model['key'] in {'anthropic/claude-opus-5.5', 'anthropic/claude-fable-5.2'} and plans:
                fast = claude_fast_plan(text, plans[0], display)
                if fast: plans.append(fast)
            if plans: result[model['key']] = plans
    elif provider == 'google':
        text = visible_text(source)
        for model in models:
            name = model['key'].split('/',1)[1]; display = model['display']
            modes = google_markdown_modes(source, name)
            if modes:
                # Adapt the current named paid column to the existing billing
                # readers without mixing free-tier cells or adjacent models.
                segment = ' | '.join(
                    [''] + [part for mode, rows in modes.items()
                            for part in [mode, *(f'{label} | {value}' for label, value in rows.items())]]
                )
            else:
                m = re.search(rf'{re.escape(display)}\s*\|\s*{re.escape(name)}\b', text)
                if not m:
                    continue
                segment = text[m.start():m.start()+9000]
                offset = m.end() - m.start()
                end = re.search(r'\| (?:Gemini [^|]+|Gemma [^|]+|Imagen [^|]+) \| (?:gemini|gemma|imagen)-[^\s|]+ \|', segment[offset:])
                if end:
                    segment = segment[:end.start()+offset]
            if model['key'] in GOOGLE_REVIEWED_BILLING_MODELS:
                try:
                    result[model['key']] = google_scheduled_billing(segment, model['key'] in GOOGLE_IMPLICIT_CACHE_MODELS)
                except ValueError:
                    if len(models) == 1:
                        raise
                continue
            plans=[]
            for mode in ['Standard','Batch']:
                m = re.search(rf'\| {mode} \|(?P<body>.*?)(?=\| (?:Batch|Flex|Priority|Gemini [\d]) \||\Z)',segment,re.S)
                if not m: continue
                body=m.group('body')
                inp=re.search(r'Input price(.*?)Output price',body,re.S)
                output=re.search(r'Output price(?: \(including thinking tokens\))?(.*?)(?:Context caching price|Grounding|Used to improve)',body,re.S)
                cache=re.search(r'Context caching price(.*?)(?:Grounding|Used to improve)',body,re.S)
                if not inp or not output: continue
                iv=prices(re.findall(r'\$[0-9.]+',inp.group(1)));ov=prices(re.findall(r'\$[0-9.]+',output.group(1)))
                cv=prices(re.findall(r'\$[0-9.]+',cache.group(1))) if cache else []
                # Multimodal or future-effective rows need a dedicated parser.
                if len(iv) not in (1,2) or len(ov)!=len(iv) or re.search(r'audio|starting',inp.group(1)+output.group(1),re.I): continue
                for i in range(len(iv)):
                    p=tier(mode+(' long context' if i else ''),[iv[i],cv[i] if len(cv)>i else None,None,ov[i]])
                    if p:
                        if len(iv)==2:
                            if '200k' not in body: continue
                            p['minimumPromptTokens']=200001 if i else 0
                            if not i:p['maximumPromptTokens']=200000
                        storage=re.search(r'\$([0-9.]+) / 1,000,000 tokens per hour',cache.group(1) if cache else '')
                        if storage:p['cache_storage_mtok_hour']=float(storage.group(1))
                        plans.append(p)
            if plans:result[model['key']]=plans
    return result

def collect(root=ROOT, now=None):
    current=now or datetime.now(timezone.utc); stamp=current.strftime('%Y-%m-%dT%H:%M:%SZ')
    state=root/'collector/state'; target=root/'data/decisions.json'; cachefile=state/'decisions-cache.json'
    prices_feed=json.loads((root/'data/prices.json').read_text()); models=prices_feed['models']
    cache=json.loads(cachefile.read_text()) if cachefile.exists() else {'weights':{},'billing':{}}
    old=json.loads(target.read_text()) if target.exists() else None
    def age(record):
        try:return current-datetime.fromisoformat(record['verifiedAt'].replace('Z','+00:00'))
        except (KeyError,ValueError):return timedelta(days=999)
    repositories=sorted({m['huggingFaceId'] for m in models if isinstance(m.get('huggingFaceId'),str) and re.fullmatch(r'[\w.-]+/[\w.-]+',m['huggingFaceId'])})
    def get_weights(repo):
        previous=cache['weights'].get(repo)
        review = WEIGHTS_REVIEWS.get(repo)
        needs_review = bool(review and review.get('licenseSha256') and
                            (previous or {}).get('reviewedLicenseSha256') != review['licenseSha256'])
        if previous and previous.get('metadataSchema') == WEIGHTS_SCHEMA and age(previous)<timedelta(days=1) and not needs_review:return repo,previous
        try:
            request=urllib.request.Request('https://huggingface.co/api/models/'+repo,headers={'User-Agent':'MarginalToken/1.0'})
            with urllib.request.urlopen(request,timeout=12) as r:payload=json.loads(r.read(4*1024*1024))
            license_bytes = None
            review = WEIGHTS_REVIEWS.get(repo)
            filename = license_file(repo, payload)
            revision = payload.get('sha', '')
            if review and review.get('licenseSha256') and filename == review['licenseFile'] and re.fullmatch(r'[0-9a-f]{40}', revision):
                request = urllib.request.Request(f'https://huggingface.co/{repo}/raw/{revision}/{quote(filename, safe="/")}', headers={'User-Agent':'MarginalToken/1.0'})
                with urllib.request.urlopen(request,timeout=12) as r:license_bytes=r.read(256*1024)
            return repo,weights_record(repo,payload,stamp,license_bytes)
        except Exception:
            if previous:return repo,{**previous,'status':'stale' if age(previous)>timedelta(days=7) else 'last_good'}
            return repo,None
    with ThreadPoolExecutor(max_workers=8) as pool:
        weights={r:v for r,v in pool.map(get_weights,repositories) if v}
    cache['weights']=weights
    billing={}
    for provider in ['anthropic','openai','google']:
        previous=cache['billing'].get(provider)
        # A newly reviewed model or parser revision must not wait out a cache
        # containing no billing record for it.
        required_google = GOOGLE_REVIEWED_BILLING_MODELS & {m['key'] for m in models}
        needs_google = provider == 'google' and bool(required_google) and (
            (previous or {}).get('parserSchema') != GOOGLE_BILLING_SCHEMA
            or bool(required_google - set((previous or {}).get('plans', {}))))
        claude_fast_models = {'anthropic/claude-opus-5.5', 'anthropic/claude-fable-5.2'}
        required_fast = claude_fast_models & {m['key'] for m in models}
        cached_plans = (previous or {}).get('plans', {})
        required_claude = {m['key'] for m in models if m['provider'] == 'anthropic' and m.get('source') == 'firstparty'}
        needs_claude = provider == 'anthropic' and bool(required_claude or required_fast) and (
            bool(required_claude - set(cached_plans))
            or (previous or {}).get('parserSchema') != ANTHROPIC_BILLING_SCHEMA
            or any(not any(p['id'] == 'fast' for p in cached_plans.get(key, [])) for key in required_fast))
        required_openai = {m['key'] for m in models if m['provider'] == 'openai' and m.get('source') == 'firstparty'}
        needs_openai = provider == 'openai' and ((previous or {}).get('parserSchema') != OPENAI_BILLING_SCHEMA
                          or bool(required_openai - set((previous or {}).get('plans', {}))))
        if previous and age(previous)<timedelta(hours=24) and not needs_google and not needs_claude and not needs_openai:entry=previous
        else:
            try:
                source=fetch_source(PROVIDER_URLS[provider]).text
                entries=parse_billing(provider,source,[m for m in models if m['provider']==provider])
                if not entries:raise ValueError('No billing plans parsed')
                entry={'plans':entries,'sourceUrl':PROVIDER_PUBLIC_URLS.get(provider,PROVIDER_URLS[provider]),'verifiedAt':stamp,'status':'fresh'}
                if provider == 'anthropic':entry['parserSchema'] = ANTHROPIC_BILLING_SCHEMA
                if provider == 'openai':entry['parserSchema'] = OPENAI_BILLING_SCHEMA
                if provider == 'google':entry['parserSchema'] = GOOGLE_BILLING_SCHEMA
            except Exception:
                entry={**previous,'status':'stale' if age(previous)>timedelta(days=7) else 'last_good'} if previous else None
        if entry:
            if provider == 'google':
                retained = dict((previous or {}).get('retainedPlans', {}))
                if previous and previous.get('verifiedAt') != entry.get('verifiedAt'):
                    retained.update({
                        key: {'plans': plans, 'sourceUrl': previous['sourceUrl'], 'verifiedAt': previous['verifiedAt']}
                        for key, plans in previous['plans'].items() if key not in entry['plans']
                    })
                retained = {key: record for key, record in retained.items() if key not in entry['plans']}
                entry['retainedPlans'] = retained
                for key, record in retained.items():
                    billing[key] = {**record, 'status': 'stale' if age(record) > timedelta(days=7) else 'last_good'}
            cache['billing'][provider]=entry
            for key,plans in entry['plans'].items():billing[key]={'plans':plans,**{k:entry[k] for k in ['sourceUrl','verifiedAt','status']}}
    # Moonshot's new billing adapter retains freshness independently per model.
    wanted = [m for m in models if m['key'] in {'moonshotai/kimi-k3', 'moonshotai/kimi-k3.1-pro'}]
    if wanted:
        previous = cache['billing'].get('moonshotai', {})
        entries = previous.get('models', {}) if previous.get('parserSchema') == MOONSHOT_BILLING_SCHEMA else {}
        due = [m for m in wanted if m['key'] not in entries or age(entries[m['key']]) >= timedelta(hours=24)]
        if due:
            # Mintlify's negotiated Markdown omits this custom DocTable.
            # Its HTML response includes the actual named columns and rates.
            try: parsed = parse_billing('moonshotai', fetch_source(MOONSHOT_BILLING_URL, accept='text/html').text or '', due)
            except Exception: parsed = {}
            for model in due:
                key = model['key']
                if key in parsed:
                    entries[key] = {'plans': parsed[key], 'sourceUrl': MOONSHOT_BILLING_URL,
                                    'verifiedAt': stamp, 'status': 'fresh'}
                elif key in entries:
                    entries[key] = {**entries[key], 'status': 'stale' if age(entries[key]) > timedelta(days=7) else 'last_good'}
        cache['billing']['moonshotai'] = {'parserSchema': MOONSHOT_BILLING_SCHEMA, 'models': entries}
        billing.update({m['key']: entries[m['key']] for m in wanted if m['key'] in entries})
    model_keys = {model['key'] for model in models}
    for key, url, accept, parser, schema in (
        ('amazon/ergo-1.0', ERGO_URL, 'text/html', ergo_plans, 1),
        ('z-ai/glm-5.4', GLM54_URL, 'text/markdown', glm54_plans, 1),
        ('particle-ai/particle-1', PARTICLE_BILLING_URL, None, particle_plans, PARTICLE_BILLING_SCHEMA),
    ):
        if key not in model_keys:
            continue
        provider = key.split('/', 1)[0]
        previous = cache['billing'].get(provider)
        entry = previous
        if not previous or previous.get('parserSchema') != schema or age(previous) >= timedelta(hours=24):
            try:
                response = fetch_source(url, accept=accept) if accept else fetch_source(url)
                entry = {'plans': parser(response.text or ''), 'sourceUrl': url, 'verifiedAt': stamp,
                         'status': 'fresh', 'parserSchema': schema}
            except Exception:
                if previous:
                    entry = {**previous, 'status': 'stale' if age(previous) > timedelta(days=7) else 'last_good'}
        if entry:
            cache['billing'][provider] = entry
            billing[key] = {k: v for k, v in entry.items() if k != 'parserSchema'}
    if any(m['key'] == META_EMBER_KEY for m in models):
        previous = cache['billing'].get('meta')
        if previous and previous.get('parserSchema') == META_BILLING_SCHEMA and age(previous) < timedelta(hours=24):
            entry = previous
        else:
            try:
                source = fetch_source(META_BILLING_URL, accept='text/html').text or ''
                plans = parse_billing('meta', source, models)[META_EMBER_KEY]
                entry = {'plans': plans, 'sourceUrl': META_BILLING_URL,
                         'verifiedAt': stamp, 'status': 'fresh', 'parserSchema': META_BILLING_SCHEMA}
            except Exception:
                entry = {**previous, 'status': 'stale' if age(previous) > timedelta(days=7) else 'last_good'} if previous else None
        if entry:
            cache['billing']['meta'] = entry
            billing[META_EMBER_KEY] = {k: v for k, v in entry.items() if k != 'parserSchema'}
    mistral_key = 'mistralai/mistral-large-4'
    if any(m['key'] == mistral_key for m in models):
        previous = cache['billing'].get('mistralai')
        if previous and previous.get('parserSchema') == MISTRAL_BILLING_SCHEMA and age(previous) < timedelta(hours=24):
            entry = previous
        else:
            try:
                parsed = parse_billing('mistralai', fetch_source(MISTRAL_BILLING_URL, accept='text/html').text or '', [{'key':mistral_key}])
                entry = {'plans':parsed[mistral_key], 'sourceUrl':MISTRAL_BILLING_URL,
                         'verifiedAt':stamp, 'status':'fresh', 'parserSchema':MISTRAL_BILLING_SCHEMA}
            except Exception:
                entry = {**previous,'status':'stale' if age(previous)>timedelta(days=7) else 'last_good'} if previous else None
        if entry:
            cache['billing']['mistralai'] = entry
            billing[mistral_key] = {k:v for k,v in entry.items() if k != 'parserSchema'}
    if any(m['key'] == QWEN4_MAX for m in models):
        previous = cache['billing'].get('qwen')
        if previous and previous.get('parserSchema') == QWEN_BILLING_SCHEMA and age(previous) < timedelta(hours=24):
            entry = previous
        else:
            try:
                source = fetch_source(QWEN_PRICING_URL, accept='text/html').text or ''
                plans = parse_billing('qwen', source, models)[QWEN4_MAX]
                entry = {'plans': plans, 'sourceUrl': QWEN_PRICING_URL,
                         'verifiedAt': stamp, 'status': 'fresh', 'parserSchema': QWEN_BILLING_SCHEMA}
            except Exception:
                entry = {**previous, 'status': 'stale' if age(previous) > timedelta(days=7) else 'last_good'} if previous else None
        if entry:
            cache['billing']['qwen'] = entry
            billing[QWEN4_MAX] = {k: v for k, v in entry.items() if k != 'parserSchema'}
    records=[]
    for m in models:
        row={'key':m['key']}
        if m.get('huggingFaceId') in weights:row['weights']=weights[m['huggingFaceId']]
        if m['key'] in billing:row['billing']=billing[m['key']]
        if len(row)>1:records.append(row)
    feed={'version':1,'generatedAt':stamp,'asOf':current.strftime('%Y-%m-%d'),'models':records}
    atomic_write_json(cachefile,cache)
    if not old or old.get('models')!=records:
        atomic_write_json(target,feed);atomic_write_text(state/'publish-pending',stamp+'\n')
    print(f'Decision details: {sum("weights" in r for r in records)} weights records, {len(billing)} billing records')
if __name__=='__main__':collect()
