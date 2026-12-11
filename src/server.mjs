/**
 * models.hanzo.ai — Model Registry API
 *
 * DISCOVERY: What models are available right now?
 * Orthogonal to pricing.hanzo.ai (what does it cost?).
 *
 * Sources (all live, no static imports):
 *   - Zen models: api.hanzo.ai/v1/models (zen-gateway)
 *   - Third-party: OpenRouter /api/v1/models
 *
 * Syncs every hour. CF caches at edge (1h TTL, ETag for revalidation).
 */

import express from 'express'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { runSync, filterPickerModels, resolveZenModel, PICKER_GROUPS } from './sync.mjs'

const PORT = process.env.PORT || 8080
const DATA_FILE = new URL('../data/models.json', import.meta.url).pathname
const SYNC_INTERVAL_MS = 1 * 60 * 60 * 1000 // 1 hour — AI moves fast

const app = express()
app.use(express.json())

// CORS
app.use((req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*')
  res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  if (req.method === 'OPTIONS') return res.sendStatus(204)
  next()
})

// Cache headers — model definitions change infrequently
app.use('/v1', (req, res, next) => {
  if (data) {
    res.set('ETag', `"${data.updated}"`)
    if (req.headers['if-none-match'] === `"${data.updated}"`) {
      return res.sendStatus(304)
    }
  }
  res.set('Cache-Control', 'public, max-age=3600, s-maxage=3600')
  next()
})

let data = null
let lastSync = null
let syncInProgress = false

async function loadData() {
  if (!existsSync(DATA_FILE)) return null
  try {
    const raw = await readFile(DATA_FILE, 'utf-8')
    return JSON.parse(raw)
  } catch (err) {
    console.warn('[models] Could not parse cached data file:', err.message)
    return null
  }
}

async function sync() {
  if (syncInProgress) return
  syncInProgress = true
  try {
    data = await runSync(data)
    lastSync = new Date().toISOString()
    console.log(`[sync] OK — ${data.summary.zenModels} zen, ${data.summary.thirdPartyModels} third-party`)
  } catch (err) {
    console.error('[sync] FAILED:', err.message)
  } finally {
    syncInProgress = false
  }
}

// ── Root ────────────────────────────────────────────────────────────────

app.get('/', (req, res) => {
  res.json({ status: 'ok', service: 'models.hanzo.ai', version: '1.0.0' })
})

// ── Health ──────────────────────────────────────────────────────────────

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    lastSync,
    summary: data?.summary || null,
  })
})

// ── All models ─────────────────────────────────────────────────────────

app.get('/v1/models', (req, res) => {
  if (!data) return res.status(503).json({ error: 'not synced yet' })

  const { category, status, generation, modality, availability, pickerGroup, picker, q } = req.query
  let models = [...data.zenModels, ...data.thirdPartyModels]

  if (picker === 'true' || picker === '1') {
    models = filterPickerModels(models)
  }
  if (availability) models = models.filter(m => m.availability === availability)
  if (pickerGroup) models = models.filter(m => m.pickerGroup === pickerGroup)
  if (category) models = models.filter(m => m.category === category)
  if (status) models = models.filter(m => m.status === status)
  if (generation) models = models.filter(m => m.generation === generation)
  if (modality) models = models.filter(m => m.modalities?.includes(modality))
  if (q) {
    const term = q.toLowerCase()
    models = models.filter(m =>
      m.id?.toLowerCase().includes(term) ||
      m.name?.toLowerCase().includes(term) ||
      m.provider?.toLowerCase().includes(term) ||
      m.description?.toLowerCase().includes(term)
    )
  }

  res.json({
    updated: data.updated,
    total: models.length,
    models,
  })
})

// ── Zen models only ────────────────────────────────────────────────────

app.get('/v1/models/zen', (req, res) => {
  if (!data) return res.status(503).json({ error: 'not synced yet' })
  const { availability, pickerGroup, picker } = req.query
  let models = data.zenModels
  if (picker === 'true' || picker === '1') {
    models = filterPickerModels(models)
  }
  if (availability) models = models.filter(m => m.availability === availability)
  if (pickerGroup) models = models.filter(m => m.pickerGroup === pickerGroup)
  res.json({
    updated: data.updated,
    total: models.length,
    models,
  })
})

// ── Canonical picker view ──────────────────────────────────────────────

app.get('/v1/models/picker', (req, res) => {
  if (!data) return res.status(503).json({ error: 'not synced yet' })
  const { availability, pickerGroup } = req.query
  const models = filterPickerModels(data.zenModels, {
    availability: availability || null,
    pickerGroup: pickerGroup || null,
  })
  res.json({
    updated: data.updated,
    groups: data.pickerGroups || PICKER_GROUPS,
    total: models.length,
    models,
  })
})

// ── Third-party models only ────────────────────────────────────────────

app.get('/v1/models/third-party', (req, res) => {
  if (!data) return res.status(503).json({ error: 'not synced yet' })
  res.json({
    updated: data.updated,
    total: data.thirdPartyModels.length,
    models: data.thirdPartyModels,
  })
})

// ── Model families ─────────────────────────────────────────────────────

app.get('/v1/models/families', (req, res) => {
  if (!data) return res.status(503).json({ error: 'not synced yet' })
  res.json({
    updated: data.updated,
    families: data.families,
  })
})

// ── Providers ──────────────────────────────────────────────────────────

app.get('/v1/models/providers', (req, res) => {
  if (!data) return res.status(503).json({ error: 'not synced yet' })
  res.json({
    updated: data.updated,
    providers: data.providers,
  })
})

// ── Summary ────────────────────────────────────────────────────────────

app.get('/v1/models/summary', (req, res) => {
  if (!data) return res.status(503).json({ error: 'not synced yet' })
  res.json({
    updated: data.updated,
    summary: data.summary,
  })
})

// ── Single model lookup ────────────────────────────────────────────────

app.get('/v1/models/:id', (req, res) => {
  if (!data) return res.status(503).json({ error: 'not synced yet' })

  const id = req.params.id.toLowerCase()
  const model =
    resolveZenModel(data.zenModels, id) ||
    data.thirdPartyModels.find(m =>
      m.id?.toLowerCase() === id ||
      m.id?.toLowerCase().endsWith('/' + id) ||
      m.name?.toLowerCase() === id
    )

  if (!model) return res.status(404).json({ error: 'model not found' })
  res.json(model)
})

// ── Manual sync trigger ────────────────────────────────────────────────

app.post('/v1/sync', async (req, res) => {
  const key = process.env.MODELS_API_KEY
  if (key) {
    const auth = req.headers.authorization
    if (!auth || auth !== `Bearer ${key}`) {
      return res.status(401).json({ error: 'unauthorized' })
    }
  }
  if (syncInProgress) return res.json({ status: 'skipped', reason: 'sync in progress', lastSync })
  await sync()
  res.json({ status: data ? 'ok' : 'error', lastSync })
})

// ── Start ──────────────────────────────────────────────────────────────

const server = app.listen(PORT, async () => {
  console.log(`[models] listening on :${PORT}`)

  // Load cached data from disk immediately so we serve data without blocking
  const cached = await loadData()
  if (cached) {
    data = cached
    lastSync = cached.updated
    console.log(`[models] loaded cached data (${data.summary.totalModels} models)`)
  }

  // Sync from upstream in background — don't block startup
  sync()
  syncInterval = setInterval(sync, SYNC_INTERVAL_MS)
})

let syncInterval = null

function shutdown(signal) {
  console.log(`[models] ${signal} received, shutting down`)
  if (syncInterval) clearInterval(syncInterval)
  server.close(() => {
    console.log('[models] server closed')
    process.exit(0)
  })
  setTimeout(() => process.exit(1), 10000).unref()
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
