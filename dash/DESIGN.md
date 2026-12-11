# Studio dashboard: design direction

Design Read: an operations workspace for one project owner who runs several Muse agent
accounts: chat with them, watch tasks move, approve steps, see who can render, and browse
what they made. Reference: a dark three-pane messenger (icon rail, conversation list,
conversation, details panel) chosen by the owner. Dial: ENERGY 2 / RHYTHM 3 / MOTION 1.

## Identity
- Layout: a narrow icon rail on the left, the working area in one rounded sheet, and a
  details panel on the right where a view has one (the chat's media, files and links).
  On phones the rail becomes a bottom bar with four sections and a "Lainnya" sheet.
- Identity motif: each account's own color. It fills the avatar everywhere and the top of
  the account card, with the account's initials. No photos until the owner supplies them.
- Shape: radius 10/14/20, sheet 24, account cards 22. The only pill shapes are status
  pills and the card's chat button, the one action each card leads with.
- Palette (dark first):
  - Background `#121316`, sheet `#1B1D21`, cards `#25282D`, lines `#2E3137`.
  - Ink `#F1F2F4`, muted `#9CA2AC`. Form fields get a `--field` border (3:1 or more).
  - Periwinkle `#5B63E6` with `#A3A8FF` for accent text on dark.
  - Status colors: amber (review, quota low), green (done, online, ready), red (rejected,
    not ready, delete). Every status also says its state in words.
  - Light theme mirrors the same roles on `#E9EBEF` / `#FFFFFF`.
- Type: system UI stack, 600-800 weight for names and headings, 13-15px body, nothing
  under 12px. Reason: no font download; identity comes from layout and account colors.
- Icons: 20px line icons drawn inline, 1.8 stroke. Reason: the owner's reference uses thin
  line icons in the rail, and inline paths need no icon font. Some paths come from Feather
  and Lucide; their licenses are in `ICONS-LICENSE.md`.

## Rules
- Periwinkle means me, act, or where you are: my bubbles, primary buttons, unread counts,
  the current tab, chip and rail item. Progress bars are information and stay neutral.
- Each Muse keeps its own color everywhere (chat, Kanban, worker cards).
- Usage and image/video readiness are what each Muse reports with usage_report; the card
  shows when it was reported and never fills a gap with a guess.
- Everything an agent made (files, links, memories) can be bookmarked where it appears.
- Motion: hover and focus only; polling updates never animate.
- Every control has a visible label or an aria-label; focus rings are always visible;
  touch screens get 44px targets.
