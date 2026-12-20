# Relay — live chat for friends

Relay is a browser-based chat app designed to deploy directly from this GitHub repository to Netlify. It includes username/password accounts, live messages, friend requests, direct messages, group chats, and saved color themes.

## What is included

- Username + password sign up and login (no email field in the app)
- Change username and password in Settings
- Search for friends by username and send/accept friend requests
- Private one-to-one chats with accepted friends
- Group chats with accepted friends
- Messages update live without refreshing the page
- Online presence indicator
- Four color themes: Midnight, Cloud, Ocean, and Violet
- Row Level Security (RLS) policies so users can only read conversations they belong to
- Responsive layout for desktop and mobile

## 1. Create the chat database

1. Open the existing Pulse Chat Supabase project: https://supabase.com/dashboard/project/lsqoquembrbkacuxtnny.
2. Open the project's SQL Editor.
3. The Relay tables have already been created. If setting up again, open supabase/setup.sql, copy the entire file, paste it into the SQL Editor, and run it. Relay uses its own relay_* tables and does not replace Pulse Chat's profiles, rooms, or messages.
4. In Supabase, open Authentication → Providers → Email. Keep sign-ups enabled and turn **Confirm email** off. Relay uses generated, non-deliverable login identifiers so people can use usernames instead of email addresses.
5. In Authentication → URL Configuration, set the Site URL to your Netlify site URL after Netlify has created it.

The SQL creates the profile, friend, conversation, and message tables, enables Row Level Security, and turns on Realtime updates for new messages.

## 2. Connect the website to Supabase

1. The repository's config.js is already connected to the Pulse Chat Supabase project with its public publishable key. Do not replace it unless rotating the key.

The browser key is expected to be public. Database access is protected by the RLS policies in supabase/setup.sql. **Never put a service_role key in config.js, app.js, or any browser file.** Relay does not need a service_role key.

## 3. Deploy on Netlify

1. Sign in to Netlify and choose Add new project → Import an existing project.
2. Choose GitHub and select dingojf/JamesFlynt.
3. Netlify reads netlify.toml automatically. The publish directory is the repository root, and no build command is required.
4. Deploy the site.
5. Copy the Netlify URL into Supabase Authentication → URL Configuration as the Site URL.
6. Open the Netlify URL and create an account.

Every friend needs their own account on the same deployed Relay site. Search for their username, send a friend request, and have them accept it. Then start a direct chat or create a group.

## How username sign-in works

Supabase Auth securely stores and verifies passwords. Relay maps each username to a generated address ending in login.relay.invalid behind the scenes. That address cannot receive email. The app never asks for an email address.

Because accounts do not have real email addresses, users cannot use email-based password recovery. They can change their password from Settings while signed in. Use a unique password and do not reuse a password from another website.

## Safety and privacy

- Only add people u know and trust.
- Never send passwords, home addresses, phone numbers, school details, or other private information in chat.
- A public Netlify site can be visited by anyone. Usernames are searchable by signed-in users, so only share the site with the people who should use it.
- The SQL enables Row Level Security and restricts messages and conversation membership to participants. Do not remove those policies.
- This starter does not include moderation, blocking, parental controls, or end-to-end encryption. It is not intended for sensitive conversations.
- Keep Supabase's built-in protection and rate limits enabled.

## Project files

- index.html — app page
- app.js — app logic and Supabase connection
- styles.css — responsive design and themes
- config.js — public Supabase URL and anon/publishable key
- supabase/setup.sql — database schema, functions, and RLS policies
- netlify.toml — static Netlify deployment settings

Relay is a static site. GitHub stores the source code, Netlify serves the website, and Supabase stores accounts, friendships, conversations, and messages.
