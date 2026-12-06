<script setup lang="ts">
import { CATEGORY_VAR } from '../lib/colors'

/** Общие SVG-паттерны формулы: штриховка «план» и «временная». Подключается один раз на странице. */
const cats = Object.entries(CATEGORY_VAR)
</script>

<template>
  <Teleport to="body">
  <svg width="0" height="0" class="tisi-print-keep absolute" aria-hidden="true" focusable="false">
    <defs>
      <pattern v-for="[k, c] in cats" :id="`tisi-hatch-${k}`" :key="k" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="5" height="5" :fill="c" fill-opacity="0.12" />
        <line x1="0" y1="0" x2="0" y2="5" :stroke="c" stroke-width="2" stroke-opacity="0.75" />
      </pattern>
    </defs>
  </svg>
  </Teleport>
</template>
