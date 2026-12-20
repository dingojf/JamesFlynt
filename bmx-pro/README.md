# FULLSEND BMX

A responsive BMX racing dashboard for race results, training, rider profiles and an event calendar.

## Current build
- Responsive desktop and phone interface.
- Supabase Auth email sign-in and cloud backup using the dedicated **FULLSEND BMX** project.
- Public rider profile directory with privacy controls.
- Race, practice and calendar tracking.
- Sqorz event JSON import through a Netlify Function; imported events retain the original source JSON.
- Official USA BMX rider profile, national results and Sqorz source links.
- No invented race results or lap times. Imported source data is kept distinct from manually entered results.

## Deploy to Netlify
1. Import this GitHub repository into Netlify.
2. Set **Base directory** to `bmx-pro`.
3. Leave the build command blank.
4. Set **Publish directory** to `.`.
5. Deploy. Netlify will automatically detect functions in `netlify/functions`.

## Data sources
- USA BMX rider profile: https://www.usabmx.com/profiles/179843
- USA BMX Nationals: https://www.usabmxnationals.com/home
- Sqorz public event JSON: `https://our.sqorz.com/json/event/{eventId}`

The Sqorz importer currently fetches and stores the public event payload so the event's exact JSON structure can be mapped into verified rider results and lap times. It does not guess which fields represent a rider's official finish or time.

## Supabase security
The frontend uses the project's publishable key only. Row Level Security is enabled on the BMX tables. Never put a Supabase service-role or secret key in browser code.
