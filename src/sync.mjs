/**
 * Sync module — discovers available models from live upstream sources.
 *
 * THE GATEWAY IS THE SOURCE OF TRUTH, for both halves of the catalog and for
 * every number in it. api.hanzo.ai/v1/models states what is routable right now
 * and what each route costs, and the id shape splits the listing the same way
 * the gateway publishes it: a bare id is ours, a `vendor/model` id is a lab's.
 * So the page can never advertise a model the endpoint does not serve, and a
 * price on the page is the price that will be billed.
 *
 * Prose is enrichment, and each half has its own source: zenCatalog below for
 * ours, the OpenRouter listing for the labs'. Enrichment can only add a name and
 * a description to an id the gateway already listed — it never adds a model.
 *
 * No npm package imports. Everything is live.
 */

import { writeFile, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'

const DATA_FILE = new URL('../data/models.json', import.meta.url).pathname
const OPENROUTER_API = 'https://openrouter.ai/api/v1/models'
const FETCH_TIMEOUT_MS = 30_000

// zen-gateway is behind api.hanzo.ai. In-cluster, use the service URL.
const ZEN_GATEWAY_URL =
  process.env.ZEN_GATEWAY_URL ||
  process.env.API_URL ||
  'https://api.hanzo.ai'

async function fetchWithTimeout(url, opts = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    return await fetch(url, { ...opts, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

// ── Canonical Availability & Picker Taxonomy ────────────────────────────

export const AVAILABILITY_MODES = Object.freeze(['downloadable', 'local', 'remote'])

export const HISTORICAL_ZEN6_IDS = Object.freeze(['zen6', 'zen6-max', 'zen6-coder', 'zen6-flash'])

export const PICKER_GROUPS = Object.freeze([
  { id: 'intelligence', label: 'Intelligence', description: 'Adaptive routing and calibrated decision intelligence.' },
  { id: 'zen-flagship', label: 'Zen · Flagship (35B-A3B)', description: 'Zen 7 MoE flagship models for general intelligence, agentic engineering, and security reasoning.' },
  { id: 'zen-edge', label: 'Zen · Edge', description: 'Compact open-weight Zen 6 Nano models for local and edge inference.' },
  { id: 'specialists', label: 'Specialists', description: 'Domain-specialized models for embedding, reranking, vision, speech, guardrails, and multimodal tasks.' },
])

// ── Zen model metadata ──────────────────────────────────────────────────
// Enrichment data for models discovered from the gateway.
// The gateway is the source of truth for WHAT'S ENABLED.
// This catalog adds descriptions, specs, families, features, HF refs, and availability.
// If a model is in the gateway but not here, it still appears — just minimal.
//
// BRAND POLICY: Never expose upstream model names. Zen models are our own.
// WEIGHT INTEGRITY: Never silently substitute incompatible weights. Pinned
// historical Zen 6 flagship IDs stay resolvable with their own explicit HF
// refs and are marked deprecated + hiddenInPicker.

export const zenCatalog = {
  // ── Intelligence ──────────────────────────────────────────────────────
  'enso':             { fullName: 'Enso — Adaptive Routing', description: 'Adaptive intelligence router that selects the optimal model per task, latency, and cost budget.', features: ['Adaptive routing', 'Multi-model orchestration', 'Automatic fallback'], tier: 'pro', context: 262144, specs: { params: 'Router', arch: 'Adaptive Router' }, architecture: 'Adaptive-Router', revision: 'v1', checksum: null, hfRepo: null, license: 'Hanzo-API', capabilities: ['chat', 'code', 'vision', 'media', 'routing'], generation: 'enso', category: 'router', pickerGroup: 'intelligence', availability: 'remote', hiddenInPicker: false, endpoint: '/v1/chat/completions' },
  'kai':              { fullName: 'Kai — Decision Intelligence', description: "Hanzo's decision model. Answers typed questions about a state (choice, noul, score) with calibrated distributions instead of generated text. Each option is encoded alone and scored against the state, so the answer does not depend on option order.", features: ['choice · noul · score', 'Calibrated distributions', 'Multilingual', 'No generated tokens'], specs: { params: 'N/A', arch: 'Encoder + per-option scoring' }, architecture: 'Encoder-PerOption-Scorer', revision: 'v1', checksum: null, hfRepo: null, license: 'Hanzo-API', capabilities: ['decision', 'choice', 'noul', 'score'], generation: 'kai', category: 'decision', pickerGroup: 'intelligence', availability: 'remote', hiddenInPicker: false, endpoint: '/v1/decisions' },

  // ── Zen · Flagship (35B-A3B) ──────────────────────────────────────────
  'zen7':             { fullName: 'Zen 7 — General Intelligence', description: 'Flagship 35B-A3B MoE model for general intelligence, reasoning, and multi-domain tasks.', features: ['262K context window', '35B total · 3B active MoE', 'General intelligence'], tier: 'pro', context: 262144, specs: { params: '35B (3B active)', arch: 'MoE 35B-A3B' }, architecture: 'MoE-35B-A3B', revision: 'main', checksum: null, hfRepo: 'zenlm/zen7', hfMirror: 'hanzoai/zen7', license: 'Apache-2.0', capabilities: ['chat', 'code', 'reasoning', 'tool-use'], generation: 'zen7', category: 'chat', pickerGroup: 'zen-flagship', availability: 'remote', hiddenInPicker: false },
  'zen7-coder':       { fullName: 'Zen 7 Coder — Agentic Software Engineering', description: 'Flagship 35B-A3B MoE model trained for agentic software engineering, repository-scale editing, and tool use.', features: ['262K context window', '35B total · 3B active MoE', 'Agentic software engineering'], tier: 'pro', context: 262144, specs: { params: '35B (3B active)', arch: 'MoE 35B-A3B' }, architecture: 'MoE-35B-A3B', revision: 'main', checksum: null, hfRepo: 'zenlm/zen7-coder', hfMirror: 'hanzoai/zen7-coder', license: 'Apache-2.0', capabilities: ['chat', 'code', 'agentic-engineering', 'tool-use'], generation: 'zen7', category: 'code', pickerGroup: 'zen-flagship', availability: 'remote', hiddenInPicker: false },
  'zen7-cyber':       { fullName: 'Zen 7 Cyber — Security Reasoning', description: 'Flagship 35B-A3B MoE model specialized for security reasoning, vulnerability analysis, and defensive auditing.', features: ['262K context window', '35B total · 3B active MoE', 'Security reasoning'], tier: 'pro', context: 262144, specs: { params: '35B (3B active)', arch: 'MoE 35B-A3B' }, architecture: 'MoE-35B-A3B', revision: 'main', checksum: null, hfRepo: 'zenlm/zen7-cyber', hfMirror: 'hanzoai/zen7-cyber', license: 'Apache-2.0', capabilities: ['chat', 'code', 'security', 'reasoning'], generation: 'zen7', category: 'security', pickerGroup: 'zen-flagship', availability: 'remote', hiddenInPicker: false },

  // ── Zen · Edge (Zen 6 Nano — local & edge inference) ──────────────────
  'zen6-nano-2b':     { fullName: 'Zen 6 Nano 2B — Ultra-Compact Edge', description: 'Ultra-compact 2B open-weight model for on-device, mobile, and edge inference.', features: ['128K context window', '2B parameters', 'Local & edge inference', 'Open weights'], tier: 'starter', context: 128000, specs: { params: '2B', arch: 'Dense' }, architecture: 'Dense-2B', revision: 'main', checksum: null, hfRepo: 'zenlm/zen6-nano-2b', hfMirror: 'hanzoai/zen6-nano-2b', license: 'Apache-2.0', capabilities: ['chat', 'code', 'local', 'edge'], generation: 'zen6', category: 'chat', pickerGroup: 'zen-edge', availability: 'downloadable', hiddenInPicker: false },
  'zen6-nano-4b':     { fullName: 'Zen 6 Nano 4B — Balanced Edge', description: 'Balanced 4B open-weight model for fast local private AI on laptops and workstations.', features: ['128K context window', '4B parameters', 'Local & edge inference', 'Open weights'], tier: 'starter', context: 128000, specs: { params: '4B', arch: 'Dense' }, architecture: 'Dense-4B', revision: 'main', checksum: null, hfRepo: 'zenlm/zen6-nano-4b', hfMirror: 'hanzoai/zen6-nano-4b', license: 'Apache-2.0', capabilities: ['chat', 'code', 'local', 'edge'], generation: 'zen6', category: 'chat', pickerGroup: 'zen-edge', availability: 'downloadable', hiddenInPicker: false },
  'zen6-nano-9b':     { fullName: 'Zen 6 Nano 9B — High-Capability Local', description: 'High-capability 9B open-weight model for private local coding and reasoning on Apple Silicon and GPUs.', features: ['128K context window', '9B parameters', 'Local & edge inference', 'Open weights'], tier: 'starter', context: 128000, specs: { params: '9B', arch: 'Dense' }, architecture: 'Dense-9B', revision: 'main', checksum: null, hfRepo: 'zenlm/zen6-nano-9b', hfMirror: 'hanzoai/zen6-nano-9b', license: 'Apache-2.0', capabilities: ['chat', 'code', 'reasoning', 'local', 'edge'], generation: 'zen6', category: 'chat', pickerGroup: 'zen-edge', availability: 'downloadable', hiddenInPicker: false },
  'zen6-nano':        { fullName: 'Zen 6 Nano — Edge Default', description: 'Default Zen 6 Nano edge model for local private AI inference.', features: ['128K context window', '4B parameters', 'Local & edge inference', 'Open weights'], tier: 'starter', context: 128000, specs: { params: '4B', arch: 'Dense' }, architecture: 'Dense-4B', revision: 'main', checksum: null, hfRepo: 'zenlm/zen6-nano-4b', hfMirror: 'hanzoai/zen6-nano-4b', license: 'Apache-2.0', capabilities: ['chat', 'code', 'local', 'edge'], generation: 'zen6', category: 'chat', pickerGroup: 'zen-edge', availability: 'downloadable', hiddenInPicker: false },

  // ── Historical Zen 6 Flagship IDs (pinned backwards compatibility only) ─
  // Kept resolvable with their exact historical weight refs; never silently substituted with Zen 7.
  'zen6':             { fullName: 'Zen 6 — Historical Flagship', description: 'Pinned historical Zen 6 flagship model retained for backwards-compatible API callers.', features: ['262K context window', 'Pinned historical weights'], tier: 'ultra', context: 262144, specs: { params: 'Historical Zen 6', arch: 'MoE' }, architecture: 'MoE-Zen6', revision: 'pinned-zen6', checksum: null, hfRepo: 'zenlm/zen6', hfMirror: 'hanzoai/zen6', license: 'Apache-2.0', capabilities: ['chat', 'code', 'reasoning'], generation: 'zen6', category: 'chat', availability: 'remote', deprecated: true, hiddenInPicker: true, preservePinned: true, replacedBy: 'zen7' },
  'zen6-max':         { fullName: 'Zen 6 Max — Historical Flagship', description: 'Pinned historical Zen 6 Max model retained for backwards-compatible API callers.', features: ['262K context window', 'Pinned historical weights'], tier: 'ultra max', context: 262144, specs: { params: 'Historical Zen 6 Max', arch: 'MoE' }, architecture: 'MoE-Zen6-Max', revision: 'pinned-zen6-max', checksum: null, hfRepo: 'zenlm/zen6-max', hfMirror: 'hanzoai/zen6-max', license: 'Apache-2.0', capabilities: ['chat', 'code', 'vision', 'reasoning'], generation: 'zen6', category: 'chat', availability: 'remote', deprecated: true, hiddenInPicker: true, preservePinned: true, replacedBy: 'zen7' },
  'zen6-coder':       { fullName: 'Zen 6 Coder — Historical Code', description: 'Pinned historical Zen 6 Coder model retained for backwards-compatible API callers.', features: ['262K context window', 'Pinned historical weights'], tier: 'ultra', context: 262144, specs: { params: 'Historical Zen 6 Coder', arch: 'MoE' }, architecture: 'MoE-Zen6-Coder', revision: 'pinned-zen6-coder', checksum: null, hfRepo: 'zenlm/zen6-coder', hfMirror: 'hanzoai/zen6-coder', license: 'Apache-2.0', capabilities: ['chat', 'code'], generation: 'zen6', category: 'code', availability: 'remote', deprecated: true, hiddenInPicker: true, preservePinned: true, replacedBy: 'zen7-coder' },
  'zen6-flash':       { fullName: 'Zen 6 Flash — Historical Fast', description: 'Pinned historical Zen 6 Flash model retained for backwards-compatible API callers.', features: ['128K context window', 'Pinned historical weights'], tier: 'pro', context: 128000, specs: { params: 'Historical Zen 6 Flash', arch: 'Dense' }, architecture: 'Dense-Zen6-Flash', revision: 'pinned-zen6-flash', checksum: null, hfRepo: 'zenlm/zen6-flash', hfMirror: 'hanzoai/zen6-flash', license: 'Apache-2.0', capabilities: ['chat', 'code'], generation: 'zen6', category: 'chat', availability: 'remote', deprecated: true, hiddenInPicker: true, preservePinned: true, replacedBy: 'zen6-nano-4b' },

  // Zen4 Generation
  'zen4':             { fullName: 'Zen4 — Flagship', description: 'Flagship MoE model for complex reasoning and multi-domain tasks.', features: ['202K context window', 'Flagship intelligence', '100+ languages'], tier: 'ultra max', context: 202000, specs: { params: '744B (40B active)', arch: 'MoE' }, generation: 'zen4', category: 'chat', availability: 'remote' },
  'zen4-ultra':       { fullName: 'Zen4 Ultra — Maximum Reasoning', description: 'Maximum reasoning capability with extended chain-of-thought on MoE architecture.', features: ['262K context window', 'Deep reasoning', 'Chain-of-thought'], tier: 'ultra max', context: 262000, specs: { params: '744B (40B active)', arch: 'MoE + CoT' }, generation: 'zen4', category: 'chat', availability: 'remote' },
  'zen4-pro':         { fullName: 'Zen4 Pro — High Capability', description: 'Efficient MoE model for demanding workloads with strong reasoning at production-grade cost.', features: ['131K context window', 'MoE architecture'], tier: 'ultra', context: 131000, specs: { params: '80B (3B active)', arch: 'MoE' }, generation: 'zen4', category: 'chat', availability: 'remote' },
  'zen4-max':         { fullName: 'Zen4 Max — Maximum Intelligence', description: 'Most capable model for complex reasoning, analysis, and agentic tasks. 1M token context window.', features: ['1M context window', 'Maximum intelligence', 'Agentic coding'], tier: 'ultra max', context: 1000000, specs: { params: 'N/A', arch: 'Dense' }, generation: 'zen4', category: 'chat', availability: 'remote' },
  'zen4.1':           { fullName: 'Zen4.1 — Extended Context', description: 'High-performance 1M context model for long-document analysis and agentic workflows.', features: ['1M context window', 'Agentic coding', 'Cost efficient'], tier: 'ultra', context: 1000000, specs: { params: 'N/A', arch: 'Dense' }, generation: 'zen4', category: 'chat', availability: 'remote' },
  'zen4-mini':        { fullName: 'Zen4 Mini — Fast & Efficient', description: 'Ultra-fast lightweight model optimized for speed and cost efficiency.', features: ['128K context window', 'Ultra-fast inference', 'Free tier'], tier: 'starter', context: 128000, specs: { params: 'N/A', arch: 'Dense' }, generation: 'zen4', category: 'chat', availability: 'remote' },
  'zen4-thinking':    { fullName: 'Zen4 Thinking — Deep Reasoning', description: 'Dedicated reasoning model with explicit chain-of-thought capabilities.', features: ['131K context window', 'Chain-of-thought'], tier: 'pro max', context: 131000, specs: { params: '80B (3B active)', arch: 'MoE + CoT' }, generation: 'zen4', category: 'chat', availability: 'remote' },
  // Zen4 Code
  'zen4-coder':       { fullName: 'Zen4 Coder — Code Generation', description: 'Code-specialized MoE model for generation, review, debugging, and agentic programming.', features: ['163K context window', 'All major languages'], tier: 'ultra', context: 163000, specs: { params: '480B (35B active)', arch: 'MoE' }, generation: 'zen4', category: 'code', availability: 'remote' },
  'zen4-coder-pro':   { fullName: 'Zen4 Coder Pro — Premium Code', description: 'Full-precision BF16 code model for maximum accuracy on complex codebases.', features: ['131K context window', 'BF16 full precision'], tier: 'ultra max', context: 131000, specs: { params: '480B', arch: 'Dense BF16' }, generation: 'zen4', category: 'code', availability: 'remote' },
  'zen4-coder-flash': { fullName: 'Zen4 Coder Flash — Fast Code', description: 'Lightweight code model optimized for speed and inline completions.', features: ['262K context window', 'Fast inference'], tier: 'pro max', context: 262000, specs: { params: '30B (3B active)', arch: 'MoE' }, generation: 'zen4', category: 'code', availability: 'remote' },
  // Zen3 Generation — Specialists (Multimodal, Vision, Guard) & Edge
  'zen3-omni':        { fullName: 'Zen3 Omni — Hypermodal', description: 'Multimodal model supporting text, vision, audio, and structured output.', features: ['202K context window', 'Text + Vision + Audio'], tier: 'pro max', context: 202000, specs: { params: '~200B', arch: 'Dense Multimodal' }, generation: 'zen3', category: 'multimodal', pickerGroup: 'specialists', specialistKind: 'multimodal', availability: 'remote', hiddenInPicker: false },
  'zen3-vl':          { fullName: 'Zen3 VL — Vision-Language', description: 'Vision-language model for image understanding and visual reasoning.', features: ['262K context window', 'Vision + Language'], tier: 'pro max', context: 262000, specs: { params: '30B (3B active)', arch: 'MoE Vision-Language' }, generation: 'zen3', category: 'vision', pickerGroup: 'specialists', specialistKind: 'vision', availability: 'remote', hiddenInPicker: false },
  'zen3-nano':        { fullName: 'Zen3 Nano — Edge', description: 'Ultra-lightweight model for edge deployment and low-latency tasks.', features: ['128K context window', '8B parameters', 'Free tier'], tier: 'starter', context: 128000, specs: { params: '8B', arch: 'Dense' }, generation: 'zen3', category: 'chat', availability: 'downloadable' },
  'zen3-guard':       { fullName: 'Zen3 Guard — Content Safety', description: 'Content safety classifier for moderation and guardrails. 9 safety categories, 119 languages.', features: ['65K context window', 'Safety classifier'], tier: 'pro', context: 65000, specs: { params: '4B', arch: 'Dense' }, generation: 'zen3', category: 'safety', pickerGroup: 'specialists', specialistKind: 'guard', availability: 'remote', hiddenInPicker: false },
  // Zen3 Embedding (Specialists)
  'zen3-embedding':         { fullName: 'Zen3 Embedding', description: 'High-quality text embeddings for RAG, search, and classification.', features: ['8K context window', '3072 dimensions'], tier: 'pro max', context: 8000, specs: { params: 'N/A', arch: 'Embedding' }, generation: 'zen3', category: 'embedding', pickerGroup: 'specialists', specialistKind: 'embedding', availability: 'remote', hiddenInPicker: false, endpoint: '/v1/embeddings' },
  'zen3-embedding-medium':  { fullName: 'Zen3 Embedding Medium', description: 'Balanced embedding model for cost-effective retrieval workloads.', features: ['40K context window', '4B parameters'], tier: 'pro', context: 40000, specs: { params: '4B', arch: 'Embedding' }, generation: 'zen3', category: 'embedding', pickerGroup: 'specialists', specialistKind: 'embedding', availability: 'remote', hiddenInPicker: false, endpoint: '/v1/embeddings' },
  'zen3-embedding-small':   { fullName: 'Zen3 Embedding Small', description: 'Lightweight embedding model for high-throughput, low-cost applications.', features: ['32K context window', '0.6B parameters'], tier: 'starter', context: 32000, specs: { params: '0.6B', arch: 'Embedding' }, generation: 'zen3', category: 'embedding', pickerGroup: 'specialists', specialistKind: 'embedding', availability: 'remote', hiddenInPicker: false, endpoint: '/v1/embeddings' },
  'zen3-embedding-openai':  { fullName: 'Zen3 Embedding — OpenAI Compatible', description: 'OpenAI-compatible embedding endpoint for drop-in migration.', features: ['8K context window', '3072 dimensions'], tier: 'pro max', context: 8000, specs: { params: 'N/A', arch: 'Embedding' }, generation: 'zen3', category: 'embedding', pickerGroup: 'specialists', specialistKind: 'embedding', availability: 'remote', hiddenInPicker: false, endpoint: '/v1/embeddings' },
  // Zen3 Reranker (Specialists)
  'zen3-reranker':        { fullName: 'Zen3 Reranker', description: 'High-quality reranker for improving retrieval accuracy in RAG pipelines.', features: ['40K context window', '8B parameters'], tier: 'pro max', context: 40000, specs: { params: '8B', arch: 'Reranker' }, generation: 'zen3', category: 'reranking', pickerGroup: 'specialists', specialistKind: 'reranking', availability: 'remote', hiddenInPicker: false, endpoint: '/v1/rerank' },
  'zen3-reranker-medium': { fullName: 'Zen3 Reranker Medium', description: 'Balanced reranker for cost-effective retrieval quality improvement.', features: ['40K context window', '4B parameters'], tier: 'pro', context: 40000, specs: { params: '4B', arch: 'Reranker' }, generation: 'zen3', category: 'reranking', pickerGroup: 'specialists', specialistKind: 'reranking', availability: 'remote', hiddenInPicker: false, endpoint: '/v1/rerank' },
  'zen3-reranker-small':  { fullName: 'Zen3 Reranker Small', description: 'Lightweight reranker for high-throughput reranking at minimal cost.', features: ['40K context window', '0.6B parameters'], tier: 'starter', context: 40000, specs: { params: '0.6B', arch: 'Reranker' }, generation: 'zen3', category: 'reranking', pickerGroup: 'specialists', specialistKind: 'reranking', availability: 'remote', hiddenInPicker: false, endpoint: '/v1/rerank' },
  // Zen3 Image
  'zen3-image':           { fullName: 'Zen3 Image', description: 'Best general-purpose image generation.', features: ['Text-to-image', 'Image editing'], tier: 'pro max', specs: { params: 'N/A', arch: 'Diffusion' }, generation: 'zen3', category: 'image', availability: 'remote', endpoint: '/v1/images/generations' },
  'zen3-image-max':       { fullName: 'Zen3 Image Max', description: 'Maximum quality image generation for professional creative work.', features: ['Text-to-image', 'Maximum quality'], tier: 'ultra max', specs: { params: 'N/A', arch: 'Diffusion' }, generation: 'zen3', category: 'image', availability: 'remote', endpoint: '/v1/images/generations' },
  'zen3-image-dev':       { fullName: 'Zen3 Image Dev', description: 'Development model for experimentation and iteration.', features: ['Text-to-image', 'Development'], tier: 'pro', specs: { params: 'N/A', arch: 'Diffusion' }, generation: 'zen3', category: 'image', availability: 'remote', endpoint: '/v1/images/generations' },
  'zen3-image-fast':      { fullName: 'Zen3 Image Fast', description: 'Fastest image model for real-time generation.', features: ['Text-to-image', 'Ultra-fast'], tier: 'pro', specs: { params: 'N/A', arch: 'Diffusion' }, generation: 'zen3', category: 'image', availability: 'remote', endpoint: '/v1/images/generations' },
  'zen3-image-sdxl':      { fullName: 'Zen3 Image SDXL', description: 'High-resolution image generation at 1024px.', features: ['Text-to-image', '1024px'], tier: 'pro', specs: { params: 'N/A', arch: 'Diffusion' }, generation: 'zen3', category: 'image', availability: 'remote', endpoint: '/v1/images/generations' },
  'zen3-image-playground': { fullName: 'Zen3 Image Playground', description: 'Aesthetic model for artistic image generation.', features: ['Text-to-image', 'Aesthetic'], tier: 'pro', specs: { params: 'N/A', arch: 'Diffusion' }, generation: 'zen3', category: 'image', availability: 'remote', endpoint: '/v1/images/generations' },
  'zen3-image-ssd':       { fullName: 'Zen3 Image SSD', description: 'Fastest diffusion model for real-time generation.', features: ['Text-to-image', 'Fastest'], tier: 'starter', specs: { params: '1B', arch: 'Diffusion' }, generation: 'zen3', category: 'image', availability: 'remote', endpoint: '/v1/images/generations' },
  'zen3-image-jp':        { fullName: 'Zen3 Image JP', description: 'Japanese-specialized image generation model.', features: ['Text-to-image', 'Japanese'], tier: 'pro', specs: { params: 'N/A', arch: 'Diffusion' }, generation: 'zen3', category: 'image', availability: 'remote', endpoint: '/v1/images/generations' },
  // Zen3 Audio / Speech (Specialists)
  'zen3-audio':       { fullName: 'Zen3 Audio', description: 'Best quality speech-to-text transcription. 100+ languages.', features: ['Multi-language', 'Best accuracy', '100+ languages'], tier: 'pro max', specs: { params: '1.5B', arch: 'ASR' }, generation: 'zen3', category: 'audio', pickerGroup: 'specialists', specialistKind: 'speech', availability: 'remote', hiddenInPicker: false, endpoint: '/v1/audio/transcriptions' },
  'zen3-audio-fast':  { fullName: 'Zen3 Audio Fast', description: 'Fastest speech-to-text for high-throughput workloads.', features: ['Multi-language', 'Fastest', 'Batch optimized'], tier: 'pro', specs: { params: '809M', arch: 'ASR' }, generation: 'zen3', category: 'audio', pickerGroup: 'specialists', specialistKind: 'speech', availability: 'remote', hiddenInPicker: false, endpoint: '/v1/audio/transcriptions' },
  'zen3-asr':         { fullName: 'Zen3 ASR', description: 'Real-time streaming speech recognition for live transcription and voice agents.', features: ['Streaming', 'Real-time', 'Sub-500ms latency'], tier: 'pro max', specs: { params: 'N/A', arch: 'Streaming ASR' }, generation: 'zen3', category: 'audio', pickerGroup: 'specialists', specialistKind: 'speech', availability: 'remote', hiddenInPicker: false, endpoint: '/v1/audio/transcriptions' },
  'zen3-asr-v1':      { fullName: 'Zen3 ASR v1', description: 'First-generation streaming ASR for legacy compatibility.', features: ['Streaming', 'Legacy'], tier: 'pro', specs: { params: 'N/A', arch: 'Streaming ASR' }, generation: 'zen3', category: 'audio', pickerGroup: 'specialists', specialistKind: 'speech', availability: 'remote', hiddenInPicker: false, endpoint: '/v1/audio/transcriptions' },
  // Zen3 TTS (Specialists — Speech)
  'zen3-tts':         { fullName: 'Zen3 TTS', description: 'High-quality text-to-speech with natural prosody. 40+ voices, 8 languages.', features: ['40+ voices', '8 languages', 'Natural prosody'], tier: 'pro max', specs: { params: '82M', arch: 'TTS' }, generation: 'zen3', category: 'audio', pickerGroup: 'specialists', specialistKind: 'speech', availability: 'remote', hiddenInPicker: false, endpoint: '/v1/audio/speech' },
  'zen3-tts-hd':      { fullName: 'Zen3 TTS HD', description: 'Maximum fidelity text-to-speech for broadcast-quality audio.', features: ['HD quality', 'Broadcast-grade', '48kHz output'], tier: 'ultra max', specs: { params: 'N/A', arch: 'TTS HD' }, generation: 'zen3', category: 'audio', pickerGroup: 'specialists', specialistKind: 'speech', availability: 'remote', hiddenInPicker: false, endpoint: '/v1/audio/speech' },
  'zen3-tts-fast':    { fullName: 'Zen3 TTS Fast', description: 'Low-latency text-to-speech for real-time voice agents.', features: ['Low latency', 'Real-time', 'Voice agents'], tier: 'pro', specs: { params: '82M', arch: 'TTS' }, generation: 'zen3', category: 'audio', pickerGroup: 'specialists', specialistKind: 'speech', availability: 'remote', hiddenInPicker: false, endpoint: '/v1/audio/speech' },
  // Zen5 — Early Access (not yet routed in gateway)
  'zen5':             { fullName: 'Zen5 — Next Generation', description: 'Next-generation agentic frontier model with native chain-of-thought.', features: ['1M+ context window', 'Agentic-trained', 'Native CoT'], tier: 'ultra max', context: 1048576, specs: { params: 'TBA', arch: 'MoDE + CoT' }, generation: 'zen5', category: 'chat', availability: 'remote', contactSales: true },
  'zen5-pro':         { fullName: 'Zen5 Pro — Advanced', description: 'High-throughput agentic model for demanding production workloads.', features: ['512K context window', 'Agentic-trained', 'Native CoT'], tier: 'ultra', context: 524288, specs: { params: 'TBA', arch: 'MoDE + CoT' }, generation: 'zen5', category: 'chat', availability: 'remote', contactSales: true },
  'zen5-max':         { fullName: 'Zen5 Max — Extended', description: 'Maximum context agentic model for document-scale analysis.', features: ['2M context window', 'Agentic-trained', 'Extended CoT'], tier: 'ultra max', context: 2097152, specs: { params: 'TBA', arch: 'MoDE + CoT' }, generation: 'zen5', category: 'chat', availability: 'remote', contactSales: true },
  'zen5-ultra':       { fullName: 'Zen5 Ultra — Deep Reasoning', description: 'Deepest reasoning model. Multi-pass chain-of-thought with self-verification.', features: ['1M context window', 'Deep CoT', 'Self-verification'], tier: 'ultra max', context: 1048576, specs: { params: 'TBA', arch: 'MoDE + Deep CoT' }, generation: 'zen5', category: 'chat', availability: 'remote', contactSales: true },
  'zen5-mini':        { fullName: 'Zen5 Mini — Efficient', description: 'Efficient agentic model delivering zen5-class intelligence at a fraction of the cost.', features: ['256K context window', 'Native CoT', 'Cost efficient'], tier: 'pro', context: 262144, specs: { params: 'TBA', arch: 'MoDE + CoT' }, generation: 'zen5', category: 'chat', availability: 'remote', contactSales: true },
  // Foundation (open-weight)
  'zen':              { fullName: 'Zen — Foundation', description: 'General-purpose foundation model.', features: ['131K context', 'Open weights'], tier: 'pro', context: 131000, specs: { params: '32B', arch: 'Dense' }, generation: 'foundation', category: 'chat', availability: 'remote' },
  'zen-pro':          { fullName: 'Zen Pro — Large', description: 'High-capability open-weight foundation model.', features: ['131K context', 'Open weights'], tier: 'ultra', context: 131000, specs: { params: '72B', arch: 'Dense' }, generation: 'foundation', category: 'chat', availability: 'remote' },
  'zen-max':          { fullName: 'Zen Max — Largest', description: 'Largest open-weight foundation model.', features: ['131K context', 'Open weights'], tier: 'ultra max', context: 131000, specs: { params: '235B', arch: 'MoE' }, generation: 'foundation', category: 'chat', availability: 'remote' },
  'zen-mini':         { fullName: 'Zen Mini — Small', description: 'Compact open-weight model for fast inference.', features: ['128K context', 'Open weights'], tier: 'starter', context: 128000, specs: { params: '8B', arch: 'Dense' }, generation: 'foundation', category: 'chat', availability: 'downloadable' },
  'zen-nano':         { fullName: 'Zen Nano — Tiny', description: 'Smallest model for edge and mobile.', features: ['128K context', 'Open weights', 'Edge'], tier: 'starter', context: 128000, specs: { params: '0.6B', arch: 'Dense' }, generation: 'foundation', category: 'chat', availability: 'downloadable' },
  'zen-coder':        { fullName: 'Zen Coder — Open Code', description: 'Open-weight code generation model.', features: ['131K context', 'Code'], tier: 'pro', context: 131000, specs: { params: '32B', arch: 'Dense' }, generation: 'foundation', category: 'code', availability: 'remote' },
  'zen-coder-flash':  { fullName: 'Zen Coder Flash — Fast Code', description: 'Fast open-weight code model.', features: ['131K context', 'Code', 'Fast'], tier: 'starter', context: 131000, specs: { params: '8B', arch: 'Dense' }, generation: 'foundation', category: 'code', availability: 'downloadable' },
  'zen-coder-pro':    { fullName: 'Zen Coder Pro — Large Code', description: 'Large open-weight code model.', features: ['131K context', 'Code'], tier: 'ultra', context: 131000, specs: { params: '72B', arch: 'Dense' }, generation: 'foundation', category: 'code', availability: 'remote' },
  'zen-omni':         { fullName: 'Zen Omni — Open Multimodal', description: 'Open-weight multimodal model with vision.', features: ['131K context', 'Vision + Text'], tier: 'pro', context: 131000, specs: { params: '32B', arch: 'Dense Multimodal' }, generation: 'foundation', category: 'multimodal', pickerGroup: 'specialists', specialistKind: 'multimodal', availability: 'remote', hiddenInPicker: false },
  'zen-vl':           { fullName: 'Zen VL — Open Vision', description: 'Open-weight vision-language model.', features: ['131K context', 'Vision'], tier: 'pro', context: 131000, specs: { params: '32B', arch: 'Dense Multimodal' }, generation: 'foundation', category: 'vision', pickerGroup: 'specialists', specialistKind: 'vision', availability: 'remote', hiddenInPicker: false },
  'zen-guard':        { fullName: 'Zen Guard — Open Safety', description: 'Open-weight content safety model.', features: ['65K context', 'Safety'], tier: 'pro', context: 65000, specs: { params: '4B', arch: 'Dense' }, generation: 'foundation', category: 'safety', pickerGroup: 'specialists', specialistKind: 'guard', availability: 'remote', hiddenInPicker: false },
  'zen-embedding':    { fullName: 'Zen Embedding — Open', description: 'Open-weight embedding model.', features: ['8K context', 'Embeddings'], tier: 'pro', context: 8000, specs: { params: 'N/A', arch: 'Embedding' }, generation: 'foundation', category: 'embedding', pickerGroup: 'specialists', specialistKind: 'embedding', availability: 'remote', hiddenInPicker: false, endpoint: '/v1/embeddings' },
  'zen-reranker':     { fullName: 'Zen Reranker — Open', description: 'Open-weight reranker model.', features: ['8K context', 'Reranking'], tier: 'pro', context: 8000, specs: { params: 'N/A', arch: 'Reranker' }, generation: 'foundation', category: 'reranking', pickerGroup: 'specialists', specialistKind: 'reranking', availability: 'remote', hiddenInPicker: false, endpoint: '/v1/rerank' },
  'zen-agent':        { fullName: 'Zen Agent', description: 'Agent-optimized model for tool use and planning.', features: ['131K context', 'Tool use', 'Planning'], tier: 'pro', context: 131000, specs: { params: '32B', arch: 'Dense' }, generation: 'foundation', category: 'agents', availability: 'remote' },
}

// ── Model families ──────────────────────────────────────────────────────

export const zenFamilies = [
  { id: 'intelligence', name: 'Intelligence', description: 'Adaptive routing (Enso) and calibrated decision intelligence (Kai).', icon: 'Sparkles', models: ['enso', 'kai'] },
  { id: 'zen-flagship', name: 'Zen · Flagship (35B-A3B)', description: 'Zen 7 flagship 35B-A3B MoE models for general intelligence, agentic coding, and security reasoning.', icon: 'Rocket', models: ['zen7', 'zen7-coder', 'zen7-cyber'] },
  { id: 'zen-edge', name: 'Zen · Edge', description: 'Compact open-weight Zen 6 Nano models for local and edge inference.', icon: 'Cpu', models: ['zen6-nano-2b', 'zen6-nano-4b', 'zen6-nano-9b', 'zen6-nano'] },
  { id: 'specialists', name: 'Specialists', description: 'Embedding, reranking, vision, speech, guard, and multimodal specialist models.', icon: 'Layers', models: ['zen3-embedding', 'zen3-embedding-medium', 'zen3-embedding-small', 'zen-embedding', 'zen3-reranker', 'zen3-reranker-medium', 'zen3-reranker-small', 'zen-reranker', 'zen3-vl', 'zen-vl', 'zen3-audio', 'zen3-audio-fast', 'zen3-asr', 'zen3-tts', 'zen3-tts-hd', 'zen3-tts-fast', 'zen3-guard', 'zen-guard', 'zen3-omni', 'zen-omni'] },
  { id: 'zen5', name: 'Zen 5', description: 'Next-generation agentic models with native chain-of-thought.', icon: 'Rocket', models: ['zen5', 'zen5-pro', 'zen5-max', 'zen5-ultra', 'zen5-mini'] },
  { id: 'zen4', name: 'Zen 4', description: 'Latest generation production models with MoDE architecture.', icon: 'Sparkles', models: ['zen4-max', 'zen4.1', 'zen4', 'zen4-ultra', 'zen4-pro', 'zen4-thinking', 'zen4-mini'] },
  { id: 'code', name: 'Code', description: 'Specialized models for code generation, review, and debugging.', icon: 'Code', models: ['zen7-coder', 'zen4-coder', 'zen4-coder-flash', 'zen4-coder-pro', 'zen-coder', 'zen-coder-flash', 'zen-coder-pro'] },
  { id: 'zen3', name: 'Zen 3 Multimodal', description: 'Vision, safety, and multimodal chat models.', icon: 'Eye', models: ['zen3-omni', 'zen3-vl', 'zen3-nano', 'zen3-guard'] },
  { id: 'embedding', name: 'Embedding & Retrieval', description: 'Text embeddings and search reranking via API.', icon: 'Search', models: ['zen3-embedding', 'zen3-embedding-medium', 'zen3-embedding-small', 'zen3-reranker', 'zen3-reranker-medium', 'zen3-reranker-small', 'zen-embedding', 'zen-reranker'] },
  { id: 'image', name: 'Image Generation', description: 'Text-to-image generation via API.', icon: 'Image', models: ['zen3-image', 'zen3-image-max', 'zen3-image-dev', 'zen3-image-fast', 'zen3-image-sdxl', 'zen3-image-playground', 'zen3-image-ssd', 'zen3-image-jp'] },
  { id: 'audio', name: 'Audio & Speech', description: 'Speech-to-text, text-to-speech, and streaming ASR.', icon: 'Mic', models: ['zen3-audio', 'zen3-audio-fast', 'zen3-asr', 'zen3-asr-v1', 'zen3-tts', 'zen3-tts-hd', 'zen3-tts-fast'] },
  { id: 'foundation', name: 'Foundation', description: 'General-purpose open-weight models.', icon: 'Brain', models: ['zen-nano', 'zen-mini', 'zen', 'zen-pro', 'zen-max'] },
  { id: 'vision', name: 'Vision (Open Weights)', description: 'Vision-language open-weight models.', icon: 'Eye', models: ['zen-vl', 'zen-omni'] },
  { id: 'safety', name: 'Safety', description: 'Content moderation and safety guardrail models.', icon: 'Shield', models: ['zen3-guard', 'zen-guard'] },
  { id: 'agents', name: 'Agents', description: 'Agent-optimized models for tool use and planning.', icon: 'Network', models: ['zen-agent'] },
  { id: 'decision', name: 'Decision', description: 'Typed, calibrated answers to bounded questions via /v1/decisions.', icon: 'Scale', models: ['kai'] },
]

// ── Discovery ───────────────────────────────────────────────────────────

/**
 * Read the gateway listing — every model routable right now, ours and the labs'.
 * One read, because both halves of the catalog and every price come out of it.
 */
async function fetchGateway() {
  const url = `${ZEN_GATEWAY_URL}/v1/models`
  console.log(`[sync] Reading the gateway listing from ${url}...`)
  try {
    const res = await fetchWithTimeout(url)
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
    const { data } = await res.json()
    const models = (data || []).filter(m => m && typeof m.id === 'string' && m.id.trim())
    console.log(`[sync] Gateway lists ${models.length} models`)
    return models
  } catch (err) {
    console.error(`[sync] Gateway read failed: ${err.message}`)
    return []
  }
}

export const CANONICAL_FAMILIES = Object.freeze([
  { id: 'enso', name: 'Enso', description: 'Intelligent model routing & orchestration.' },
  { id: 'kai', name: 'Kai', description: 'Structured decision intelligence.' },
  { id: 'zen', name: 'Zen', description: 'Zen 7 (35B-A3B flagship), Zen 6 Nano (2B/4B/9B edge), and Specialists.' },
])

function defaultBackendCompatibilityFor(meta) {
  if (Array.isArray(meta.backendCompatibility) && meta.backendCompatibility.length > 0) {
    return meta.backendCompatibility
  }
  if (meta.availability === 'downloadable' || meta.availability === 'local') {
    return ['hanzo-engine', 'mlx', 'gguf', 'ollama', 'hanzod']
  }
  if (meta.category === 'decision') {
    return ['hanzo-gateway', 'hanzo-decisions']
  }
  return ['hanzo-gateway', 'openai-compatible']
}

function defaultCapabilitiesFor(meta) {
  if (Array.isArray(meta.capabilities) && meta.capabilities.length > 0) return meta.capabilities
  switch (meta.category) {
    case 'code': return ['chat', 'code']
    case 'security': return ['chat', 'code', 'security']
    case 'vision': return ['chat', 'vision']
    case 'multimodal': return ['chat', 'vision', 'media']
    case 'embedding': return ['embedding']
    case 'reranking': return ['reranking']
    case 'audio': return ['speech']
    case 'safety': return ['guard']
    case 'image': return ['image']
    case 'decision': return ['decision']
    case 'router': return ['chat', 'code', 'vision', 'media', 'routing']
    default: return ['chat']
  }
}

function normalizeZenEntry(id, meta, status) {
  const family = meta.family || (id.startsWith('enso') ? 'enso' : id.startsWith('kai') ? 'kai' : 'zen')
  return {
    id,
    name: meta.fullName || id,
    ...meta,
    family,
    architecture: meta.architecture || meta.specs?.arch || 'Transformer',
    revision: meta.revision || 'main',
    checksum: meta.checksum ?? null,
    hfRepo: meta.hfRepo ?? null,
    license: meta.license || 'Apache-2.0',
    capabilities: defaultCapabilitiesFor(meta),
    contextLength: meta.contextLength ?? meta.context ?? null,
    backendCompatibility: defaultBackendCompatibilityFor(meta),
    availability: meta.availability || 'remote',
    deprecated: Boolean(meta.deprecated),
    hiddenInPicker: Boolean(meta.hiddenInPicker),
    provider: 'Hanzo',
    status,
  }
}

/**
 * Build Zen model entries by merging gateway-discovered models with catalog metadata.
 * Models in gateway but not in catalog still appear (minimal info).
 * Models in catalog with contactSales=true or preservePinned=true appear even if not in gateway
 * (pinned historical Zen 6 flagships stay resolvable without silent weight substitution).
 */
export function buildZenModels(enabledIds) {
  const seen = new Set()
  const zenModels = []

  // 1. All enabled models from gateway (enriched with catalog if available)
  for (const id of enabledIds) {
    seen.add(id)
    const meta = zenCatalog[id]
    if (meta) {
      zenModels.push(normalizeZenEntry(id, meta, meta.deprecated ? 'deprecated' : 'available'))
    } else {
      // Gateway has it but no catalog entry — still serve it (minimal)
      console.warn(`[sync] Model ${id} in gateway but not in catalog — serving minimal`)
      zenModels.push(normalizeZenEntry(id, {
        fullName: id,
        description: `Zen model: ${id}`,
        features: [],
        tier: 'pro',
        generation: id.startsWith('zen7')
          ? 'zen7'
          : id.startsWith('zen6')
            ? 'zen6'
            : id.startsWith('zen4')
              ? 'zen4'
              : id.startsWith('zen3')
                ? 'zen3'
                : 'foundation',
        category: 'chat',
        availability: 'remote',
      }, 'available'))
    }
  }

  // 2. Catalog-only models not in gateway (e.g. zen5 early access, pinned historical Zen 6 flagships)
  for (const [id, meta] of Object.entries(zenCatalog)) {
    if (seen.has(id)) continue
    if (meta.contactSales) {
      zenModels.push(normalizeZenEntry(id, meta, 'contact-sales'))
    } else if (meta.preservePinned) {
      // Pinned historical Zen 6 flagship IDs stay resolvable for backwards compatibility,
      // hidden from default pickers and never silently substituted with incompatible weights.
      zenModels.push(normalizeZenEntry(id, { ...meta, deprecated: true, hiddenInPicker: true }, 'deprecated'))
    }
  }

  return zenModels
}

/**
 * Filter models for default picker presentation.
 * Excludes hiddenInPicker / deprecated models unless explicitly requested.
 */
export function filterPickerModels(models, opts = {}) {
  const { includeHidden = false, availability = null, pickerGroup = null } = opts
  return models.filter(m => {
    if (!includeHidden && (m.hiddenInPicker || m.deprecated)) return false
    if (availability && m.availability !== availability) return false
    if (pickerGroup && m.pickerGroup !== pickerGroup) return false
    return true
  })
}

/**
 * Resolve a Zen model by exact id (or explicit alias).
 * Never substitutes a pinned historical ID with a different weight family.
 */
export function resolveZenModel(models, rawId) {
  if (!rawId || typeof rawId !== 'string') return null
  const id = rawId.trim().toLowerCase()
  return models.find(m => m.id === id || m.aliases?.includes(id)) || null
}

/**
 * Prose for the labs' models, keyed by the id the gateway routes. A name and a
 * description and nothing else — what a model IS and what it COSTS come from the
 * gateway, so nothing here can put a model on the page or change its price.
 */
async function fetchThirdPartyProse() {
  try {
    const res = await fetchWithTimeout(OPENROUTER_API)
    if (!res.ok) throw new Error(`${res.status}`)
    const { data } = await res.json()
    const prose = new Map()
    for (const m of data || []) {
      if (!m?.id) continue
      prose.set(m.id, { name: (m.name || '').trim() || null, description: plain(m.description) })
    }
    console.log(`[sync] Prose for ${prose.size} lab models`)
    return prose
  } catch (err) {
    console.error('[sync] Prose fetch failed:', err.message)
    return new Map()
  }
}

/**
 * Prose as a page can render it: markdown links become their own text and bare
 * URLs are dropped. A description written for someone else's site carries their
 * links, and a static page renders neither the markup nor the link — it prints
 * both, verbatim, in the middle of a sentence.
 */
function plain(text) {
  if (typeof text !== 'string') return null
  const out = text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
  return out || null
}

/** A readable name for an id no prose describes: the model half, as written. */
function nameFromId(id) {
  const tail = id.slice(id.indexOf('/') + 1)
  return tail || id
}

/**
 * The labs' half of the gateway listing: every `vendor/model` route, carrying the
 * context and price the gateway states, named and described where prose has it.
 */
function buildThirdPartyModels(gateway, prose) {
  return gateway
    .filter(m => m.id.includes('/'))
    .map(m => {
      const p = prose.get(m.id)
      return {
        id: m.id,
        name: p?.name || nameFromId(m.id),
        provider: deriveProvider(m.id),
        description: p?.description || null,
        context: m.context_window || null,
        pricing: m.pricing ? { input: m.pricing.input ?? null, output: m.pricing.output ?? null } : null,
        modalities: m.supports_vision ? ['text', 'vision'] : ['text'],
        status: 'available',
        availability: 'remote',
        deprecated: false,
        hiddenInPicker: false,
        category: 'third-party',
      }
    })
}

function deriveProvider(id) {
  if (!id || !id.includes('/')) return 'Unknown'
  const prefix = id.split('/')[0]
  const map = {
    'openai': 'OpenAI', 'anthropic': 'Anthropic', 'google': 'Google',
    'meta-llama': 'Meta', 'mistralai': 'Mistral', 'deepseek': 'DeepSeek',
    'qwen': 'Qwen', 'cohere': 'Cohere', 'x-ai': 'xAI',
    'microsoft': 'Microsoft', 'nvidia': 'NVIDIA', 'perplexity': 'Perplexity',
    'amazon': 'Amazon', 'databricks': 'Databricks', 'ai21': 'AI21',
    'together': 'Together', 'fireworks': 'Fireworks', 'groq': 'Groq',
  }
  return map[prefix] || prefix.charAt(0).toUpperCase() + prefix.slice(1)
}

function buildProviders(thirdParty) {
  const providers = {}
  for (const m of thirdParty) {
    if (!providers[m.provider]) providers[m.provider] = { total: 0, models: [] }
    providers[m.provider].total++
    providers[m.provider].models.push(m.id)
  }
  return providers
}

// ── Main sync ───────────────────────────────────────────────────────────

/**
 * Run full sync: read the gateway, dress it in prose, write to disk.
 * Accepts previousData to preserve each half on upstream failure.
 */
export async function runSync(previousData = null) {
  console.log('[sync] starting...')

  // 1. The gateway listing — both halves of the catalog, and every price.
  const gateway = await fetchGateway()
  const enabledIds = gateway.filter(m => !m.id.includes('/')).map(m => m.id)

  // If gateway is down, preserve previous zen data
  let zenModels
  if (enabledIds.length === 0 && previousData?.zenModels?.length > 0) {
    console.warn('[sync] Gateway returned 0 models — preserving previous Zen data')
    zenModels = previousData.zenModels
  } else {
    zenModels = buildZenModels(enabledIds)
  }

  // 2. The labs' half, dressed in prose.
  let thirdPartyModels = buildThirdPartyModels(gateway, await fetchThirdPartyProse())
  if (thirdPartyModels.length === 0 && previousData?.thirdPartyModels?.length > 0) {
    console.warn('[sync] Gateway listed no lab models — preserving previous third-party data')
    thirdPartyModels = previousData.thirdPartyModels
  }

  // 3. Build output
  const providers = buildProviders(thirdPartyModels)

  // Filter families to only include models that are actually available or in catalog
  const allModelIds = new Set(zenModels.map(m => m.id))
  const families = zenFamilies.map(f => ({
    ...f,
    models: f.models.filter(id => allModelIds.has(id)),
  })).filter(f => f.models.length > 0)

  const data = {
    updated: new Date().toISOString(),
    summary: {
      zenModels: zenModels.length,
      thirdPartyModels: thirdPartyModels.length,
      totalModels: zenModels.length + thirdPartyModels.length,
      providers: Object.keys(providers).length,
      families: families.length,
      categories: [...new Set(zenModels.map(m => m.category))],
      generations: [...new Set(zenModels.map(m => m.generation).filter(Boolean))],
    },
    zenModels,
    thirdPartyModels,
    families,
    pickerGroups: PICKER_GROUPS,
    providers,
  }

  // Write to disk
  await mkdir(dirname(DATA_FILE), { recursive: true })
  await writeFile(DATA_FILE, JSON.stringify(data, null, 2))
  console.log(`[sync] wrote ${DATA_FILE}`)
  console.log(`[sync] Zen: ${zenModels.length} | Third-party: ${thirdPartyModels.length} | Total: ${data.summary.totalModels}`)

  return data
}

// Run standalone
if (import.meta.url === `file://${process.argv[1]}`) {
  runSync().then(() => process.exit(0)).catch(err => {
    console.error(err)
    process.exit(1)
  })
}
