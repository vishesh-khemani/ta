<script setup>
import { computed, ref, watch, onMounted, onUnmounted, unref } from 'vue'
import { useNav, useSlideContext } from '@slidev/client'

const props = defineProps({
  question:     { type: String, required: true },
  type:         { type: String, default: 'open-ended' },
  choices:      { type: [Array, String], default: () => [] },
  multi_select: { type: Boolean, default: false },
  language:     { type: String, default: '' },
  starter_code: { type: String, default: '' },
  code:         { type: String, default: '' },
  minutes:      { type: Number, default: 0 },
  server:       { type: String, default: () => import.meta.env?.DEV ? '/poll-api' : (import.meta.env?.VITE_POLL_SERVER ?? 'http://localhost:3004') },
})

const pollDirectUrl = import.meta.env?.VITE_POLL_SERVER ?? 'https://poll.visheshk.org'

const normalizedChoices = computed(() =>
  Array.isArray(props.choices)
    ? props.choices
    : props.choices.split(',').map(c => c.trim()).filter(Boolean)
)

const normalizedType = computed(() => props.type === 'code' ? 'coding' : props.type)

// A code snippet (e.g. for "What does this code print?") is appended to the
// question as a fenced block, so students and screen readers get it on the
// poll page, not only on the slide.
const snippet = computed(() => props.code.replace(/^\s*\n|\s+$/g, ''))
const questionText = computed(() => {
  const code = snippet.value
  if (!code) return props.question
  const fence = code.includes('```') ? '~~~' : '```'
  return `${props.question}\n\n${fence}${props.language}\n${code}\n${fence}`
})

function onMessage(e) {
  if (e.data?.type === 'POLL_AUTH_TOKEN' && e.data.token) {
    sessionStorage.setItem('slides_token', e.data.token)
  }
}
onMounted(() => window.addEventListener('message', onMessage))
onUnmounted(() => window.removeEventListener('message', onMessage))

const isAdmin = computed(() => {
  const token = sessionStorage.getItem('slides_token')
  if (!token) return false
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    return !!payload.is_admin
  } catch {
    return false
  }
})

const { currentPage } = useNav()
const { $page } = useSlideContext()

const isLive = ref(false)

// The time estimate on the Start button, e.g. "5 min" or "2:30 min"
const estimateText = computed(() => {
  const m = props.minutes
  if (!m) return ''
  if (Number.isInteger(m)) return `${m} min`
  const secs = Math.round(m * 60)
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')} min`
})

watch(currentPage, async (page) => {
  if (page === unref($page) && isLive.value && !await isQuestionLive()) {
    isLive.value = false
  }
})

async function isQuestionLive() {
  const token = sessionStorage.getItem('slides_token')
  try {
    const res = await fetch(`${props.server}/api/poll/question`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
    if (!res.ok) return false
    const { liveQuestion } = await res.json()
    const q = liveQuestion?.question
    return !!q && q.question_text === questionText.value.trim() && q.type === normalizedType.value
  } catch {
    return false
  }
}

const pollStatus = ref(null)
let pollStatusTimer = null

async function makeLive() {
  clearTimeout(pollStatusTimer)
  pollStatus.value = null

  const question = { type: normalizedType.value, question_text: questionText.value }
  if (props.minutes) question.minutes = props.minutes
  if (normalizedType.value === 'multiple-choice') {
    question.choices = normalizedChoices.value
    if (props.multi_select) question.multi_select = true
  }
  if (normalizedType.value === 'coding') {
    question.language = props.language
    if (props.starter_code) question.starter_code = props.starter_code
  }

  const token = sessionStorage.getItem('slides_token')
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }

  try {
    const res = await fetch(`${props.server}/api/poll/question`, {
      method: 'POST', headers, body: JSON.stringify(question),
    })
    if (res.ok) {
      if (await isQuestionLive()) {
        isLive.value = true
        const url = new URL(`${pollDirectUrl}/poll/`)
        if (token) url.searchParams.set('token', token)
        window.open(url.toString(), '_blank', 'noopener')
      }
    } else {
      const data = await res.json().catch(() => ({}))
      pollStatus.value = { success: false, message: data.error === 'forbidden' ? 'Not authorized' : 'Failed to go live' }
      pollStatusTimer = setTimeout(() => pollStatus.value = null, 3000)
    }
  } catch {
    pollStatus.value = { success: false, message: 'Network error' }
    pollStatusTimer = setTimeout(() => pollStatus.value = null, 3000)
  }
}
</script>

<template>
  <div style="position: relative; width: 100%; height: 85%;">

    <!-- Question display for all users -->
    <div
      style="width: 100%; height: 100%; overflow-y: auto; box-sizing: border-box; padding: 24px 32px; font-family: inherit;"
    >
      <div style="font-size: 1.25rem; line-height: 1.5; margin-bottom: 20px; white-space: pre-wrap;">🙋 {{ question }}</div>

      <!-- Code snippet the question is about -->
      <pre
        v-if="snippet"
        style="background: #1e1e2e; color: #cdd6f4; border-radius: 8px; padding: 14px 16px; overflow-x: auto; font-family: 'Menlo', 'Consolas', 'Monaco', monospace; font-size: 0.875rem; line-height: 1.5; white-space: pre; margin: 0 0 16px;"
      ><code>{{ snippet }}</code></pre>

      <!-- Multiple choice -->
      <div
        v-if="normalizedType === 'multiple-choice' && multi_select"
        style="color: #64748b; font-size: 0.9rem; margin-bottom: 8px;"
      >Select all that apply</div>
      <ul
        v-if="normalizedType === 'multiple-choice'"
        style="list-style: none; padding: 0; display: flex; flex-direction: column; gap: 8px;"
      >
        <li
          v-for="(choice, i) in normalizedChoices"
          :key="i"
          style="display: flex; align-items: center; gap: 12px; padding: 12px 16px; border: 2px solid #e2e8f0; border-radius: 8px; font-size: 0.95rem; background: #fff;"
        >
          <span style="font-weight: 700; color: #94a3b8; min-width: 24px; font-size: 0.9rem; flex-shrink: 0;">{{ String.fromCharCode(65 + i) }}.</span>
          <span>{{ choice }}</span>
        </li>
      </ul>

      <!-- Coding starter code -->
      <pre
        v-if="normalizedType === 'coding' && starter_code"
        style="background: #1e1e2e; color: #cdd6f4; border-radius: 8px; padding: 14px 16px; overflow-x: auto; font-family: 'Menlo', 'Consolas', 'Monaco', monospace; font-size: 0.875rem; line-height: 1.5; white-space: pre; margin-top: 8px;"
      ><code>{{ starter_code }}</code></pre>
    </div>

    <!-- Admin controls -->
    <div style="position: absolute; top: 8px; right: 8px; display: flex; flex-direction: column; gap: 4px; align-items: flex-end;">
      <button
        v-if="isAdmin && !isLive"
        @click="makeLive"
        style="background: #3b82f6; color: white; font-size: 0.75rem; font-weight: 600; padding: 2px 10px; border-radius: 4px; border: none; cursor: pointer;"
      >
        Start<template v-if="estimateText"> · {{ estimateText }}</template>
      </button>
      <span
        v-if="pollStatus"
        :style="`background: ${pollStatus.success ? '#22c55e' : '#ef4444'}; color: white; font-size: 0.7rem; font-weight: 500; padding: 2px 8px; border-radius: 4px; pointer-events: none;`"
      >
        {{ pollStatus.message }}
      </span>
    </div>

  </div>
</template>
