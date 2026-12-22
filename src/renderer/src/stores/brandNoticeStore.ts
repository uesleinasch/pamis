import { create } from 'zustand'

interface BrandNoticeState {
  open: boolean
  show: () => void
  hide: () => void
}

export const useBrandNoticeStore = create<BrandNoticeState>((set) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false })
}))
