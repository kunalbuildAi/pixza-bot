# Design & UI Rules for Pixza Bot

1. **Active design skills:** Follow `frontend-design-direction`, `ui-ux-pro-max`, and `motion-ui` for all UI work.
2. **Clean-room constraint:** All React components, CSS tokens, and icons must be original MIT-compatible implementations built within Pixza Bot (`web/src/`). Never copy code, styles, or proprietary assets from PolyForm-licensed projects.
3. **Accessibility & contrast:** Maintain >= 4.5:1 contrast for body text, visible focus rings, `aria-label` on icon-only buttons, keyboard Escape dismissal for overlays/drawers, and `@media (prefers-reduced-motion: reduce)`.
4. **Motion discipline:** Animate only `transform` and `opacity` (150–260ms). No decorative infinite animations on idle panels.
5. **Selector safety:** Keep React 19 + Zustand v5 selectors reference-stable (select raw slices + `useMemo`, never inline `.filter()`/`.map()` in selectors).
