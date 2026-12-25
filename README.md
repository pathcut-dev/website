# signdesignandcut.com

The website for Sign Design and Cut, hosted with GitHub Pages. Edit `index.html`; changes go live a minute after they reach `main`.

## Contact form
The home page form posts to the Supabase edge function `sdc-contact` (source in `server/sdc-contact/index.ts`), which emails each message through Resend. The address it sends to is deliberately not in this public repository: the deployed copy has it as a fallback. Before redeploying from here, set the `SDC_CONTACT_TO` secret, or the form will stop working.
