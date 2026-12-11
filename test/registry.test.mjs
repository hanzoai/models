import test from 'node:test'
import assert from 'node:assert/strict'
import {
  AVAILABILITY_MODES,
  CANONICAL_FAMILIES,
  HISTORICAL_ZEN6_IDS,
  PICKER_GROUPS,
  zenCatalog,
  zenFamilies,
  buildZenModels,
  filterPickerModels,
  resolveZenModel,
} from '../src/sync.mjs'

const CANONICAL_GATEWAY_IDS = [
  'enso',
  'kai',
  'zen7',
  'zen7-coder',
  'zen7-cyber',
  'zen6-nano-2b',
  'zen6-nano-4b',
  'zen6-nano-9b',
  'zen6-nano',
  'zen3-embedding',
  'zen3-reranker',
  'zen3-vl',
  'zen3-audio',
  'zen3-tts',
  'zen3-guard',
  'zen3-omni',
]

test('canonical picker groups match required taxonomy in order', () => {
  assert.deepEqual(
    PICKER_GROUPS.map(g => g.id),
    ['intelligence', 'zen-flagship', 'zen-edge', 'specialists'],
  )
  assert.equal(PICKER_GROUPS[0].label, 'Intelligence')
  assert.equal(PICKER_GROUPS[1].label, 'Zen · Flagship (35B-A3B)')
  assert.equal(PICKER_GROUPS[2].label, 'Zen · Edge')
  assert.equal(PICKER_GROUPS[3].label, 'Specialists')
})

test('every catalog entry declares a valid availability mode', () => {
  const valid = new Set(AVAILABILITY_MODES)
  assert.deepEqual([...valid], ['downloadable', 'local', 'remote'])
  for (const [id, meta] of Object.entries(zenCatalog)) {
    assert.ok(
      valid.has(meta.availability),
      `model ${id} must declare valid availability (got ${meta.availability})`,
    )
  }
})

test('Intelligence, Zen Flagship (35B-A3B), Zen Edge, and Specialists are properly populated', () => {
  const built = buildZenModels(CANONICAL_GATEWAY_IDS)
  const picker = filterPickerModels(built)

  const byGroup = groupId => picker.filter(m => m.pickerGroup === groupId).map(m => m.id)

  assert.deepEqual(byGroup('intelligence'), ['enso', 'kai'])
  assert.deepEqual(byGroup('zen-flagship'), ['zen7', 'zen7-coder', 'zen7-cyber'])
  assert.deepEqual(byGroup('zen-edge'), ['zen6-nano-2b', 'zen6-nano-4b', 'zen6-nano-9b', 'zen6-nano'])

  // Flagship 35B-A3B specs
  for (const id of ['zen7', 'zen7-coder', 'zen7-cyber']) {
    const model = resolveZenModel(built, id)
    assert.ok(model, `${id} must resolve`)
    assert.equal(model.specs.arch, 'MoE 35B-A3B')
    assert.equal(model.availability, 'remote')
    assert.equal(model.hiddenInPicker, false)
  }

  // Zen 6 Nano edge HF repos & downloadable availability
  for (const id of ['zen6-nano-2b', 'zen6-nano-4b', 'zen6-nano-9b', 'zen6-nano']) {
    const model = resolveZenModel(built, id)
    assert.ok(model, `${id} must resolve`)
    assert.equal(model.availability, 'downloadable')
    assert.match(model.hfRepo, /^zenlm\/zen6-nano-(2b|4b|9b)$/)
    assert.match(model.hfMirror, /^hanzoai\/zen6-nano-(2b|4b|9b)$/)
    assert.equal(model.hiddenInPicker, false)
  }

  // Specialists cover all 6 required kinds
  const specialistKinds = new Set(
    picker.filter(m => m.pickerGroup === 'specialists').map(m => m.specialistKind),
  )
  for (const kind of ['embedding', 'reranking', 'vision', 'speech', 'guard', 'multimodal']) {
    assert.ok(specialistKinds.has(kind), `specialists must include ${kind}`)
  }
})

test('historical Zen 6 flagship IDs stay resolvable without silent weight substitution and stay hidden from default pickers', () => {
  // Even when gateway only advertises Zen 7 + Zen 6 Nano, historical Zen 6 flagships remain resolvable
  const built = buildZenModels(CANONICAL_GATEWAY_IDS)
  const pickerVisible = filterPickerModels(built)
  const pickerIds = new Set(pickerVisible.map(m => m.id))

  for (const id of HISTORICAL_ZEN6_IDS) {
    // Hidden in default picker
    assert.equal(pickerIds.has(id), false, `${id} must be hidden from default picker`)

    // Resolvable for pinned API callers
    const resolved = resolveZenModel(built, id)
    assert.ok(resolved, `pinned historical ID ${id} must remain resolvable`)
    assert.equal(resolved.id, id, `must never silently substitute ${id} with another model ID`)
    assert.equal(resolved.deprecated, true, `${id} must be marked deprecated`)
    assert.equal(resolved.hiddenInPicker, true, `${id} must be marked hiddenInPicker`)
    assert.equal(resolved.generation, 'zen6', `${id} must retain zen6 generation`)
    assert.ok(
      resolved.hfRepo && resolved.hfRepo.startsWith('zenlm/zen6'),
      `${id} must point to its own historical Zen 6 HF repo, never Zen 7 weights (got ${resolved.hfRepo})`,
    )
    assert.doesNotMatch(resolved.hfRepo, /zen7/i, `${id} must never point to Zen 7 weights`)
  }

  // Explicit includeHidden=true surfaces historical IDs
  const allIncludingHidden = filterPickerModels(built, { includeHidden: true })
  const allIds = new Set(allIncludingHidden.map(m => m.id))
  for (const id of HISTORICAL_ZEN6_IDS) {
    assert.equal(allIds.has(id), true, `includeHidden=true must include ${id}`)
  }
})

test('filterPickerModels separates availability modes and picker groups cleanly', () => {
  const built = buildZenModels(CANONICAL_GATEWAY_IDS)

  const downloadable = filterPickerModels(built, { availability: 'downloadable' })
  assert.ok(downloadable.length >= 4)
  assert.ok(downloadable.every(m => m.availability === 'downloadable'))
  assert.ok(downloadable.every(m => m.id.startsWith('zen6-nano')))

  const remoteFlagship = filterPickerModels(built, { availability: 'remote', pickerGroup: 'zen-flagship' })
  assert.deepEqual(remoteFlagship.map(m => m.id), ['zen7', 'zen7-coder', 'zen7-cyber'])
})

test('zenFamilies leads with canonical picker families', () => {
  const topFour = zenFamilies.slice(0, 4).map(f => f.id)
  assert.deepEqual(topFour, ['intelligence', 'zen-flagship', 'zen-edge', 'specialists'])
})

test('every built model records architecture, revision, checksum, hfRepo, license, capabilities, contextLength, backendCompatibility, and availability', () => {
  const built = buildZenModels(CANONICAL_GATEWAY_IDS)
  const validAvail = new Set(AVAILABILITY_MODES)
  for (const m of built) {
    assert.equal(typeof m.architecture, 'string', `${m.id} must have architecture`)
    assert.ok(m.architecture.length > 0, `${m.id} architecture must be non-empty`)
    assert.equal(typeof m.revision, 'string', `${m.id} must have revision`)
    assert.ok('checksum' in m, `${m.id} must expose checksum key`)
    assert.ok('hfRepo' in m, `${m.id} must expose hfRepo key`)
    assert.equal(typeof m.license, 'string', `${m.id} must have license`)
    assert.ok(Array.isArray(m.capabilities) && m.capabilities.length > 0, `${m.id} must have capabilities`)
    assert.ok('contextLength' in m, `${m.id} must expose contextLength key`)
    assert.ok(Array.isArray(m.backendCompatibility) && m.backendCompatibility.length > 0, `${m.id} must have backendCompatibility`)
    assert.ok(validAvail.has(m.availability), `${m.id} must have valid availability`)
  }
})

test('canonical families are ordered alphabetically: Enso, Kai, Zen', () => {
  assert.deepEqual(CANONICAL_FAMILIES.map(f => f.name), ['Enso', 'Kai', 'Zen'])
  const built = buildZenModels(CANONICAL_GATEWAY_IDS)
  const picker = filterPickerModels(built)
  const seenFamilies = [...new Set(picker.map(m => m.family))]
  assert.deepEqual(seenFamilies, ['enso', 'kai', 'zen'])
})
