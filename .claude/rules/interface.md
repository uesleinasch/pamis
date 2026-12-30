---
paths:
  - "src/renderer/**/*"
---

## Conventions

- Pages: `*Page.tsx`; hooks: `useX.ts`; stores: `xStore.ts`. Components come from Ant Design; icons from `lucide-react`. shadcn, Radix and sonner were removed in F9-a: feedback goes through `App.useApp()` (`message`, `modal`).
- No global app store beyond the timer — screen data is fetched on demand inside hooks via `window.api`; cross-screen freshness comes from the `tasks:refresh` event, not shared state.
- Visual language: new UI work follows **`docs/design/guia-de-design.md`** and the prototype (skill
  `design-pamis`); no hex or Tailwind color classes (Tailwind stays for layout only).
  `docs/ui/14-design-tokens.md` maps where each token lives in `theme/`.
  `ui-ux/TickTask - Design System & Guia de Estilo.md` is the pre-antd intent, superseded by
  `docs/design/`.
  Fonts are Geist and Geist Mono from `@fontsource-variable/*` (`--font-sans`/`--font-mono`).
  The exception is Symbols Nerd Font (`assets/fonts/`, `@font-face` in `main.css`, licenses in
  `resources/licenses/nerd-fonts.txt`), used only by the terminal through `FONT_FAMILY_TERMINAL`.
  `main.css` declares `@layer theme, base, antd, components, utilities` and `main.tsx` wraps the app
  in `StyleProvider layer`, so antd styles sit in their own layer above Tailwind's preflight.
- New colors live in `src/renderer/src/theme/`: `tokens.ts` (palette + antd seed tokens) and
  `semantic.ts` (status, category, time leak, energy, charts, horizons), with a WCAG contrast test.
  `ThemeProvider` (mounted in `main.tsx`) wraps the app in antd's `ConfigProvider` + `App`, built by
  `buildTheme(mode, density)`. Preferences `ticktask:theme` (default `system`; Settings →
  Aparência, the header's appearance menu and the command palette) and `ticktask:density` live
  in `localStorage`; the main window sends the theme to `app:setThemeSource` (`nativeTheme.themeSource`). Use `App.useApp()` for message/modal.
  Status, category and energy render through `components/chips/` (`StatusChip`, `CategoryChip`,
  `EnergyMeter`: icon + text, never color alone). The dashboard
  (`components/dashboard/`) draws bars, columns and heatmaps in HTML with `CHART_COLORS`.
- Carried over from `.github/copilot-instructions.md`: change only what the task requires, keep the
  code simple over clever, and reserve inline comments for genuinely non-obvious constraints.
- Enter num item de menu: o antd age no `keydown`, e o diálogo aberto pelo item receberia o mesmo
  Enter. O listener de captura em `main.tsx` cancela a ação padrão para todo `li[role="menuitem"]`;
  não repita `preventDefault` por menu (`ui-tests/menus-teclado.spec.ts`).
