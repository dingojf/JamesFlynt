import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const root = document.getElementById("root");
const config = window.RELAY_CONFIG || {};
const configured = typeof config.SUPABASE_URL === "string" &&
  config.SUPABASE_URL.startsWith("https://") &&
  typeof config.SUPABASE_ANON_KEY === "string" &&
  config.SUPABASE_ANON_KEY.length > 20 &&
  !config.SUPABASE_ANON_KEY.includes("PASTE_YOUR");

let supabase = null;
let currentUser = null;
let profile = null;
let authMode = "login";
let relay_conversations = [];
let relay_friendships = [];
let friendProfiles = {};
let profilesById = {};
let activeConversationId = null;
let relay_messages = [];
let messageChannel = null;
let presenceChannel = null;
let onlineIds = [];
let modalSearchResults = [];

function escapeHtml(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, function (char) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
  });
}

function usernameEmail(username) {
  return String(username).trim().toLowerCase() + "@login.relay.invalid";
}

function validUsername(username) {
  return /^[a-z0-9_]{3,20}$/.test(String(username).trim().toLowerCase());
}

function applyTheme(theme) {
  const allowed = ["dark", "light", "ocean", "violet"];
  document.documentElement.dataset.theme = allowed.includes(theme) ? theme : "dark";
}

function showConfigHelp() {
  root.innerHTML =
    '<main class="setup-screen">' +
      '<div class="setup-card">' +
        '<div class="brand-lockup"><div class="brand-mark">r</div><div><div class="brand-name">relay</div><div class="brand-tag">CHAT WITH YOUR PEOPLE</div></div></div>' +
        '<div class="setup-icon">⚙</div>' +
        '<h1>One quick connection step.</h1>' +
        '<p>Relay is ready, but it needs your Supabase project details before accounts and relay_messages can work.</p>' +
        '<ol class="setup-steps">' +
          '<li>Create a Supabase project.</li>' +
          '<li>Open the Supabase SQL Editor and run <strong>supabase/setup.sql</strong> from this repository.</li>' +
          '<li>Copy your Project URL and anon/publishable key into <strong>config.js</strong>.</li>' +
          '<li>In Supabase Authentication settings, turn off email confirmation. Relay uses usernames, not email addresses.</li>' +
          '<li>Reload the page.</li>' +
        '</ol>' +
        '<p class="setup-note">Only the public anon/publishable key belongs in config.js. Never add a service_role key to the website.</p>' +
        '<a class="text-link" href="https://supabase.com/dashboard" target="_blank" rel="noreferrer">Open Supabase dashboard ↗</a>' +
      '</div>' +
    '</main>';
}

function renderAuth(message, isError) {
  cleanupChannels();
  currentUser = null;
  profile = null;
  applyTheme("dark");
  const isSignup = authMode === "signup";
  root.innerHTML =
    '<main class="auth-screen">' +
      '<div class="auth-glow auth-glow-one"></div><div class="auth-glow auth-glow-two"></div>' +
      '<section class="auth-card">' +
        '<div class="brand-lockup"><div class="brand-mark">r</div><div><div class="brand-name">relay</div><div class="brand-tag">CHAT WITH YOUR PEOPLE</div></div></div>' +
        '<div class="auth-intro"><span class="eyebrow">YOUR PEOPLE. ONE PLACE.</span>' +
          '<h1>' + (isSignup ? "Make your corner." : "Good to see you.") + '</h1>' +
          '<p>' + (isSignup ? "Create an account and start chatting with your friends." : "Sign in and pick up right where the conversation left off.") + '</p>' +
        '</div>' +
        (message ? '<div class="notice ' + (isError ? "notice-error" : "notice-info") + '">' + escapeHtml(message) + '</div>' : '') +
        '<form id="auth-form" data-form="auth" class="stack-form">' +
          '<label>Username<input name="username" type="text" minlength="3" maxlength="20" pattern="[A-Za-z0-9_]{3,20}" autocomplete="username" placeholder="your_username" required /></label>' +
          '<label>Password<input name="password" type="password" minlength="8" autocomplete="' + (isSignup ? "new-password" : "current-password") + '" placeholder="At least 8 characters" required /></label>' +
          (isSignup ? '<label>Confirm password<input name="confirmPassword" type="password" minlength="8" autocomplete="new-password" placeholder="Type it one more time" required /></label>' : '') +
          '<button class="primary-button full-button" type="submit">' + (isSignup ? "Create account" : "Log in") + '<span>→</span></button>' +
        '</form>' +
        '<div class="auth-switch">' + (isSignup ? "Already have an account?" : "New to Relay?") +
          '<button type="button" class="text-button" data-action="toggle-auth">' + (isSignup ? "Log in" : "Create an account") + '</button>' +
        '</div>' +
        '<div class="auth-footnote">Use a unique password. Only add people u know, and never share private info in chat.</div>' +
      '</section>' +
    '</main>';
}

function cleanupChannels() {
  if (!supabase) return;
  if (messageChannel) supabase.removeChannel(messageChannel);
  if (presenceChannel) supabase.removeChannel(presenceChannel);
  messageChannel = null;
  presenceChannel = null;
  onlineIds = [];
}

async function handleSession(session) {
  if (!session) {
    cleanupChannels();
    activeConversationId = null;
    relay_conversations = [];
    relay_friendships = [];
    renderAuth();
    return;
  }
  if (currentUser && currentUser.id === session.user.id && document.getElementById("app-shell")) return;
  cleanupChannels();
  currentUser = session.user;
  const result = await supabase.from("relay_profiles").select("id, username, theme").eq("id", currentUser.id).single();
  if (result.error || !result.data) {
    renderAuth("Your profile could not be loaded. Check that you ran the complete Supabase setup.sql file.", true);
    return;
  }
  profile = result.data;
  applyTheme(profile.theme);
  renderShell();
  await refreshAll();
  startRealtime();
}

function renderShell() {
  root.innerHTML =
    '<div class="app-shell" id="app-shell">' +
      '<aside class="sidebar">' +
        '<div id="sidebar-content"></div>' +
      '</aside>' +
      '<main class="main-panel" id="main-panel"></main>' +
      '<div id="modal-root"></div>' +
      '<div id="toast-root" class="toast-root" aria-live="polite"></div>' +
    '</div>';
  renderSidebar();
  renderMain();
}

function getConversationLabel(conversation) {
  if (conversation.kind === "group") return conversation.name || "Group chat";
  const other = conversation.members.find(function (member) { return member.id !== currentUser.id; });
  return other ? other.username : "New conversation";
}

function getConversationInitial(conversation) {
  const label = getConversationLabel(conversation);
  return label.slice(0, 1).toUpperCase();
}

function renderSidebar() {
  const el = document.getElementById("sidebar-content");
  if (!el) return;
  const pendingCount = relay_friendships.filter(function (f) {
    return f.addressee_id === currentUser.id && f.status === "pending";
  }).length;

  const chatRows = relay_conversations.map(function (conversation) {
    const active = conversation.id === activeConversationId;
    const label = getConversationLabel(conversation);
    const preview = conversation.lastMessage || (conversation.kind === "group" ? "Group conversation" : "Say hello 👋");
    return '<button class="chat-row ' + (active ? "is-active" : "") + '" data-action="select-chat" data-id="' + escapeHtml(conversation.id) + '">' +
      '<span class="avatar avatar-chat">' + escapeHtml(getConversationInitial(conversation)) + '</span>' +
      '<span class="chat-row-copy"><strong>' + escapeHtml(label) + '</strong><small>' + escapeHtml(preview) + '</small></span>' +
      (conversation.kind === "group" ? '<span class="row-type">GROUP</span>' : '') +
    '</button>';
  }).join("");

  const friendRows = relay_friendships.filter(function (f) { return f.status === "accepted"; }).map(function (f) {
    const friendId = f.requester_id === currentUser.id ? f.addressee_id : f.requester_id;
    const friend = friendProfiles[friendId];
    if (!friend) return "";
    const online = onlineIds.includes(friendId);
    return '<div class="friend-row">' +
      '<span class="avatar avatar-small">' + escapeHtml(friend.username.slice(0, 1).toUpperCase()) + '</span>' +
      '<span class="friend-row-name"><strong>' + escapeHtml(friend.username) + '</strong><small><i class="status-dot ' + (online ? "online" : "") + '"></i>' + (online ? "Online" : "Friend") + '</small></span>' +
      '<button class="icon-button friend-chat-button" aria-label="Message ' + escapeHtml(friend.username) + '" title="Message" data-action="start-dm" data-user-id="' + escapeHtml(friend.id) + '">↗</button>' +
    '</div>';
  }).join("");

  const onlineCount = onlineIds.length;
  el.innerHTML =
    '<div class="sidebar-top">' +
      '<div class="brand-lockup brand-small"><div class="brand-mark">r</div><div><div class="brand-name">relay</div><div class="brand-tag">YOUR PRIVATE CHAT SPACE</div></div></div>' +
      '<button class="icon-button settings-button" data-action="open-settings" title="Settings" aria-label="Settings">⚙</button>' +
    '</div>' +
    '<div class="profile-strip"><span class="avatar avatar-you">' + escapeHtml(profile.username.slice(0, 1).toUpperCase()) + '</span><span class="profile-name"><strong>' + escapeHtml(profile.username) + '</strong><small><i class="status-dot online"></i> You are online</small></span><button class="logout-button" data-action="logout" title="Log out">↪</button></div>' +
    '<div class="sidebar-tools"><button class="tool-button" data-action="open-add-friend"><span>＋</span> Add friend</button><button class="tool-button" data-action="open-requests">Requests ' + (pendingCount ? '<b class="count-badge">' + pendingCount + '</b>' : '') + '</button></div>' +
    '<div class="section-heading"><span>YOUR CHATS</span><button class="tiny-action" data-action="open-group" title="New group">＋</button></div>' +
    '<div class="chat-list">' + (chatRows || '<div class="list-empty">No chats yet. Add a friend to start one.</div>') + '</div>' +
    '<div class="section-heading friends-heading"><span>FRIENDS</span><span class="section-count">' + relay_friendships.filter(function (f) { return f.status === "accepted"; }).length + '</span></div>' +
    '<div class="friend-list">' + (friendRows || '<div class="list-empty">Your friend list is empty for now.</div>') + '</div>' +
    '<div class="sidebar-bottom"><span class="live-pulse"></span><span>' + onlineCount + ' online in Relay</span><span class="sidebar-version">LIVE</span></div>';
}

function renderMain() {
  const main = document.getElementById("main-panel");
  if (!main) return;
  const conversation = relay_conversations.find(function (item) { return item.id === activeConversationId; });
  if (!conversation) {
    main.innerHTML =
      '<div class="welcome-panel">' +
        '<div class="welcome-art"><div class="welcome-orbit orbit-one"></div><div class="welcome-orbit orbit-two"></div><div class="welcome-symbol">✳</div><span class="floating-dot dot-a"></span><span class="floating-dot dot-b"></span><span class="floating-dot dot-c"></span></div>' +
        '<span class="eyebrow">THE GOOD STUFF HAPPENS HERE</span>' +
        '<h1>Less scrolling.<br /><em>More talking.</em></h1>' +
        '<p>Pick a chat from the side, or add a friend and get the conversation rolling.</p>' +
        '<button class="primary-button" data-action="open-add-friend">Find your people <span>→</span></button>' +
        '<div class="safety-tip">🔒 Only chat with people u know and trust.</div>' +
      '</div>';
    return;
  }

  const label = getConversationLabel(conversation);
  const memberText = conversation.members.map(function (m) { return m.username; }).join(", ");
  main.innerHTML =
    '<header class="chat-header">' +
      '<div class="chat-header-person"><span class="avatar avatar-header">' + escapeHtml(getConversationInitial(conversation)) + '</span><div><h2>' + escapeHtml(label) + '</h2><p>' + (conversation.kind === "group" ? escapeHtml(conversation.members.length + " members · " + memberText) : "Direct conversation") + '</p></div></div>' +
      '<div class="header-live"><span class="live-pulse"></span> LIVE</div>' +
    '</header>' +
    '<section class="relay_messages-area" id="relay_messages-area"><div class="relay_messages-loading">Loading relay_messages…</div></section>' +
    '<form class="composer" data-form="send-message">' +
      '<label class="composer-box"><textarea name="body" rows="1" maxlength="2000" placeholder="Write a message…" required></textarea><span class="composer-hint">Enter to send · Shift + Enter for a new line</span></label>' +
      '<button class="send-button" type="submit" aria-label="Send message">↑</button>' +
    '</form>';
  const textarea = main.querySelector("textarea");
  if (textarea) {
    textarea.addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        const form = textarea.closest("form");
        if (form.requestSubmit) form.requestSubmit();
      }
    });
  }
}

function renderMessages() {
  const area = document.getElementById("relay_messages-area");
  if (!area) return;
  if (!relay_messages.length) {
    area.innerHTML = '<div class="first-message"><div class="first-message-icon">✦</div><h3>This is the start of something.</h3><p>Send the first message and get the chat going.</p></div>';
    return;
  }
  area.innerHTML = '<div class="message-list">' + relay_messages.map(function (message) {
    const own = message.sender_id === currentUser.id;
    const sender = profilesById[message.sender_id];
    const senderName = sender ? sender.username : "Friend";
    const time = new Date(message.created_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    return '<article class="message-row ' + (own ? "message-own" : "") + '">' +
      (!own ? '<span class="message-avatar">' + escapeHtml(senderName.slice(0, 1).toUpperCase()) + '</span>' : '') +
      '<div class="message-content">' +
        (!own && relay_conversations.find(function (c) { return c.id === activeConversationId; }).kind === "group" ? '<div class="message-sender">' + escapeHtml(senderName) + '</div>' : '') +
        '<div class="bubble">' + escapeHtml(message.body).replace(/\n/g, "<br />") + '</div>' +
        '<div class="message-time">' + time + '</div>' +
      '</div>' +
    '</article>';
  }).join("") + '</div>';
  area.scrollTop = area.scrollHeight;
}

function toast(message, isError) {
  const holder = document.getElementById("toast-root");
  if (!holder) return;
  holder.innerHTML = '<div class="toast ' + (isError ? "toast-error" : "") + '">' + escapeHtml(message) + '</div>';
  window.setTimeout(function () {
    if (holder) holder.innerHTML = "";
  }, 3200);
}

function showModal(content) {
  const holder = document.getElementById("modal-root");
  if (holder) holder.innerHTML = '<div class="modal-backdrop" data-action="backdrop-close"><section class="modal-card" role="dialog" aria-modal="true">' + content + '</section></div>';
}

function closeModal() {
  const holder = document.getElementById("modal-root");
  if (holder) holder.innerHTML = "";
}

function renderAddFriendModal(resultsHtml) {
  showModal(
    '<div class="modal-heading"><div><span class="eyebrow">GROW YOUR CREW</span><h2>Add a friend</h2><p>Find someone by their Relay username.</p></div><button class="icon-button" data-action="close-modal" aria-label="Close">×</button></div>' +
    '<form class="search-form" data-form="search-users"><input name="query" type="text" minlength="1" maxlength="20" placeholder="Search usernames…" autocomplete="off" required /><button class="primary-button" type="submit">Search</button></form>' +
    '<div id="search-results" class="modal-results">' + (resultsHtml || '<div class="result-placeholder">Search for a username to find your friend.</div>') + '</div>'
  );
}

function getRelationship(userId) {
  return relay_friendships.find(function (f) {
    return (f.requester_id === userId && f.addressee_id === currentUser.id) ||
      (f.requester_id === currentUser.id && f.addressee_id === userId);
  });
}

function renderSearchResults(users) {
  const holder = document.getElementById("search-results");
  if (!holder) return;
  if (!users.length) {
    holder.innerHTML = '<div class="result-placeholder">No usernames found. Check the spelling and try again.</div>';
    return;
  }
  holder.innerHTML = users.map(function (person) {
    const relationship = getRelationship(person.id);
    let action = '<button class="small-button" data-action="send-friend-request" data-user-id="' + escapeHtml(person.id) + '">Add friend</button>';
    if (relationship && relationship.status === "accepted") action = '<span class="relationship-label">Already friends</span>';
    else if (relationship && relationship.status === "pending" && relationship.requester_id === currentUser.id) action = '<span class="relationship-label">Request sent</span>';
    else if (relationship && relationship.status === "pending") action = '<button class="small-button" data-action="accept-request" data-id="' + escapeHtml(relationship.id) + '">Accept request</button>';
    return '<div class="search-result"><span class="avatar avatar-small">' + escapeHtml(person.username.slice(0, 1).toUpperCase()) + '</span><strong>' + escapeHtml(person.username) + '</strong>' + action + '</div>';
  }).join("");
}

function renderRequestsModal() {
  const incoming = relay_friendships.filter(function (f) { return f.addressee_id === currentUser.id && f.status === "pending"; });
  const content = incoming.map(function (f) {
    const sender = friendProfiles[f.requester_id];
    if (!sender) return "";
    return '<div class="request-row"><span class="avatar avatar-small">' + escapeHtml(sender.username.slice(0, 1).toUpperCase()) + '</span><div class="request-copy"><strong>' + escapeHtml(sender.username) + '</strong><small>Wants to be your friend</small></div><button class="small-button" data-action="accept-request" data-id="' + escapeHtml(f.id) + '">Accept</button><button class="quiet-button" data-action="decline-request" data-id="' + escapeHtml(f.id) + '">×</button></div>';
  }).join("");
  showModal(
    '<div class="modal-heading"><div><span class="eyebrow">FRIEND ACTIVITY</span><h2>Requests</h2><p>Accept people u know and want to chat with.</p></div><button class="icon-button" data-action="close-modal">×</button></div>' +
    '<div class="modal-results">' + (content || '<div class="result-placeholder">No new friend requests.</div>') + '</div>'
  );
}

function renderGroupModal() {
  const friends = relay_friendships.filter(function (f) { return f.status === "accepted"; }).map(function (f) {
    const friendId = f.requester_id === currentUser.id ? f.addressee_id : f.requester_id;
    return friendProfiles[friendId];
  }).filter(Boolean);
  const rows = friends.map(function (friend) {
    return '<label class="group-choice"><input type="checkbox" name="memberIds" value="' + escapeHtml(friend.id) + '"/><span class="avatar avatar-small">' + escapeHtml(friend.username.slice(0, 1).toUpperCase()) + '</span><strong>' + escapeHtml(friend.username) + '</strong><span class="checkmark">✓</span></label>';
  }).join("");
  showModal(
    '<div class="modal-heading"><div><span class="eyebrow">BRING EVERYONE IN</span><h2>New group chat</h2><p>Choose friends to add to the conversation.</p></div><button class="icon-button" data-action="close-modal">×</button></div>' +
    (friends.length ? '<form data-form="create-group" class="stack-form"><label>Group name<input name="groupName" type="text" minlength="2" maxlength="40" placeholder="Weekend crew" required /></label><div class="group-choice-list">' + rows + '</div><button class="primary-button full-button" type="submit">Create group <span>→</span></button></form>' : '<div class="result-placeholder">Add at least one friend before creating a group chat.</div>')
  );
}

function renderSettingsModal() {
  const themes = [
    { id: "dark", name: "Midnight", swatches: ["#131722", "#242d41", "#8d83ff"] },
    { id: "light", name: "Cloud", swatches: ["#f4f5fa", "#ffffff", "#6657dc"] },
    { id: "ocean", name: "Ocean", swatches: ["#071e2b", "#10384b", "#36c4c4"] },
    { id: "violet", name: "Violet", swatches: ["#21172c", "#3a2850", "#c18bff"] }
  ];
  const themeButtons = themes.map(function (t) {
    return '<button type="button" class="theme-choice ' + (profile.theme === t.id ? "selected" : "") + '" data-action="set-theme" data-theme="' + t.id + '">' +
      '<span class="theme-swatch">' + t.swatches.map(function (color) { return '<i style="background:' + color + '"></i>'; }).join("") + '</span><strong>' + t.name + '</strong>' +
      (profile.theme === t.id ? '<span class="theme-check">✓</span>' : '') +
    '</button>';
  }).join("");
  showModal(
    '<div class="modal-heading"><div><span class="eyebrow">MAKE IT YOURS</span><h2>Settings</h2><p>Update how Relay looks and how u sign in.</p></div><button class="icon-button" data-action="close-modal">×</button></div>' +
    '<div class="settings-section"><h3>Color theme</h3><div class="theme-grid">' + themeButtons + '</div></div>' +
    '<div class="settings-section"><h3>Change username</h3><form data-form="change-username" class="inline-settings-form"><input name="newUsername" type="text" minlength="3" maxlength="20" pattern="[A-Za-z0-9_]{3,20}" placeholder="New username" required /><button class="small-button" type="submit">Save</button></form><p class="settings-help">Your new username will also be the username u use to log in.</p></div>' +
    '<div class="settings-section"><h3>Change password</h3><form data-form="change-password" class="stack-form compact-form"><input name="currentPassword" type="password" minlength="8" placeholder="Current password" autocomplete="current-password" required /><input name="newPassword" type="password" minlength="8" placeholder="New password (8+ characters)" autocomplete="new-password" required /><button class="small-button align-start" type="submit">Update password</button></form></div>' +
    '<div class="settings-footer">Keep your password private. Relay support will never ask u to share it.</div>'
  );
}

async function refreshFriendships() {
  const result = await supabase.from("relay_friendships").select("*").or("requester_id.eq." + currentUser.id + ",addressee_id.eq." + currentUser.id);
  if (result.error) throw result.error;
  relay_friendships = result.data || [];
  const ids = Array.from(new Set(relay_friendships.map(function (f) {
    return f.requester_id === currentUser.id ? f.addressee_id : f.requester_id;
  })));
  friendProfiles = {};
  profilesById = {};
  profilesById[currentUser.id] = profile;
  if (ids.length) {
    const people = await supabase.from("relay_profiles").select("id,username,theme").in("id", ids);
    if (people.error) throw people.error;
    (people.data || []).forEach(function (person) {
      friendProfiles[person.id] = person;
      profilesById[person.id] = person;
    });
  }
}

async function refreshConversations() {
  const own = await supabase.from("relay_conversation_members").select("conversation_id").eq("user_id", currentUser.id);
  if (own.error) throw own.error;
  const ids = Array.from(new Set((own.data || []).map(function (row) { return row.conversation_id; })));
  relay_conversations = [];
  if (!ids.length) return;
  const convResult = await supabase.from("relay_conversations").select("*").in("id", ids).order("created_at", { ascending: false });
  if (convResult.error) throw convResult.error;
  const memberResult = await supabase.from("relay_conversation_members").select("conversation_id,user_id").in("conversation_id", ids);
  if (memberResult.error) throw memberResult.error;
  const memberIds = Array.from(new Set((memberResult.data || []).map(function (m) { return m.user_id; })));
  const missing = memberIds.filter(function (id) { return !profilesById[id]; });
  if (missing.length) {
    const people = await supabase.from("relay_profiles").select("id,username,theme").in("id", missing);
    if (people.error) throw people.error;
    (people.data || []).forEach(function (p) { profilesById[p.id] = p; });
  }
  const latest = await supabase.from("relay_messages").select("conversation_id,body,created_at").in("conversation_id", ids).order("created_at", { ascending: false }).limit(150);
  const latestByConversation = {};
  (latest.data || []).forEach(function (m) {
    if (!latestByConversation[m.conversation_id]) latestByConversation[m.conversation_id] = m;
  });
  relay_conversations = (convResult.data || []).map(function (conversation) {
    const memberRows = (memberResult.data || []).filter(function (m) { return m.conversation_id === conversation.id; });
    const latestMessage = latestByConversation[conversation.id];
    return Object.assign({}, conversation, {
      members: memberRows.map(function (m) { return profilesById[m.user_id]; }).filter(Boolean),
      lastMessage: latestMessage ? latestMessage.body : "",
      lastMessageAt: latestMessage ? latestMessage.created_at : conversation.created_at
    });
  }).sort(function (a, b) {
    return new Date(b.lastMessageAt) - new Date(a.lastMessageAt);
  });
}

async function refreshAll() {
  try {
    await refreshFriendships();
    await refreshConversations();
    renderSidebar();
    if (activeConversationId && !relay_conversations.some(function (c) { return c.id === activeConversationId; })) {
      activeConversationId = null;
    }
    renderMain();
    if (activeConversationId) await loadMessages(activeConversationId);
  } catch (error) {
    toast(error.message || "Could not load your chats.", true);
  }
}

async function selectConversation(id) {
  activeConversationId = id;
  relay_messages = [];
  renderSidebar();
  renderMain();
  await loadMessages(id);
}

async function loadMessages(id) {
  const result = await supabase.from("relay_messages").select("id,conversation_id,sender_id,body,created_at").eq("conversation_id", id).order("created_at", { ascending: true }).limit(200);
  if (result.error) {
    toast(result.error.message || "Could not load relay_messages.", true);
    return;
  }
  if (activeConversationId !== id) return;
  relay_messages = result.data || [];
  renderMessages();
}

function startRealtime() {
  messageChannel = supabase.channel("relay-live-relay_messages")
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "relay_messages" }, function (payload) {
      const message = payload.new;
      const conversation = relay_conversations.find(function (c) { return c.id === message.conversation_id; });
      if (!conversation) return;
      conversation.lastMessage = message.body;
      conversation.lastMessageAt = message.created_at;
      relay_conversations.sort(function (a, b) { return new Date(b.lastMessageAt) - new Date(a.lastMessageAt); });
      if (activeConversationId === message.conversation_id && !relay_messages.some(function (m) { return m.id === message.id; })) {
        relay_messages.push(message);
        renderMessages();
      }
      renderSidebar();
    })
    .subscribe();

  presenceChannel = supabase.channel("relay-online-people", { config: { presence: { key: currentUser.id } } })
    .on("presence", { event: "sync" }, function () {
      onlineIds = Object.keys(presenceChannel.presenceState());
      renderSidebar();
    })
    .subscribe(async function (status) {
      if (status === "SUBSCRIBED") {
        await presenceChannel.track({ username: profile.username, online_at: new Date().toISOString() });
      }
    });
}

async function createDirectChat(userId) {
  const result = await supabase.rpc("relay_create_direct_conversation", { other_user_id: userId });
  if (result.error) {
    toast(result.error.message || "Could not start the conversation.", true);
    return;
  }
  closeModal();
  await refreshConversations();
  renderSidebar();
  await selectConversation(result.data);
}

async function sendFriendRequest(userId) {
  const existing = getRelationship(userId);
  if (existing && existing.status === "pending" && existing.addressee_id === currentUser.id) {
    const accepted = await supabase.from("relay_friendships").update({ status: "accepted" }).eq("id", existing.id);
    if (accepted.error) return toast(accepted.error.message, true);
    toast("Friend request accepted!");
  } else if (existing) {
    toast(existing.status === "accepted" ? "You are already friends." : "That request has already been sent.");
    return;
  } else {
    const created = await supabase.from("relay_friendships").insert({ requester_id: currentUser.id, addressee_id: userId, status: "pending" });
    if (created.error) return toast(created.error.message || "Could not send the request.", true);
    toast("Friend request sent!");
  }
  await refreshFriendships();
  renderSidebar();
  if (document.getElementById("search-results")) renderSearchResults(modalSearchResults);
  if (document.getElementById("modal-root") && document.getElementById("modal-root").innerHTML.includes("Requests")) renderRequestsModal();
}

async function updateRequest(id, status) {
  const result = await supabase.from("relay_friendships").update({ status: status }).eq("id", id);
  if (result.error) {
    toast(result.error.message || "Could not update the request.", true);
    return;
  }
  await refreshFriendships();
  renderSidebar();
  renderRequestsModal();
  toast(status === "accepted" ? "Friend added!" : "Request declined.");
}

async function handleSubmit(event) {
  const form = event.target.closest("form[data-form]");
  if (!form) return;
  const type = form.dataset.form;
  event.preventDefault();
  const data = new FormData(form);

  if (type === "auth") {
    const username = String(data.get("username") || "").trim().toLowerCase();
    const password = String(data.get("password") || "");
    if (!validUsername(username)) return renderAuth("Use 3–20 characters: letters, numbers, or underscores.", true);
    if (password.length < 8) return renderAuth("Your password must be at least 8 characters.", true);
    if (authMode === "signup") {
      if (password !== data.get("confirmPassword")) return renderAuth("Those passwords do not match.", true);
      const result = await supabase.auth.signUp({
        email: usernameEmail(username),
        password: password,
        options: { data: { username: username } }
      });
      if (result.error) return renderAuth(result.error.message, true);
      if (result.data.session) {
        await handleSession(result.data.session);
      } else {
        renderAuth("Account created. Email confirmation is still enabled in Supabase. Turn it off for username-only sign-in, then log in.", false);
      }
    } else {
      const result = await supabase.auth.signInWithPassword({ email: usernameEmail(username), password: password });
      if (result.error) return renderAuth("That username and password did not match.", true);
      await handleSession(result.data.session);
    }
  }

  if (type === "search-users") {
    const query = String(data.get("query") || "").trim();
    if (!query) return;
    const result = await supabase.from("relay_profiles").select("id,username").ilike("username", query + "%").neq("id", currentUser.id).limit(12);
    if (result.error) {
      toast(result.error.message || "Search failed.", true);
      return;
    }
    modalSearchResults = result.data || [];
    renderSearchResults(modalSearchResults);
  }

  if (type === "create-group") {
    const name = String(data.get("groupName") || "").trim();
    const members = data.getAll("memberIds").map(String);
    if (members.length < 1) return toast("Choose at least one friend.", true);
    const result = await supabase.rpc("relay_create_group_conversation", { group_name: name, member_ids: members });
    if (result.error) return toast(result.error.message || "Could not create the group.", true);
    closeModal();
    await refreshConversations();
    await selectConversation(result.data);
    toast("Your group chat is ready!");
  }

  if (type === "send-message") {
    const body = String(data.get("body") || "").trim();
    if (!body || !activeConversationId) return;
    const sendButton = form.querySelector("button[type=submit]");
    if (sendButton) sendButton.disabled = true;
    const result = await supabase.from("relay_messages").insert({
      conversation_id: activeConversationId,
      sender_id: currentUser.id,
      body: body
    }).select("id,conversation_id,sender_id,body,created_at").single();
    if (sendButton) sendButton.disabled = false;
    if (result.error) return toast(result.error.message || "Message did not send.", true);
    if (!relay_messages.some(function (m) { return m.id === result.data.id; })) relay_messages.push(result.data);
    const conversation = relay_conversations.find(function (c) { return c.id === activeConversationId; });
    if (conversation) {
      conversation.lastMessage = body;
      conversation.lastMessageAt = result.data.created_at;
    }
    form.reset();
    renderMessages();
    renderSidebar();
  }

  if (type === "change-username") {
    const username = String(data.get("newUsername") || "").trim().toLowerCase();
    if (!validUsername(username)) return toast("Use 3–20 letters, numbers, or underscores.", true);
    if (username === profile.username) return toast("That is already your username.");
    const result = await supabase.rpc("relay_change_my_username", { new_username: username });
    if (result.error) return toast(result.error.message || "Could not change username.", true);
    profile.username = username;
    profilesById[currentUser.id] = profile;
    await refreshFriendships();
    renderSidebar();
    renderSettingsModal();
    toast("Username updated. Use the new one next time u log in!");
  }

  if (type === "change-password") {
    const oldPassword = String(data.get("currentPassword") || "");
    const newPassword = String(data.get("newPassword") || "");
    if (newPassword.length < 8) return toast("Your new password must be at least 8 characters.", true);
    const checked = await supabase.auth.signInWithPassword({ email: usernameEmail(profile.username), password: oldPassword });
    if (checked.error) return toast("Your current password is incorrect.", true);
    const changed = await supabase.auth.updateUser({ password: newPassword });
    if (changed.error) return toast(changed.error.message || "Could not update password.", true);
    renderSettingsModal();
    toast("Password updated!");
  }
}

root.addEventListener("submit", function (event) {
  handleSubmit(event).catch(function (error) {
    toast(error.message || "Something went wrong. Please try again.", true);
  });
});

root.addEventListener("click", function (event) {
  const button = event.target.closest("[data-action]");
  if (!button) {
    if (event.target.classList.contains("modal-backdrop")) closeModal();
    return;
  }
  const action = button.dataset.action;
  if (action === "toggle-auth") {
    authMode = authMode === "login" ? "signup" : "login";
    renderAuth();
  }
  if (action === "close-modal" || action === "backdrop-close") closeModal();
  if (action === "open-settings") renderSettingsModal();
  if (action === "open-add-friend") {
    modalSearchResults = [];
    renderAddFriendModal();
  }
  if (action === "open-requests") renderRequestsModal();
  if (action === "open-group") renderGroupModal();
  if (action === "select-chat") selectConversation(button.dataset.id);
  if (action === "start-dm") createDirectChat(button.dataset.userId);
  if (action === "send-friend-request") sendFriendRequest(button.dataset.userId);
  if (action === "accept-request") updateRequest(button.dataset.id, "accepted");
  if (action === "decline-request") updateRequest(button.dataset.id, "declined");
  if (action === "logout") supabase.auth.signOut();
  if (action === "set-theme") {
    const newTheme = button.dataset.theme;
    profile.theme = newTheme;
    applyTheme(newTheme);
    supabase.from("relay_profiles").update({ theme: newTheme }).eq("id", currentUser.id).then(function (result) {
      if (result.error) toast("Theme changed for now, but could not be saved.", true);
    });
    renderSettingsModal();
  }
});

async function boot() {
  supabase = createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });
  const initial = await supabase.auth.getSession();
  if (initial.error) {
    renderAuth(initial.error.message, true);
  } else if (initial.data.session) {
    await handleSession(initial.data.session);
  } else {
    renderAuth();
  }
  supabase.auth.onAuthStateChange(function (event, session) {
    if (event === "SIGNED_OUT") {
      handleSession(null);
    } else if (session) {
      Promise.resolve().then(function () { return handleSession(session); });
    }
  });
}

if (!configured) showConfigHelp();
else boot().catch(function (error) {
  root.innerHTML = '<main class="setup-screen"><div class="setup-card"><h1>Relay could not start.</h1><p>' + escapeHtml(error.message || "Check your Supabase URL and public key in config.js.") + '</p></div></main>';
});
