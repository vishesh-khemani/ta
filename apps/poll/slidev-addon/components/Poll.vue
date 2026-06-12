<script setup>
import { computed, ref, unref, onMounted, onUnmounted } from 'vue'
import { useNav, useSlideContext } from '@slidev/client'

const props = defineProps({
  question:     { type: String, required: true },
  type:         { type: String, default: 'open-ended' },
  choices:      { type: [Array, String], default: () => [] },
  language:     { type: String, default: '' },
  starter_code: { type: String, default: '' },
  server:       { type: String, default: () => import.meta.env.VITE_POLL_SERVER ?? 'http://localhost:3004' },
})

const normalizedChoices = computed(() =>
  Array.isArray(props.choices)
    ? props.choices
    : props.choices.split(',').map(c => c.trim()).filter(Boolean)
)

const { currentPage } = useNav()
const { $page } = useSlideContext()

const iframeError = ref(null)

const iframeSrc = computed(() => {
  if (currentPage.value !== unref($page)) return null
  iframeError.value = null
  const payload = { type: props.type, question_text: props.question }
  if (props.type === 'multiple-choice') payload.choices = normalizedChoices.value
  if (props.type === 'coding') {
    payload.language = props.language
    if (props.starter_code) payload.starter_code = props.starter_code
  }
  try {
    const q = btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    const url = new URL(`${props.server}/show/`)
    url.searchParams.set('q', q)
    const token = sessionStorage.getItem('slides_token')
    if (token) url.searchParams.set('token', token)
    return url.toString()
  } catch (e) {
    iframeError.value = `Poll encoding failed: ${e.message}. Check for non-ASCII characters in question or choices.`
    return null
  }
})

const pollStatus = ref(null)  // null | { success: boolean, message: string }
let pollStatusTimer = null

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

async function makeLive() {
  clearTimeout(pollStatusTimer)
  pollStatus.value = null

  const question = { type: props.type, question_text: props.question }
  if (props.type === 'multiple-choice') question.choices = normalizedChoices.value
  if (props.type === 'coding') {
    question.language = props.language
    if (props.starter_code) question.starter_code = props.starter_code
  }

  const token = sessionStorage.getItem('slides_token')
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }

  try {
    let res = await fetch(`${props.server}/api/poll/question`, {
      method: 'POST', headers, body: JSON.stringify(question),
    })

    if (res.status === 409) {
      const sessionRes = await fetch(`${props.server}/api/poll/session`, {
        method: 'POST', headers, body: JSON.stringify({ action: 'start' }),
      })
      if (!sessionRes.ok) {
        const data = await sessionRes.json().catch(() => ({}))
        pollStatus.value = { success: false, message: data.error === 'forbidden' ? 'Not authorized' : 'Failed to start session' }
        pollStatusTimer = setTimeout(() => pollStatus.value = null, 3000)
        return
      }
      res = await fetch(`${props.server}/api/poll/question`, {
        method: 'POST', headers, body: JSON.stringify(question),
      })
    }

    if (res.ok) {
      pollStatus.value = { success: true, message: 'Live!' }
    } else {
      const data = await res.json().catch(() => ({}))
      pollStatus.value = { success: false, message: data.error === 'forbidden' ? 'Not authorized' : 'Failed to go live' }
    }
  } catch {
    pollStatus.value = { success: false, message: 'Network error' }
  }

  pollStatusTimer = setTimeout(() => pollStatus.value = null, 3000)
}
</script>

<template>
  <div style="position: relative; width: 100%; height: 85%;">
    <div
      v-if="iframeError"
      style="width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; background: #fef2f2; color: #b91c1c; font-family: monospace; font-size: 0.85rem; padding: 1rem; box-sizing: border-box; border-radius: 4px;"
    >
      ⚠ {{ iframeError }}
    </div>
    <iframe
      v-else-if="iframeSrc"
      :src="iframeSrc"
      style="width: 100%; height: 100%; border: none; pointer-events: auto;"
    />
    <div style="position: absolute; top: 8px; right: 8px; display: flex; flex-direction: column; gap: 4px; align-items: flex-end;">
      <button
        v-if="isAdmin"
        @click="makeLive"
        style="background: #3b82f6; color: white; font-size: 0.75rem; font-weight: 600; padding: 2px 10px; border-radius: 4px; border: none; cursor: pointer;"
      >
        Poll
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
