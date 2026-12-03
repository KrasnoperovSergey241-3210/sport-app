<script setup lang="ts">
import { ref } from 'vue'
import { pinPattern, type Pin } from './lib/pin'

const props = defineProps<{ pin: Pin; pending: boolean }>()
const emit = defineEmits<{ signOut: [] }>()
const value = ref('')
const error = ref('')
const busy = ref(false)
const confirmExit = ref(false)

async function submit() {
  busy.value = true
  error.value = ''
  try { await props.pin.unlock(value.value) }
  catch (failure) { error.value = (failure as Error).message }
  finally { busy.value = false; value.value = '' }
}
</script>

<template>
  <main class="surface form-panel auth-form">
    <h1>Пульс заблокирован</h1>
    <form class="form-stack" @submit.prevent="submit">
      <label>PIN<input v-model="value" type="password" inputmode="numeric" autocomplete="off" :pattern="pinPattern" maxlength="8" required autofocus /></label>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <button type="submit" class="button primary" :disabled="busy">Разблокировать</button>
      <button v-if="!confirmExit" type="button" class="button secondary" :disabled="busy" @click="pending ? confirmExit = true : emit('signOut')">Выйти из аккаунта</button>
      <div v-else class="form-stack">
        <p class="inline-note" role="alert">Неотправленная самооценка будет удалена из этой вкладки при выходе.</p>
        <div class="sport-options"><button type="button" class="button secondary" @click="confirmExit = false">Остаться</button><button type="button" class="button sport-danger" @click="emit('signOut')">Выйти из аккаунта</button></div>
      </div>
    </form>
  </main>
</template>
