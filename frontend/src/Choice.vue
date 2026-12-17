<script setup lang="ts">
import { reactive } from 'vue'
import Icon from './Icon.vue'

defineProps<{ question: string; name: string; help?: string; noLabel?: string; yesLabel?: string }>()
const model = defineModel<unknown>()

const openMap = reactive<Record<string, boolean>>({})
const heights = reactive<Record<string, number>>({})
const animating = reactive<Record<string, boolean>>({})
const bodyRefs = reactive<Record<string, HTMLElement>>({})

function setBodyRef(key: string, el: unknown) {
  if (el instanceof HTMLElement) bodyRefs[key] = el
}

function toggle(key: string, bodyEl: HTMLElement | null) {
  if (!bodyEl || animating[key]) return
  const isOpen = !!openMap[key]
  animating[key] = true

  if (isOpen) {
    const start = bodyEl.scrollHeight
    heights[key] = start
    requestAnimationFrame(() => {
      heights[key] = 0
    })
    bodyEl.addEventListener('transitionend', () => {
      openMap[key] = false
      animating[key] = false
    }, { once: true })
  } else {
    openMap[key] = true
    heights[key] = 0
    const target = bodyEl.scrollHeight
    requestAnimationFrame(() => {
      heights[key] = target
    })
    bodyEl.addEventListener('transitionend', () => {
      heights[key] = target
      animating[key] = false
    }, { once: true })
  }
}

function bodyStyle(key: string) {
  const open = !!openMap[key]
  const h = heights[key]
  return {
    height: h !== undefined ? `${h}px` : (open ? 'auto' : '0px'),
    opacity: open ? '1' : '0',
  }
}
</script>

<template>
  <fieldset class="question-row">
    <legend class="sr-only">{{ question }}</legend>
    <div class="choice-row">
      <span class="question-copy" aria-hidden="true">{{ question }}</span>
      <div class="binary">
        <label
          v-for="item in [{ value: true, label: yesLabel || 'Да' }, { value: false, label: noLabel || 'Нет' }]"
          :key="String(item.value)"
          class="option"
        >
          <input v-model="model" type="radio" :name="name" :value="item.value" />
          <span>{{ item.label }}</span>
        </label>
      </div>
    </div>
    <template v-if="help">
      <button
        type="button"
        class="choice-help-toggle"
        :class="{ 'is-open': openMap['help'] }"
        :aria-expanded="openMap['help']"
        @click="toggle('help', bodyRefs['help'])"
      >
        <span class="choice-help-arrow" aria-hidden="true"></span>
        <span class="choice-help-icon"><Icon name="info" :size="16" /></span>
        <span>Пояснение</span>
      </button>
      <div
        :ref="(el) => setBodyRef('help', el)"
        class="choice-help-body"
        :style="bodyStyle('help')"
      >
        <p class="question-help-text">{{ help }}</p>
      </div>
    </template>
  </fieldset>
</template>