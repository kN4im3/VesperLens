import { create } from 'zustand'

/** Shell-level UI state shared between pages: the assistant panel can be opened from anywhere. */
interface UiState {
  aiOpen: boolean
  /** Text to put in the assistant's composer the next time it renders. */
  aiPrompt: string
  openAi: (prompt?: string) => void
  closeAi: () => void
  consumeAiPrompt: () => void
}

export const useUiStore = create<UiState>((set) => ({
  aiOpen: false,
  aiPrompt: '',
  openAi: (prompt) => set({ aiOpen: true, aiPrompt: prompt ?? '' }),
  closeAi: () => set({ aiOpen: false }),
  consumeAiPrompt: () => set({ aiPrompt: '' }),
}))
