<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import Dialog from 'primevue/dialog'
import { FileText, ImagePlus, Trash2, Upload } from 'lucide-vue-next'
import { AppButton, cn } from '@tisi/ui'
import type { FileCategory, PatientFileItem } from '@tisi/contracts'
import { useSessionStore } from '@/stores/session'
import { useNotify } from '@/composables/useToast'
import { useApiErrorMessage } from '@/composables/useApiErrorMessage'
import { dateIn } from '@/utils/dates'
import { useDeleteFile, usePatientFiles, useUploadFile, viewUrl } from '@/modules/files/api'

/** Снимки и фото, привязанные к зубу (FILE-005): прицельный, ОПТГ, фото, документ. Перетаскивание или выбор файла. */
const props = defineProps<{ patientId: string; tooth: number; readOnly: boolean }>()
const { t } = useI18n()
const session = useSessionStore()
const notify = useNotify()
const errMsg = useApiErrorMessage()
const tz = computed(() => session.branch?.timezone)
const canUpload = computed(() => session.can('patients.file.upload') && !props.readOnly)

const files = usePatientFiles(() => props.patientId, () => props.tooth)
const upload = useUploadFile(() => props.patientId)
const del = useDeleteFile(() => props.patientId)
const CATEGORIES: FileCategory[] = ['periapical', 'bitewing', 'opg', 'intraoral_photo', 'document']
const category = ref<FileCategory>('periapical')
const progress = ref<number | null>(null)
const over = ref(false)
const input = ref<HTMLInputElement>()

/** Ссылки на просмотр короткоживущие — берём по требованию и кэшируем на время жизни панели. */
const urls = ref<Record<string, string>>({})
async function urlOf(f: PatientFileItem) {
  if (!urls.value[f.file_id]) urls.value[f.file_id] = (await viewUrl(f.file_id)).url
  return urls.value[f.file_id]!
}
const thumbs = computed(() => (files.data.value ?? []).map((f) => { if (f.mime_type.startsWith('image/')) void urlOf(f); return f }))

async function send(list: FileList | File[] | null | undefined) {
  for (const file of [...(list ?? [])]) {
    progress.value = 0
    try {
      await upload.mutateAsync({ file, tooth: props.tooth, category: file.type === 'application/pdf' ? 'document' : category.value, onProgress: (p) => { progress.value = p } })
      notify.success(t('chart.files.uploaded'), `${props.tooth} · ${file.name}`)
    } catch (e) { notify.error(errMsg(e)) }
  }
  progress.value = null
  if (input.value) input.value.value = ''
}
function onDrop(e: DragEvent) { over.value = false; if (canUpload.value) void send(e.dataTransfer?.files) }

const open = ref<PatientFileItem | null>(null)
async function view(f: PatientFileItem) {
  const url = await urlOf(f)
  if (f.mime_type.startsWith('image/')) open.value = f
  else window.open(url, '_blank', 'noopener')
}
async function remove(f: PatientFileItem) {
  if (!window.confirm(t('chart.files.confirmDelete', { name: f.original_name }))) return
  try { await del.mutateAsync(f.file_id); open.value = null; notify.info(t('chart.files.deleted')) } catch (e) { notify.error(errMsg(e)) }
}
onBeforeUnmount(() => { urls.value = {} })
</script>

<template>
  <div class="flex flex-col gap-3 p-4" @dragover.prevent="over = canUpload" @dragleave="over = false" @drop.prevent="onDrop">
    <div v-if="canUpload" :class="cn('flex flex-col gap-2 rounded-lg border border-dashed p-3 transition-colors duration-(--duration-fast)', over ? 'border-(--color-border-selected) bg-selected' : 'border-line')">
      <div class="flex flex-wrap gap-1.5">
        <button v-for="c in CATEGORIES" :key="c" type="button" :aria-pressed="category === c"
          :class="cn('rounded-full border px-2.5 py-0.5 text-caption', category === c ? 'border-transparent bg-action-primary text-fg-on-accent' : 'border-line text-fg-secondary hover:border-fg-muted')"
          @click="category = c">{{ t(`chart.files.category.${c}`) }}</button>
      </div>
      <AppButton size="sm" :icon="Upload" :loading="progress !== null" @click="input?.click()">{{ t('chart.files.upload') }}</AppButton>
      <p class="text-center text-caption text-fg-muted">{{ t('chart.files.dropHint') }}</p>
      <div v-if="progress !== null" class="h-1 overflow-hidden rounded-full bg-subtle"><div class="h-full bg-action-primary transition-[width]" :style="{ width: `${Math.round(progress * 100)}%` }" /></div>
      <input ref="input" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple class="sr-only" @change="send(($event.target as HTMLInputElement).files)" />
    </div>

    <p v-if="files.isPending.value" class="text-body text-fg-muted">{{ t('common.loading') }}</p>
    <ul v-else-if="thumbs.length" v-auto-animate class="grid grid-cols-2 gap-2">
      <li v-for="f in thumbs" :key="f.file_id">
        <button type="button" class="group block w-full overflow-hidden rounded-md border border-line-subtle bg-subtle text-left focus-visible:focus-ring" :aria-label="`${t(`chart.files.category.${f.category}`)}, ${f.original_name}`" @click="view(f)">
          <div class="flex aspect-[4/3] items-center justify-center overflow-hidden bg-black/80">
            <img v-if="f.mime_type.startsWith('image/') && urls[f.file_id]" :src="urls[f.file_id]" alt="" class="size-full object-cover transition-transform duration-(--duration-base) group-hover:scale-105" />
            <FileText v-else class="size-8 text-white/70" aria-hidden="true" />
          </div>
          <p class="truncate px-2 pt-1 text-caption font-medium text-fg">{{ t(`chart.files.category.${f.category}`) }}</p>
          <p class="truncate px-2 pb-1 text-caption text-fg-muted tabular">{{ dateIn(f.taken_at, tz, 'd MMM yyyy') }}</p>
        </button>
      </li>
    </ul>
    <div v-else class="flex flex-col items-center gap-1 py-4 text-center text-body text-fg-muted">
      <ImagePlus class="size-6" aria-hidden="true" />{{ t('chart.files.empty') }}
    </div>

    <Dialog :visible="!!open" modal :header="open ? `${tooth} · ${t(`chart.files.category.${open.category}`)}` : ''" :style="{ width: 'min(960px, calc(100vw - 24px))' }" @update:visible="(v) => !v && (open = null)">
      <img v-if="open && urls[open.file_id]" :src="urls[open.file_id]" :alt="open.original_name" class="mx-auto max-h-[70vh] rounded-md bg-black object-contain" />
      <p v-if="open" class="mt-2 text-caption text-fg-muted">{{ open.original_name }} · {{ dateIn(open.taken_at, tz, 'd MMMM yyyy, HH:mm') }} · {{ open.created_by.name }}</p>
      <template v-if="open && canUpload" #footer>
        <AppButton variant="danger" :icon="Trash2" :loading="del.isPending.value" @click="remove(open)">{{ t('chart.files.delete') }}</AppButton>
      </template>
    </Dialog>
  </div>
</template>
