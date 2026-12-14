<script setup lang="ts">
import { computed, nextTick, ref, useId } from 'vue'
import Icon from './Icon.vue'
import type { SportItem } from './api/client'

const props = defineProps<{ sports: SportItem[]; savedName?: string; disabled?: boolean }>()
const selected = defineModel<string>({ required: true })
const input = ref<HTMLInputElement>()
const id = useId()
const open = ref(false)
const query = ref<string | null>(null)
const active = ref(-1)
const other = { value: 'other', label: 'Другой вид спорта' }
const normalize = (value: string) => value.trim().replace(/\s+/gu, ' ').toLocaleLowerCase('ru').replaceAll('ё', 'е')
const label = computed(() => {
  if (selected.value === other.value) return other.label
  if (!selected.value) return ''
  return props.sports.find((item) => String(item.id) === selected.value)?.name ?? props.savedName ?? ''
})
const matches = computed(() => {
  const search = normalize(query.value ?? '')
  return props.sports.filter(({ name }) => normalize(name).includes(search)).map(({ id, name }) => ({ value: String(id), label: name }))
})
const options = computed(() => [...matches.value, other])
const optionId = (index: number) => `${id}-sport-${index}`

function close() {
  open.value = false
  query.value = null
  active.value = -1
}

function choose(value: string) {
  selected.value = value
  close()
}

function search(event: Event) {
  query.value = (event.target as HTMLInputElement).value
  active.value = -1
  open.value = true
}

function clear() {
  selected.value = ''
  query.value = ''
  active.value = -1
  open.value = true
  input.value?.focus()
}

async function navigate(event: KeyboardEvent) {
  if (event.key === 'Escape' && open.value) {
    event.preventDefault()
    close()
  } else if (event.key === 'Enter' && open.value) {
    event.preventDefault()
    const option = options.value[active.value]
    if (option) choose(option.value)
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    open.value = true
    const count = options.value.length
    active.value = event.key === 'ArrowDown' ? (active.value + 1) % count : (active.value > 0 ? active.value - 1 : count - 1)
    await nextTick()
    document.getElementById(optionId(active.value))?.scrollIntoView({ block: 'nearest' })
  }
}
</script>

<template>
  <div class="sport-picker" @focusout="!($event.currentTarget as HTMLElement).contains($event.relatedTarget as Node | null) && close()">
    <label :for="`${id}-input`">Вид спорта</label>
    <div class="sport-picker-field">
      <input :id="`${id}-input`" ref="input" type="text" autocomplete="off" role="combobox" aria-autocomplete="list"
        :aria-expanded="open" :aria-controls="open ? `${id}-options` : undefined"
        :aria-activedescendant="open && active >= 0 ? optionId(active) : undefined" :disabled="disabled"
        :value="query ?? label" placeholder="Найдите вид спорта" @focus="open = true" @click="open = true" @input="search" @keydown="navigate" />
      <button v-if="label || query" type="button" class="sport-picker-clear" aria-label="Очистить вид спорта" :disabled="disabled" @click="clear"><Icon name="x" :size="17" /></button>
    </div>
    <div v-if="open" class="sport-picker-popup">
      <p v-if="!matches.length && query" class="sport-picker-empty" role="status">Совпадений нет.</p>
      <ul :id="`${id}-options`" class="sport-picker-options" role="listbox" aria-label="Виды спорта">
        <li v-for="(option, index) in options" :id="optionId(index)" :key="option.value" role="option"
          :aria-selected="selected === option.value" :class="{ 'sport-option-active': index === active }"
          @pointerdown.prevent @click="choose(option.value)">{{ option.label }}</li>
      </ul>
    </div>
  </div>
</template>
