# FULLSEND BMX

A responsive BMX racing dashboard for race results, training sessions, rider profiles and an event calendar.

## Current build
- Static, responsive app that works on desktop and mobile.
- Local demo storage using the browser's localStorage.
- Add, view and remove rider entries; log races, practice sessions and events.
- No made-up race results or rankings.

## Deploy to Netlify
1. Import this GitHub repository into Netlify.
2. Set **Base directory** to `bmx-pro`.
3. Leave the build command blank.
4. Set **Publish directory** to `.`.
5. Deploy.

## Next step: Supabase
The first version stores entries in the current browser only. The next stage is to connect a dedicated Supabase project for secure sign-in and syncing data across devices. Do not paste a service-role key into the website. Only a publishable/anon key belongs in the browser.
