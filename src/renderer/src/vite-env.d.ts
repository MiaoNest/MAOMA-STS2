/// <reference types="vite/client" />

import type { MaomaApi } from '../../shared/types'

declare global {
  interface Window {
    maoma?: MaomaApi
  }
}

export {}
