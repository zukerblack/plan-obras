/// <reference types="vite/client" />
import type { PlanObrasApi } from '../../preload'

declare global {
  interface Window {
    api: PlanObrasApi
  }
}
