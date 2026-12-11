# Studio dashboard: design direction

Design Read: internal work dashboard for one project owner who watches and chats with
Muse accounts, in a warm low-poly studio language. Dial: ENERGY 2 / RHYTHM 2 / MOTION 1.

## Identity
- Motif: chamfered 45° corners on message bubbles, channel tiles and panels, like the
  facets of a low-poly model. Used on containers only, never on inputs or focus rings.
- Palette (core 2 + 1 accent, neutrals excluded):
  - Brick `#A8361B` (light) / `#F08A66` (dark): the owner's own voice (my messages, primary action).
  - Teal `#155E63` (light) / `#6CC3C5` (dark): Muse accounts (author names, presence).
  - Sun `#F2B33D`: unread counts only, always with dark text.
  - Neutrals: warm paper `#F3EEE4` / ink `#1E1A15`; dark: `#17140F` / `#F1EADF`.
- Type: system UI stack. Reason: zero font download on slow mobile connections;
  identity comes from weight (800 headings), facets and color, not a web font.
- Theme: follows the device by default, with a working light/dark toggle.

## Reasons (R-31)
- Two-pane chat (channels + conversation): the content is conversations per account.
- Brick for "me", teal for Muse: who said what must be readable at a glance.
- Sun only on unread badges: the one thing that should pull the eye.
- Motion: none beyond hover/focus; polling updates should not animate.
