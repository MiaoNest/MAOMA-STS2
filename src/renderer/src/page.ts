import type { LauncherState, PageKey } from '../../shared/types'

export interface PageProps {
  state: LauncherState
  go: (page: PageKey) => void
}
