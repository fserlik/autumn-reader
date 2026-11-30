# Welcome preview

Run `npm run dev -- --host 127.0.0.1 --port 4178` from the worktree root, then open `http://127.0.0.1:4178/previews/auth-welcome/?screen=welcome&lang=es`.

The preview uses the current application stylesheet, logo, and translations. Only the welcome layout and transition are overridden in this directory. Authentication actions use simulated data and do not contact Supabase. The desktop and Android, theme, language, and screen selectors sit outside the simulated application viewport.

Press **Iniciar sesión** to see the shared-layout transition. Use the screen selector to return to welcome and see it reverse. You can change the selector while the animation is running to check interruption and reversal. On the login form, `Esc` returns directly to welcome for keyboard use. The preview also follows the operating system's reduced-motion setting.
