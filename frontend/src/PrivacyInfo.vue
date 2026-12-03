<script setup lang="ts">
const policyLink = (() => {
  try {
    const url = new URL(import.meta.env.VITE_PRIVACY_POLICY_URL, window.location.origin)
    return import.meta.env.VITE_PRIVACY_POLICY_URL && ['https:', 'http:'].includes(url.protocol) ? url.href : ''
  } catch { return '' }
})()
const operator = import.meta.env.VITE_PRIVACY_OPERATOR as string | undefined
const contact = import.meta.env.VITE_PRIVACY_CONTACT as string | undefined
</script>

<template>
  <div class="sport-privacy">
    <p v-if="operator">Оператор персональных данных — {{ operator }}.</p>
    <p v-if="contact">Контакты оператора — {{ contact }}.</p>
    <a v-if="policyLink" class="text-button sport-link" :href="policyLink" target="_blank" rel="noopener noreferrer">Открыть политику конфиденциальности</a>
    <p v-else class="muted">Оператор ещё не опубликовал политику конфиденциальности для этой сборки.</p>
  </div>
</template>
