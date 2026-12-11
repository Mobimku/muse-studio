# Studio dashboard: design direction

Design Read: an operations workspace for one project owner who runs several Muse agent
accounts: chat with them, watch tasks move, approve steps, and browse what they made.
Reference: a dark three-pane messenger (icon rail, conversation list, conversation,
details panel). Dial: ENERGY 2 / RHYTHM 3 / MOTION 1.

## Identity
- Layout: a narrow icon rail on the left (every section, with unread/pending badges),
  the working area in one rounded sheet, and a details panel on the right where a
  view has one (the chat's media, files and links).
- Shape: soft rounded cards (radius 12/16, sheet 24). Avatars are rounded squares
  in each account's own color, with initials.
- Palette (dark first):
  - Background `#121316`, sheet `#1B1D21`, cards `#25282D`, lines `#2E3137`.
  - Ink `#F1F2F4`, muted `#9096A0`.
  - Periwinkle `#5B63E6` (fills: my messages, primary buttons, badges; white text 4.9:1)
    with `#A3A8FF` for accent text on dark.
  - Status colors only on the Kanban and approvals: amber `#F0B44C` (review),
    green `#4CC38A` (done / online), red `#F2686B` (rejected, delete).
  - Light theme mirrors the same roles on `#F4F5F7` / `#FFFFFF`.
- Type: system UI stack, 600–700 weight for names and headings, 13–15px body.
  Reason: no font download; the reference's identity comes from layout and color.
- Icons: 20px line icons drawn inline (no icon font), 1.8 stroke.

## Rules
- Periwinkle means "me / act": my bubbles, primary buttons, unread counts.
- Each Muse keeps its own avatar color everywhere (chat, Kanban, worker list).
- Everything an agent made (files, links, memories) can be bookmarked from where it
  appears; bookmarks collect in one view.
- Motion: hover and focus only; polling updates never animate.
- Every control has a visible label or an aria-label; focus rings are always visible.
