# Pulse Chat

A live chat app for friends. This repository deploys a static web app to Netlify and uses Supabase for authentication, PostgreSQL data, and realtime updates.

## Features
- Username + password sign up and login
- Friend search and friend requests
- One-to-one chats and group chats
- Live message updates without refreshing
- Online presence
- Change username, password, and color theme in Settings

## Setup
1. Create a Supabase project.
2. Run the SQL in `supabase/setup.sql` from the project archive.
3. Edit the root `config.js` with your Supabase project URL and public anon/publishable key.
4. Connect this repository to Netlify. The included `netlify.toml` extracts the app archive during the build.
5. Add these Netlify environment variables:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
6. In Supabase Auth > Email provider, keep signups enabled and turn off email confirmation because this app uses username-based accounts without a real email address.
7. Redeploy on Netlify.

**Never put the Supabase service-role key in `config.js` or any browser file.** It belongs only in Netlify environment variables.

Full instructions are included in the app archive. Download `pulse-chat-netlify.zip` from this repository and extract it to inspect or edit the source files.
