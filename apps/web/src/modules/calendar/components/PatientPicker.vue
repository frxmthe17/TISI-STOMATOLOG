<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { refDebounced } from '@vueuse/core'
import { X, AlertTriangle } from 'lucide-vue-next'
import { formatPhone } from '@tisi/ui'
import type { PatientListItem } from '@tisi/contracts'
import { usePatientSearch } from '@/modules/patients/api/patients'

/** Выбор пациента по ФИО/телефону/карте (поиск PAT-011). */
const model = defineModel<{ id: string; display_name: string } | null>({ required: true })
defineProps<{ id?: string; invalid?: boolean }>()
const { t } = useI18n()
const text = ref('')
const q = refDebounced(text, 250)
const results = usePatientSearch(q)
const open = ref(false)
const active = ref(0)
watch(results.data, () => { active.value = 0 })

function onBlur() { setTimeout(() => { open.value = false }, 150) }
function choose(p: PatientListItem) { model.value = { id: p.id, display_name: p.display_name }; text.value = ''; open.value = false }
function onKey(e: KeyboardEvent) {
  const list = results.data.value ?? []
  if (e.key === 'ArrowDown') { active.value = Math.min(active.value + 1, list.length - 1); e.preventDefault() }
  if (e.key === 'ArrowUp') { active.value = Math.max(active.value - 1, 0); e.preventDefault() }
  if (e.key === 'Enter' && list[active.value]) { choose(list[active.value]!); e.preventDefault() }
  if (e.key === 'Escape') open.value = false
}
</script>

<template>
  <div v-if="model" class="flex h-(--control-h) items-center justify-between gap-2 rounded-md border border-line-selected bg-selected px-3">
    <span class="truncate text-body-lg font-medium text-fg">{{ model.display_name }}</span>
    <button type="button" class="rounded-sm p-1 text-fg-secondary hover:bg-subtle focus-visible:focus-ring" :aria-label="t('common.cancel')" @click="model = null"><X class="size-4" /></button>
  </div>
  <div v-else class="relative">
    <input
      :id="id" v-model="text" type="search" role="combobox" :aria-expanded="open && !!results.data.value?.length" aria-autocomplete="list" autocomplete="off"
      :placeholder="t('calendar.create.patientSearch')" :aria-invalid="invalid || undefined"
      class="h-(--control-h) w-full rounded-md border border-line-input bg-surface px-3 text-body-lg text-fg placeholder:text-fg-muted focus-visible:focus-ring aria-invalid:border-line-danger"
      @focus="open = true" @input="open = true" @keydown="onKey" @blur="onBlur"
    />
    <ul v-if="open && results.data.value?.length" role="listbox" class="absolute z-overlay mt-1 max-h-72 w-full overflow-auto rounded-lg border border-line-subtle bg-raised py-1 shadow-md">
      <li v-for="(p, i) in results.data.value" :key="p.id" role="option" :aria-selected="i === active" :class="['cursor-pointer px-3 py-2', i === active ? 'bg-subtle' : '']" @mousedown.prevent="choose(p)" @mouseenter="active = i">
        <p class="flex items-center gap-1 text-body font-medium text-fg">{{ p.display_name }}<AlertTriangle v-if="p.has_medical_alerts" class="size-3.5 text-fg-danger" aria-hidden="true" /></p>
        <p class="text-caption text-fg-muted tabular">№{{ p.card_number }} · {{ formatPhone(p.phone_primary) }}</p>
      </li>
    </ul>
  </div>
</template>
