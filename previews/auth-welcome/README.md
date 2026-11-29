# Welcome preview

Run `npm run dev -- --host 127.0.0.1 --port 4178` from the worktree root, then open `http://127.0.0.1:4178/previews/auth-welcome/?screen=welcome&lang=es`.

The preview uses the current application stylesheet, logo, and translations. Only the welcome layout and transition are overridden in this directory. Authentication actions use simulated data and do not contact Supabase. The desktop and Android, theme, language, and screen selectors sit outside the simulated application viewport.
