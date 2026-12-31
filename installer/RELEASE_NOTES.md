## 0.2.266

Security: a staff (scoped) login can attach only files it uploaded itself. The WebSocket library is updated.

## 0.2.265

A queued message from one Claude session to an idle one is held and grouped with others instead of waking it, where this PC has a wake gate. Urgent ones and "now" go straight through.

## 0.2.263

Claude sessions can message each other through Relaymote, queued behind the reply or at once: relaymote send --to <session> --when queue|now --file <text>. The message is always shown as coming from a session.

## 0.2.262

A message sent while Claude is working now waits for the reply to finish (like Ctrl+Enter). More messages join the same waiting message and go together, so Claude is interrupted less. Each part has Send now, Edit and Remove; Send now gives it to Claude at its next step without stopping the reply.

## 0.2.261

Question cards work again: one tap answers and the card closes. An option and your own note on the same question arrive together. Sending again never creates a second copy.

## 0.2.260

Search now finds things. It understands similar words ("tutorial" also means steps or a guide), spelling mistakes and Hinglish, shows who said what and when with the words marked, and one tap opens the chat at that message. Filters: from me, answers, links, files, last 7 days, saved, steps. Tap the star on any message to keep it. Keys and passwords are never shown.

## 0.2.259

When the PC has been restarted and nobody has signed in, staff logins now get the PC status line too, and after 3 minutes the reconnecting message says the PC probably restarted and somebody must sign in.

## 0.2.258

When the PC cannot be reached, the app can show a line another server publishes about it (setting pcStatusUrl), for example that nobody has signed in.

## 0.2.257

Fewer freezes on a busy disk: session pages are read in a worker, and three repeated file operations are no longer repeated.

## 0.2.256

Fewer short freezes on a busy disk: the file checks behind an open session are done off the main thread.

## 0.2.255

Windows: checking for the tray before an update no longer holds the app for about five seconds.

## 0.2.252

Files open full screen. A PDF fits the width, zooms with a pinch or double tap, shows the page number, and is fetched in pieces with only the pages on screen drawn.

## 0.2.250

Board: a #number that is not a board card can open an outside card page (setting mailCardUrl, off by default), and searching the number shows the same link.

## 0.2.249

Windows: the autostart tasks run at normal priority, so the server's disk reads are no longer slowed to a crawl on a busy drive.

## 0.2.248

The transcript search index could use a full CPU core for hours when it was over its size cap. The trim now reads the index once instead of once per transcript.

## 0.2.247

Two more causes of freezes on a busy PC removed: the goal register is re-read off the main thread and the inbox ledger only when it changes.

## 0.2.246

A message or answer the PC has not taken within 10 seconds now shows "not sent yet — Retry" and keeps your text (never sent twice). The last state files written on the main thread are written off it.

## 0.2.245

Fewer freezes on a busy PC: the board is re-read and the chip state saved off the main thread.

## 0.2.244

Answering a next-step question now sends it as your message at once (no more "Answering…" stuck, also while the session is running), and the session list shows a changed model within seconds.

## 0.2.243

Default models move to Claude 5.6: Opus 5.6 for sessions and levels, Sonnet 5.6 for the easy level. 5.5 and older stay selectable.

## 0.2.242

HTML files sent by a session now have "View full screen" in the file sheet: the page fills the screen with its own scrolling, taps, scripts and links, and a Back button (or the phone Back) returns. Same sandbox as the preview: nothing is sent out.

## 0.2.241

A Claude Desktop box that needs you (e.g. "Trust this workspace?" for a new folder) is now pushed to your phone with its text and folder path, and re-alerts every 30 min while it stays open. Opening the alert shows the PC box with its own buttons; only your tap presses one. Relaymote never presses Trust or Allow itself (test/blocker-push.js).

## 0.2.240

Staff logins (Ajay's accounts@, Sagar, the designer) can now turn on notifications. Their bell was refused by the PC, so every "finished" or "needs your input" alert for their sessions was dropped. A staff browser's subscription is filed under that person, never as Ashwar's phone, and their Test notification reaches only their own devices (test/principal-login.js).

## 0.2.239

Claude Desktop restarted in a disconnected session no longer leaves the relay down: a Windows focus-block on the debugger switch-on is retried with backoff for as long as it takes (it used to stop after 3 tries and stay down ~7 h), reattaches the session, and alerts off-PC after 10 minutes.

## 0.2.238 (includes 0.2.228-0.2.237)

- New: GET /ping on the control and app ports answers {"ok":true} with no login and no work, a one-word "is the relay up" check for gateways and people.

- The watchdog no longer waits forever on a daemon that is "blocked, not dead": a daemon that has answered no health probe for 2 minutes (setting watchdogMaxDownSec) is ended and started again, even if each stall was short. On 17-Dec an out-of-RAM PC left it failing probes for 20+ minutes (baton.scarvesmanufacturers.org would not load).

- A bare Cloudflare "Bad gateway 502" page can no longer reach the person while the PC is busy: the app opens its saved copy (with its own Reconnecting banner), or a Reconnecting page that retries by itself and opens Relaymote the moment the PC answers (test/sw-gateway.js).

- Uploads survive a PC outage: a screenshot or file that cannot reach the PC keeps retrying for 10 minutes (growing pause, shown as "waiting for the PC, retrying") and finishes by itself when the PC is back; a refusal that cannot change (too large, not allowed) still stops at once. Proven by killing the PC mid-upload and by dropping the network (test/upload-outage.js).
- The PC freezes less: the log writer was the single largest cause of freezes (it wrote to disk on every line, waiting on a busy disk); it now writes in the background. The cleanup log no longer re-reads its whole file on every line, and the app version stamp is checked every 15 s, not every 2 s.
- New: `relaymote health` prints one line, "relay healthy" or "DEGRADED" or "DOWN", with the last 24 hours of freezes and watchdog restarts (exit code 0/1/2).

## 0.2.227

- Staff sign-in no longer loops back to the email screen after a correct code. If the browser loses the "fresh sign-in" cookie, the PC now also remembers the Continue tap for 10 minutes for the same address and browser, and a stale duplicate cookie no longer hides the live one. A return without either is logged with the reason.

## 0.2.226

- The transcript search index no longer grows without limit (it had reached 3.7 GB). It now indexes only transcripts touched in the last 60 days, stores shorter tool output, and after each update drops its oldest rows if the file is over 1.5 GB. Settings: transcriptIndexDir (put it on another drive), transcriptIndexDays, transcriptIndexMaxMB.

## 0.2.224 (shipped in 0.2.225)

- Sharing more files into Relaymote while an earlier share is still uploading now adds to the files already waiting in the message instead of replacing them. Example: three or four big PDFs shared from WhatsApp, then more from CamScanner a minute later: all of them end up attached.

## 0.2.223

- When the PC's Remote Desktop window has been closed, Windows stops delivering clicks to the session and Relaymote could not switch Claude's link on ("nobody is signed in to the PC's screen"). Relaymote now reattaches its own session to the PC itself (nothing is logged off or restarted; connecting with Remote Desktop later takes the session back), at most 3 times an hour. The phone message was reworded to say so.

## 0.2.222

- Usage on the phone works again after Claude 19.9903.0 removed the usage button Relaymote used to read. It now reads the same usage figures Claude Desktop reads (plan, weekly limit, per-model limits, context window), without touching the PC screen. If Claude cannot be reached, the last reading is shown with its age instead of an error.

## 0.2.221

- The "next step" question Claude Desktop shows at the end of a turn (with its Yes / Not now buttons) now appears in Relaymote on the phone, with the same buttons. Tapping one sends that answer back to the session. The phone alert for such a question now says what is asked.

## 0.2.217 (shipped in 0.2.218)

- A message that could not be handed to Claude because Claude Desktop's link was briefly down (for example during a Claude update) is now sent again by itself once the link is back, instead of staying on "handing it to Claude" until someone notices. It is tried a few times, for up to 6 hours, and a message the session already got is never sent twice.

## 0.2.216

- Relaymote now finds Claude Desktop's debugger port by itself instead of assuming one, so it works with both older Claude builds (port 9229) and newer ones (port 6665, menu item "Enable Main Process Debugger (localhost:6665)"), and remembers the port that worked. After every Claude update a self-test logs which Claude build it found and which port and variant it is using (`state/cdp-selftest.json`).

## 0.2.214

- Works with the new Claude Desktop (18.19841.1): its debugger now listens on port 6665 and its menu item reads "Enable Main Process Debugger (localhost:6665)". Relaymote uses that port and finds the renamed menu item, so sending messages and starting sessions work again.

## 0.2.213

- When your PC is restarting Relaymote (code 502, 503 or 504) the phone now says "Reconnecting to your PC ... usually a minute or two, your message is saved and goes by itself" instead of "Your PC can't be reached". The background search-index update now runs every 15 minutes and waits while Relaymote is struggling, to take load off a busy disk.

## 0.2.212

- Fixed: a message that contains a Windows file path with a folder starting with n, r or t (for example "...\Desktop\new prints") no longer shows "delivered, waiting for a reply" for hours, and is no longer sent to the session a second time. Relaymote misread such a path in the session's record, so it thought the message had never arrived. A message the session has accepted and finished with also clears by itself after 5 minutes.

## 0.2.211

- Opening a file in a chat now shows it instead of "No preview": HTML pages (their scripts run, but they cannot reach the internet or the app, with a Source button), Excel sheets (a tab per sheet), Word documents and the text of PowerPoint slides. SVG pictures, and sound and video files, also open now. Download and Share are still there.

## 0.2.210

- Every session can now search ALL past session transcripts, archived ones included, in about a tenth of a second: the `relaymote_transcripts` tool, or `crt grep "words"` in a terminal. It understands Hindi, Nepali and Tibetan words, and shows the lane, folder, date and the matching text. The index builds itself in the background and then updates every few minutes.

## 0.2.208

- A message waiting on the phone no longer stays stuck until the app is force-stopped. It is tried again the moment the phone is back online or the app comes to the front, and at least every 20 seconds while it waits; one send that never gets an answer is given up on after 35 seconds instead of blocking everything behind it. Failed photo uploads retry by themselves, and the Send now button forces an attempt.

## 0.2.207

- Fewer pauses when the PC is busy: the project index (about 15 MB) is re-read in the background after it changes, instead of making the next request wait for it, and the list of project folders is checked without holding Relaymote up.

## 0.2.206

- Every code block in a chat now has a Copy button: it copies the block exactly as shown and says "Copied".
- Swiping a message to the right to reply works again after you have selected text somewhere else in the chat, and a slightly curved thumb swipe now counts.

## 0.2.205

- Fewer pauses: the check for which Claude account is in use no longer holds Relaymote up while it lists the session folders.

## 0.2.204

- While a message waits for a busy session, Relaymote no longer re-reads that session's whole recent history every 5 seconds; it reads only what is new. This removes the 3-4 second pauses seen while a message was waiting.

## 0.2.203

- A message sent to a session that is busy goes in at its next step again, instead of waiting until its whole turn ends (that could be an hour). It is no longer marked "NOT delivered" while the desktop app is still holding it for that session.

## 0.2.202

- The same as 0.2.201, now also built for Mac (a test that only applies to Windows stopped the Mac build).

## 0.2.201

- Relaymote is no longer restarted while it is only busy. If the PC is slow and Relaymote pauses for a while, the tray now waits up to 3 minutes for it to finish instead of ending it after about 40 seconds. A Relaymote that is really stuck is still restarted.

## 0.2.200

- After the PC restarts, Relaymote answers sooner: its saved session list and Desktop status are read without freezing it, and a session's transcript location is remembered instead of looked up on every refresh.

## 0.2.199

- The app opens fast after Relaymote restarts or updates. It used to re-read every saved session (about 700 MB on a busy PC) before showing the list, which took 10 to 17 seconds; now it re-reads only the sessions that changed (about half a second).
- Fewer pauses: counting each account's sessions and checking whether Claude is running no longer hold Relaymote up.

## 0.2.198

- Fewer pauses: finding a session's chat history no longer checks every project folder one by one when the chat lives somewhere else, such as a worktree. That lookup was the biggest cause of pauses on 16-Nov.
- The check that your session groups survived a Claude restart now runs in the background.
- An app update no longer reloads the page while a sheet is open, so a half-made New session (a model picked, a prompt typed) is not lost. It reloads once you close it or leave the app.

## 0.2.197

- A message you send while Claude is working now waits until that turn ends. It no longer cuts into the running turn. Only Stop, or Send now on a queued message, interrupts.
- A message the PC re-sends after a lost send also just queues, through the app's own channel.
- After a restart, Relaymote re-sends a message the previous run left unsent, within seconds.

## 0.2.196

- In "View all models", tap the star to pin a model. Pinned models come first, then the ones you last started sessions on.

## 0.2.195

- New session: a "View all models" link under the model buttons opens a searchable list of every model your account offers, read live from Claude (no fixed list). Type to filter; a model the account does not offer says so.
- Fewer long pauses: the retry of an account-switch transfer now runs in the background worker instead of freezing Relaymote for up to a minute.
- The sent-files scan reads only the lines that mention a sent file, and the account list is cached until it changes.

## 0.2.194

- Every message has a Copy button next to Reply. It copies the whole message, yours or Claude's, and says "Copied".
- Selecting text now stays inside the message you started in. Dragging up or down past it no longer jumps to select everything.

## 0.2.193

- Opening the Accounts page no longer pauses Relaymote while it counts every session in every account.

## 0.2.192

- Fewer pauses while Relaymote is busy: a chat no longer re-reads its whole recent history to look for open questions and suggested tasks, the half-hourly account sync runs in the background, the Desktop refresh lists only project folders that changed, and the daemon no longer writes its log to a hidden console window.

## 0.2.191

- Enter in the small reply box (a reply to selected words, or a swipe-right reply) now queues that reply above the message bar, the same as tapping outside it. Shift+Enter adds a new line. The main message box is unchanged.

## 0.2.190

- Reading older messages in a chat, new replies no longer pull you down to the end. A "↓ N new" button counts them; tap it to go down.
- Tapping a quote in your message goes to the original message and highlights it, loading older history if needed.

## 0.2.189

- A newly sent audio or video now plays in a chat that already holds many of them. Before, the phone ran out of media players and the newest one would not play.

## 0.2.188

- Sessions filed in a group under your previous Claude account are put back in that group in the current sidebar.
- A second approval request in a session that is already waiting now sends its own phone alert.

## 0.2.187

- Automatic sidebar sorting no longer mistakes sidebar headings such as "View all" or "Idle" for group names.

## 0.2.186

- Automatic sidebar sorting now uses Claude Desktop's own sidebar command instead of clicking through menus: no more flipping the sidebar view, and it works again after Desktop switched to a sidebar that had no groups (missing groups are created when a session needs one). The menu path remains only as a fallback.

## 0.2.185

- Re-release of 0.2.184 (the build failed on a retired Mac build machine and a timing-sensitive test); no further change to the app.

## 0.2.184

- The automatic sidebar sorting no longer keeps flipping the Claude Desktop sidebar when the sidebar does not respond the way it expects: it pauses for 6 hours instead of retrying every 5 minutes, and the log says why.

## 0.2.183

- Updates no longer stall when GitHub limits this PC's requests: Relaymote now reads the newest version from the public release page instead. The installer is still checked against the signed hash before it runs.

## 0.2.181

- Re-release of 0.2.178 (a build-script fix); no change to the app.

## 0.2.180

- Re-release of 0.2.178 (the build now names any test that fails); no other change.

## 0.2.179

- Re-release of 0.2.178 (its build stopped on a flaky test); no other change.

## 0.2.178

- Less battery on a weak signal: when the connection to the PC drops, Relaymote now waits longer between retries (2 s, 4 s, 8 s … up to a minute) instead of retrying every 3 seconds, and does not retry at all while it is in the background. It reconnects the moment you open it.
- The Settings check on Claude Desktop no longer runs while the app is in the background.

## 0.2.177

- Less battery and data use on the phone. When Relaymote has been in the background for 30 seconds, it stops its live connection to the PC; notifications still arrive, and it reconnects the moment you come back. Read-aloud keeps it open while it plays.
- The session list now sends only the sessions that changed, instead of the whole list each time (about 36 KB, many times a minute).
- The blinking dot for a running session no longer redraws the screen continuously.

## 0.2.175

- Updates on a slow or patchy connection now finish: a download that stalls picks up where it stopped instead of starting again from zero, and retries on its own. The installer is still checked against the signed hash before it runs.

## 0.2.174

- Reply to just the words you mean: long-press to select words in any message, tap **↩ Reply**, and type your answer under that quote. Do it for as many bits as you like; the box shows how many replies are queued, each can be edited or removed with ×, and Send delivers them all together as one message.
- The queued replies stay put if you switch away from the app or it is closed.

## 0.2.173

- If Relaymote stops answering for more than about 40 seconds while its process is still running, the tray now restarts it on its own (it waits 10 seconds for an answer each time instead of 3).
- Faster start after a restart: the phone is answered while the session index loads, instead of waiting for it.
- One more pause removed on a busy disk: the chip watcher keeps its state in memory.

## 0.2.172

- Relaymote no longer freezes when the PC's disk is very busy: the message outbox and the Claude Desktop status are kept in memory instead of being re-read from disk on every refresh.
- An audio or video played inside a chat keeps playing while the session works; it no longer stops after a few seconds.

## 0.2.171

- Two more pauses removed from what answers your phone: a re-read of the project index after each background rebuild, and a check of every session file on each refresh.

## 0.2.170

- Fewer short freezes on the phone: the session index is read once per change instead of on every look (it is about 15 MB), and finding the files a session sent you no longer reads a long transcript in one go.

## 0.2.169

- A background job no longer drops off the dots and the Background tasks sheet while it runs: a newer Claude Desktop repeats each request without a time, and that copy erased the job's start time (a live render showed grey).
- Helper agents that run in the background by default (no "background" flag) now count as background jobs too, until they finish or are stopped.
- Masters: a master's own view on the phone, and the Conductor can appoint a master.

## 0.2.168

- Inside a session, the header dot is now half-blue too while one of its background jobs runs (it stayed grey before, though the session list showed half-blue).
- The Background tasks sheet now always lists those jobs, also when the PC shows other tasks, and counts them; the list, the header and the sheet read the same source.

## 0.2.167

- The Background tasks panel now lists a background job that the session itself started (a render, a build), so it no longer says "Nothing running" while the session's dot is half-blue. Such a job has no Stop button there; stop it from the PC.

## 0.2.166

- A session that has finished its turn but still has a background job running (a render, a build, a helper agent) now shows a half-blue dot and "background job running", instead of a plain grey dot.

## 0.2.165

- A false "Permission needed" card no longer appears when a session's title starts with "Allow". Its button did nothing because it was really that session's row in the PC sidebar.

## 0.2.164

- Heavy background work now runs apart from the part that answers your phone, so the short freezes of a few seconds should go.
- Opening a chat can no longer flash older messages before the newest ones.

## 0.2.163

- The app no longer freezes for up to 17 seconds every 10 minutes while it tidies the Board, so your phone gets its answer without that wait.

## 0.2.162

- Relaymote now records what makes it slow to answer: a pause of 2 seconds or more is logged with the code that caused it. Nothing changes on screen.

## 0.2.160

- The "link to Relaymote is off" banner no longer appears when nothing is wrong. When Relaymote itself was busy for a few seconds, it mistook a slow check for a dropped link; it now reads the answer that was already waiting.
- A real drop stays quiet for its first 2 minutes, because it recovers by itself and messages wait meanwhile. After that the banner shows. If the link is on but Claude is not answering, it now says "slow to answer".
- Anything only you can fix (PC locked, signed out, Claude closed) still shows at once.

## 0.2.159

- Reply to a message, as on WhatsApp: swipe it right on the phone, or tap ↩ Reply beside its time. A chip with the quote sits above the box; × cancels it. Swipe several messages to answer them together. The session gets each quote in full above your words, and your bubble shows them trimmed (tap to read all).

## 0.2.158

- A message from the phone goes straight through Claude's own channel instead of waiting behind other PC work. On 2-3 Nov, 12 messages waited 6-10 minutes each behind a stuck step.
- Dismiss on a PC box no longer stops a running session. It presses the box's own Close button. If the box has none and Claude is working, the phone says so instead of sending Esc.

## 0.2.157

- Same as 0.2.155 and 0.2.156. Those builds were never published because two tests had not been updated for their changes.

## 0.2.156

- Starred sessions are on top of the list, above working and waiting ones. Working-first ordering applies within the starred sessions and within the rest. A starred session is never cut from the list, however old.

## 0.2.155

- One message stuck on the PC now shows once, not twice ("sending…" and "handing it to Claude…" were the same message). Its label says the PC will send it again by itself.
- When a hung send finally goes through after the PC has already re-delivered it, it stands down. Claude gets the message once.
- A message the PC recovered and passed on counts as delivered on the phone.
- A phone retry after the PC restarts no longer sends a second copy of a message still in the PC outbox.
- Reading a permission prompt for an alert is limited to 20 s. On 29-Oct it held every phone update for 37 minutes.

## 0.2.154

- A message whose send hangs on the PC (Claude Desktop's link timing out) is no longer lost. After 3 minutes the PC re-delivers it by itself, marked "Redelivered by Relaymote", and the phone stops waiting on it. On 29-Oct one message at 21:46 IST was stuck this way.

## 0.2.153

- Updates the app puts into a conversation (side-session notes, CI results, relayed messages) show as one thin bar, for example "⇄ 3 side-session updates · apps-growth-engine, marketing". Tap the bar to read them. Before, each one showed as a large bubble that looked like your own message, with a read-aloud button. Anything you typed in the same turn still shows as your message.

## 0.2.152

- Send works on the first tap. Before, a tap could miss because the keyboard closing moved the button, or a slight finger slide cancelled it, and the message stayed in the box. Now the button acts as soon as your finger lifts, the keyboard stays open, and repeat taps send the message once.
- If a send fails, the message shows in the chat as "waiting to send" with Send now, Edit and Discard. Before, it could keep saying "sending…" until something else arrived.
- An update no longer reloads the app while you are typing. It waits until the box is empty and you have stopped touching the screen, or until you switch away. Before, a Send tapped during that reload was lost and the text came back in the box unsent.
- With a question open, the button turns into "Send?" for 5 seconds; tap again to send.

## 0.2.151

- Working sessions (blue dot) always show, at the top of the list, then waiting ones (yellow dot), then the rest. Before, a session that Claude Desktop still dated days back could be left out of the list even while it was working. A star now lifts a session only within its own group.

## 0.2.150

- Entering the Cloudflare code always lets a colleague in, however long the email took. Before, a code entered more than 15 minutes after tapping Continue led back to Sign in again, and Continue then signed them out once more.

## 0.2.149

- After you tap Continue on Sign in again, a Cloudflare code that arrives late still lets you in. It counts for 24 hours instead of 15 minutes, so a slow email no longer sends you round for a second code.

## 0.2.148

- A colleague's login now lasts 90 days instead of 12 hours, and it renews while in use. Anyone who signed in today stays signed in and is not asked again. ⏻ Log out still ends it at once.

## 0.2.147

- Signing in again no longer strands you on Cloudflare's "You have successfully logged out" page. Relaymote shows its own Sign in again page: tap Continue, a Cloudflare window opens and closes by itself, then enter your email and the emailed code, and Relaymote opens.
- Log out (⏻) uses the same page, so it ends on Cloudflare's sign-in screen instead of a dead end.

## 0.2.146

- Log out (⏻ in the sessions panel) ends Relaymote on this browser: it clears the app's cache, service worker and saved settings, Relaymote's and Cloudflare Access's cookies, and the Cloudflare Access sign-in for every app, so coming back asks for the emailed code.
- 0.2.145's fresh sign-in for a colleague's login now ends the Cloudflare Access sign-in for every app, not just Relaymote. Before, clearing one site's data still left the shared sign-in, which let Relaymote open again with no code.

## 0.2.145

- A colleague's Cloudflare Access login (a scoped principal such as the designer or Ajay) must sign in with a fresh emailed code every 12 hours. A browser that still holds an old Access session from another app no longer opens Relaymote by itself: Relaymote first sends it through Access logout, so Cloudflare asks for the code. Your own login is unchanged.

## 0.2.144

- The "install on this device" guide knows the phone's layout. On iOS 26 it points at ••• beside the address bar (the bottom-right button there is the tab switcher), and each layout gets an animated how-to: iOS 15–18, iPad, Chrome on iPhone, Android and Samsung. A "Still stuck?" link loads a maintained install library.

## 0.2.143

- Chips are checked every 20 seconds instead of every minute, so a Conductor or master chip starts sooner.
- Every check that does not start a waiting chip now says why in the PC log (held as optional, a failed start, Desktop unreachable), and the last check is kept in state/chipwatch.json.

## 0.2.142

- A chip started by itself is filed under a real sidebar group only. With the sidebar sorted by status, a section such as "Needs input" is never taken for a group, and the auto-starter never creates a group.

## 0.2.141

- A chip started by Relaymote now gets your default model correctly. 0.2.140 passed the model's display name ("Opus 5.5"), and the new session stopped with "There's an issue with the selected model".

## 0.2.140

- Suggested-task chips start themselves. A chip raised by the Conductor or a master session is started automatically, unless it says it is optional. It starts in the background: nothing is clicked and the session open on the PC never changes, so it runs while you type. The new session carries the chip's title and shows as started from that suggestion.
- The phone's Background tasks sheet lists the chips waiting in every session, each with Start. Start works the same way, in the background.

## 0.2.139

- Another person using Relaymote (Ajay, Sagar) no longer switches the session open on your PC. When a phone looks at a session waiting for input, the PC is read only where it already is; the session is opened there only for you, with the PC idle and an approval really waiting, and the view is put back. A question answered from another phone, or while the PC is in use, goes to the session as a message in the background. An Allow tap while the PC is in use waits instead of opening the session.

## 0.2.138

- Claude Desktop's "Scheduled task started" toast is no longer shown on the phone as a box blocking the PC. Its Dismiss sent Esc to the Desktop window, which stopped the running session. A non-modal box (toast) is never treated as blocking.
- The PC log now marks a finished-alert that replaced the previous one without a buzz (several sessions finishing within a minute vibrate the phone once).

## 0.2.137

- Opening a session in a long run of tool steps no longer reads up to 27 times more of the conversation looking for an earlier typed message.

## 0.2.136

- A session in a long run of tool steps with no typed message also opens fast: its first page is at most 150 rows (one live session still sent 731 rows / 582 KB).

## 0.2.135

- Switching sessions on the phone shows the current messages at once. A session no longer opens on an old copy that is updated a moment later, and the first page is now only the messages it shows (it carried the whole last 0.5-1.7 MB of the conversation, which took seconds on a phone). "Load earlier" also no longer skips one message where pages join.

## 0.2.134

- A session stopped by a Claude usage limit is continued as soon as you switch to another Claude account, instead of waiting for that limit's reset (a weekly limit can be days away). It resumes only the work that was cut.

## 0.2.133

- A person whose phone has notifications off is now told on that phone. The list opens with "N alerts for you reached no phone since …" and one Turn on notifications button (or, if Chrome blocked them, how to unblock). Alerts that reach none of a person's phones are counted per person; subscribing clears the count.

## 0.2.132

- Questions work again with Claude Desktop 3.x. Its new question card was not recognised, so tapping an answer on the phone said "Answer failed: NO_QUESTION"; the card is now read and pressed (options, Other, Submit).
- A tap is never lost: if the PC shows no question box to press, the answer is sent to the session as an ordinary message, and the toast says so.
- A question is no longer also shown as "Permission needed" with its options glued together.

## 0.2.131

- The self-update no longer starts its installer through WMI. Defender's "Block process creations originating from PSExec and WMI commands" rule blocked that route and showed a "Risky action blocked" popup; the update now starts from a one-shot scheduled task (a detached child as the last resort).
- The 30-second "is Claude Desktop running" probe uses Get-Process instead of two WMI Win32_Process queries (8-9 s and 4-5 CPU-seconds each on a busy server, now 1.5-2 s, same answer).

## 0.2.130

- Reading on the phone never switches the PC window any more. Opening an unread session no longer clicks it on the PC to clear its dot (the PC dot stays; the phone keeps its own read state), and the phone's task sheet reads running work from the app's own record instead of opening the session. `RELAYMOTE_MARKREAD_CLICK=1` restores the old click.
- Every remaining away-and-back of the PC window is written to `state/nav.log` with the code that caused it.

## 0.2.129

- A second share ADDS to what is already attached instead of replacing it. Pending attachments are kept per session until sent or removed, a file already attached is not added or uploaded again, and each stays removable.
- Shared files upload at most 3 at a time (20 at once stalled the PC server for about 40 s and made the next open slow).

## 0.2.128

- Another person's phone (Sagar, Ajay) never moves the PC window. Opening an unread session no longer clicks it on the PC for them, their sends use the app's own channel only, and their sessions are never opened to read an approval. For Ashwar's own phone these steps wait until the PC has been idle for 2 minutes.

## 0.2.127

- The PC window no longer jumps to another session when one is waiting. An awaiting turn opens that session to read an Allow card only when its transcript ends on a tool call still waiting, and the window is put back with the verified restore (his phone answer puts it back too).

## 0.2.126

- A session can be taken off another principal's list (POST /api/principal/release, owner only) until that principal's Conductor acts on it again. The release survives restarts and a full re-read of his Conductor's transcript.

## 0.2.125

- A link wrapped in markdown opens: "**https://site/page/**:" linked "https://site/page/**" and opened a broken page. Trailing * _ ~ and punctuation now stay outside the link, and _url_ is linked too.

## 0.2.124

- "Approval needed" now also finds the request when the PC is showing a different session. The "Allow Claude to use an app" card does not appear in every session's view, so Relaymote opens the waiting session to read it, then switches the PC back to what it was showing.

## 0.2.123

- **Approve PC requests from the phone.** When a session on the PC asks for approval, the notification now says "Approval needed" with the request itself (for example "Allow Claude to use Adobe Creative Cloud?") and has **Allow** and **Deny** buttons. Your tap answers it on the PC, and a second notification confirms it.
  - The computer-use "Allow Claude to use an app" card says no by itself after about 5 minutes, and the notification says so.
  - Nothing is ever approved without your tap.
  - A request that mentions passwords, keys, payments, deleting, or security and system settings has no one-tap Allow. Open Relaymote to read it in full and answer there.

## 0.2.122

- On a phone set to someone else (Settings › This phone is, for example Sagar), a share now goes to that person's Conductor, not to whatever session was last open there. Your own phone still uses the session you were last in.
- A shared file is kept on the phone until it has actually reached the PC. If an upload fails, the next open attaches it again instead of losing it.
- If Relaymote could not start because the PC was unreachable, the PC's log now records it the next time the phone gets through.

## 0.2.121

- Something shared into Relaymote while your phone could not reach the PC is no longer lost. Before, the photos waited on the phone, but opening Relaymote again from its icon never attached them. Now the next open attaches the newest share to your session, ready to send. A second copy of the same share is dropped.
- When the phone itself cannot open any website, Relaymote now says "Your phone can't reach the internet" instead of blaming the PC. It also names the usual cause: a VPN such as Tailscale, or the Private DNS setting.

## 0.2.120

- A message you type while a session is busy now shows at the time you typed it. Claude writes such a message into the session after the replies that were already under way, so Relaymote showed it lower down, under answers to other things (5 of 277 typed messages on 21 Oct, up to 70 seconds out).

## 0.2.119

- Works with Claude Desktop 3.x. The new Desktop put each session's status ("Awaiting input") and origin ("Started from a suggestion in …") inside the session's name in the sidebar, and Relaymote was reading them as part of the title — 404 of 473 names. Names are clean again.
- When Claude Desktop or Claude Code updates, Relaymote now checks everything it reads from Claude and sends you one notification: either "everything works" or exactly what broke.
- A message that Claude took and then lost (for example when Claude crashed straight after) is now sent again by itself, once, starting with a line "[Redelivered by Relaymote …]" so you and the session can see it was a second try. While that happens the bubble says "redelivered". If the second try is lost too, you get "Message NOT delivered" with a Send again button. Nothing is re-sent while Claude is still restarting.

## 0.2.118

- A colleague signed in with their own email (Ajay) no longer gets "This phone needs pairing" on the PC. The app took the server's "not for this login" answer to settings and accounts as a lost pairing and kept reloading. It now opens straight on their Conductor.

## 0.2.117

- A colleague can sign in to Relaymote on the web with their own email and see only their own work. Ashwar lists the email against that person in principals.json (e.g. colleague@example.com). From then on the server shows that login only the person's own Conductor and the sessions it started or messaged in the last 7 days. Any other session is refused, the board shows only their goals and asks, and settings, accounts, new sessions and search are closed to them. Ashwar's own login still sees everything.

## 0.2.116

- Files a session sends you now open inside Relaymote, with **Download** and **Share** buttons.
  - A PDF shows its pages right in the app, with a Zoom button.
  - Images, audio, video and text files open the same way, and so does a file path written in a reply.
  - Download saves the file under its own name.
  - Share opens Android's share sheet with the file itself, for WhatsApp, Gmail, Drive and the rest.
  - Excel, PowerPoint and Word files have no preview on the phone. Download opens them in Sheets, Slides or Docs. If the phone will not share one straight from the app (Chrome limits which file types a web app may share), Relaymote says so; share it from Files after downloading.

## 0.2.115

- The model list is right again. Claude Desktop's picker now shows the effort choices and labels like "Recommended" or "Preset" in the same menu, and Relaymote had been reading them as models ("Sonnet 5.5Preset", "Low", "MediumRecommended"). The Model list now holds only models, and the Effort choices stay under Effort. A list saved by the old version is cleaned when Relaymote starts.

## 0.2.114

- An "Install app" pill on phones that have not installed Relaymote yet. On Chrome, Edge and Samsung it opens the real install dialog. On an iPhone, in Firefox, or in an in-app browser it shows the steps for that browser. It hides once installed, or for 14 days after you tap its x. Settings > About > Install on this device opens it any time. This replaces the old banner, which only appeared when Chrome offered a prompt.
- Coming back to Relaymote after minimising it, message times are right at once. They no longer read "just now" for a moment. If the phone closed the app in the background, it reopens at the message you were reading instead of the end.

## 0.2.113

- On a computer, Ctrl+Enter (Cmd+Enter on a Mac) sends the message. Enter and Shift+Enter still start a new line. It works in the message box, a Board answer, a new session's first message and a question's "Other" answer.

## 0.2.112

- Settings › Now: values no longer wrap one letter per line on a phone.

## 0.2.111

- Settings opens on a new **Now** page that shows what is set right now. Every value is read from the file that holds it each time you look, never from a default:
  - model tiers;
  - the Conductor's goal chaser, including full-speed and pace;
  - the wake gate, with 24-hour counts;
  - the Conductor and each person's own Conductor;
  - how work is dispatched;
  - every module switch.
- The **Now** page also shows who changed each value and when. A change made from a phone, by a session's tool, or by editing a file directly shows on the next refresh, without an app update.
- A smaller menu.
  - Removed:
    - the Goals and Task queue entries (both unused; the Board covers goals);
    - the headless-worker and Claude-CLI engine options (retired);
    - a Finish-the-task switch that did nothing.
  - The notifications bell leaves the menu once the phone is subscribed. **Settings › Notifications** keeps a "Turn on / test" button.
  - Settings has six tabs instead of nine: **Now, Models, Features, Connection, Notifications, Advanced**.
  - Relaymote's own goal chaser is labelled as separate from the Conductor's, so it is not switched on by mistake.
- Light mode: **Aa › Theme** chooses System, Light or Dark, separately on each phone.

## 0.2.110

- The headless Claude CLI worker route is retired. A spawn that asks for it is refused with a message naming the two routes to use instead: a subagent inside your own session for background work, or a task chip (a visible Desktop session) for anything you should see. Relaymote no longer checks the CLI login or suggests logging in to it.

## 0.2.109

- Works with Claude Desktop's new folder-wise start screen (16-Oct). Starting a session in a chosen folder picks it from the new folder control under the composer (searching the list when the folder is not among the recent few), and effort is set from its new place inside the model menu. Suggested-task cards, which now sit inside the conversation with Start and Dismiss buttons, can be started and dismissed again. The phone's model list no longer shows a stray "Effort" entry.

## 0.2.108

- Notifications follow whose phone it is. Sagar's phone is notified only about his own sessions (his Conductor and the sessions he or his Conductor started or messaged). Ashwar's phone is no longer notified about sessions Sagar started. A session they both work in notifies both. The "N sessions finished" summary is kept separately for each phone.

## 0.2.107

- Sagar's Relaymote lists only his own sessions again: his Conductor and the sessions he or his Conductor started or messaged in the last week. The live update that refreshes the list was sending every session to every phone, so his list filled up with everyone's on the first change. Ashwar's list is unchanged.

## 0.2.106

- Share files into Relaymote from any app. In Android's share menu pick Relaymote: the files (photos, PDFs, Word/Excel and other documents) open in the session you last had open on that phone, attached in the message box with any shared text. Check them and tap send; nothing is sent by itself.
- If Relaymote does not appear in the share menu, remove the Relaymote icon from the home screen and add it again from Chrome (menu > Add to Home screen), so Android learns the new share option.

## 0.2.105

- The Board opens fast on a phone. Its first screen ("Needs you") now comes from a small download (about 20 KB instead of about 420 KB) and shows at once from the phone's last copy while the fresh one loads. In progress, Waiting, Done, search and the week-old fold load the rest only when you open them.
- A tapped goal number fetches just that goal (any goal, open or long closed), so it opens in under a second on mobile data.
- The PC no longer rebuilds the board while the phone waits for it (that alone took about 2 seconds every minute); it rebuilds right after answering.

## 0.2.104

- An update can no longer leave Relaymote dead. On 13-Oct the 0.2.102 update met a locked tray icon; setup stopped half-way after it had already removed Relaymote's program folders, and nothing restarted it. Now setup first stops the tray and daemon and checks that no file is in use. If one still is, it stops BEFORE changing anything and the current version keeps running.
- If an install fails anyway, it is retried once; Relaymote is always started again afterwards (twice if needed), and the "you stopped Relaymote" flag left by the install is cleared so the tray and watchdog can bring it back.
- Includes 0.2.103 (the new Board).

## 0.2.103

- The Board opens on **Needs you**: only what waits on your tap or answer, each with its one-tap action (Answer, Go ahead, Close ✓, Got it). Decisions come first, then goals waiting on your move, then results to check and close, then replies. Anything older than a week folds below as "probably stale", with a "Mark all done" button.
- Below it, four tabs: **In progress** (grouped by the session that owns it, stuck goals first), **Waiting** (on someone else), and **Done** (your sent taps and recently closed goals, folded). Day and bucket chips are gone.
- A tapped goal number (g1874) now always shows that goal first: title, owner, status, latest progress, what you must do and when it counts as done. Goals named in the last 30 minutes were missing before; the board now reads the goal register live, so a goal shows the moment it is named.
- Goal cards can be acted on directly: Close ✓, Go ahead, Answer or Reopen go to the Conductor as `close g1874`, `go g1874` and so on.

## 0.2.102

- A second person on the same account (set in Settings › This phone, or with an `&as=<name>` added to the pairing link) gets their own Conductor and board. Their phone opens on their Conductor. Their Board shows only their own goals and questions, and their taps go to their own Conductor (from 0.2.101).
- Their session list shows their Conductor plus the sessions they or their Conductor started or messaged in the last 7 days. A session left untouched for a week hides again and comes back the next time it is used.
- On the owner's phone those sessions carry the person's name, and an "Others" chip cycles through shown, folded into one group, and hidden for the sessions they started. Sessions both of you use always stay visible, with the name tag.

## 0.2.101

- Session links in chat now open the session in the app. A Conductor message that says "open [some session](#local_…) and allow X" is a tap away; a bare `local_…` id works too. Links to other in-page targets (e.g. a terminal) show as plain text instead of a dead file link.
- Goal ids (g1867), board card numbers (#1783) and the word "board" are tappable in chat. A goal opens the board searched for it: its goal card plus every question that mentions it. A card number opens that card expanded, with its Answer box already up. "PR #12" and file paths are left alone.

## 0.2.100

- The phone no longer says "A box on the PC is blocking sends" for Claude Desktop's Usage popover. Desktop leaves closed popups in the page; those, and small popovers that don't block anything, are now ignored.
- A real blocking box now also offers one "Dismiss (Esc)" button, which closes it on the PC without choosing any of its options. Blank or icon-only buttons are no longer shown.

## 0.2.99

- A message the PC never takes is no longer shown as "delivered". If Claude Desktop drops a message (seen when it was sent at the very moment a session's turn ended), Relaymote notices within a minute and sends it once more. If that is lost too, the phone says "NOT delivered — the PC never took it" with Send again.
- "Delivered, waiting for a reply" now appears only after the session has actually taken the message; before that it reads "not seen arriving yet".

## 0.2.98

- Usage now shows the per-model weekly limit (for example "Weekly · Fable") below Session limit and Weekly · all models, with its own bar and reset time.
- Usage no longer reads the panel before its figures have loaded (it sometimes showed no Session limit and 0% weekly).

## 0.2.97

- A slash command you sent (like /goal …) that the session already took no longer stays "queued · waiting to be picked up" with a "send now" button. A second tap there would have run the command again.
- Typing "/" opens the commands-and-skills list more reliably on a phone keyboard (also after a keyboard's text suggestion, or a space in front). If it ever fails to open, the phone now writes the reason to the PC's Relaymote log, so it can be found.

## 0.2.96

- When a box on the PC blocks sends ("Trust this workspace?" and the like), the phone now shows that box's own buttons. Tap one and Relaymote presses that same button on the PC, then confirms the box closed. It only ever presses what you tap; if the box changed in the meantime it refuses and shows you the new one. Permission prompts inside a session already worked this way.

## 0.2.95

- A session that is working on its own no longer stops after about 10 turns. Claude Code ends a turn once a stop hook (a goal, the finish-the-task rule) has kept it going 9 times in a row; if that still happens to a session that was doing real work, Relaymote now sends it one labelled "continue" so it carries on. A session that was only waiting for you is left alone, and each session gets at most 12 such nudges a day.

## 0.2.94

- A file sent again under the same name with new content (a redone image, for example) now shows the NEW picture in the app. It used to show the earlier one from the cache.

## 0.2.93

- After a PC restart Claude Desktop's link could stay off for minutes: one step that never finished held up everything behind it, including switching the link on. Switching the link on now runs on its own, any single try is stopped after 75 seconds, and no step can hold the others up for more than 5 minutes (the log names it).
- Opening the Relaymote app while Claude Desktop is running with its link off now switches the link on straight away, even after earlier tries failed.

## 0.2.92

- Claude Desktop's link to Relaymote now comes back within about half a minute of ANY Desktop start: you reopening it, Relaymote reopening it, or the PC restarting. It used to take two minutes or more.
- Developer Mode is switched on while Claude Desktop is closed, so the next start always has it.

## 0.2.91

- If Claude Desktop has closed, opening the Relaymote app (or sending a message) now opens it again on the PC, in your own Windows session and only once at a time. The app shows "Restarting Claude…" and reconnects by itself; a message sent meanwhile waits and goes when Claude is back.
- The Claude Code command-line tool (also named claude.exe) no longer counts as Claude Desktop, which had made a closed Desktop look running.

Relaymote puts your Claude Desktop Code-tab sessions on your phone and in a desktop web app. Each download below includes its own Node.js 22 LTS runtime, so you do not need to install Node.

## 0.2.90

- Long files upload. A phone upload that took more than 20 seconds (a long call recording on a phone link) was cut off by the server every time. Uploads now have no time cap while bytes are moving (one is abandoned only after 90 seconds with no progress), are written straight to disk, and may be up to 95 MB (was 25 MB), just under Cloudflare's 100 MB limit per upload.

## 0.2.89

- The phone keeps an outbox. Every message you send is saved on the phone first and stays there, in order, until your PC confirms it reached Claude. A message typed while the PC is unreachable is never replaced by the next one and survives closing the app; it is sent by itself when the PC is back, and is never typed twice.
- Errors in plain words. Instead of "list failed 530" or "send failed 502" the app says whether your phone is offline or your PC cannot be reached, and what to do.
- Relaymote names what is wrong with Claude Desktop: not logged in, developer option off, PC locked, Remote Desktop closed, or not running. When Claude Desktop is not running, Relaymote opens it by itself; when Developer Mode is off, it switches it on.
- A phone that is not paired (or whose pairing was reset) opens a pairing screen: scan the QR code from Settings › Pair a phone on the PC, or paste the link.
- The app opens with the PC unreachable and shows the messages waiting on the phone.

## 0.2.88

- A message that fails to send no longer disappears. If the phone gets no answer from the PC (a dropped connection) or the PC accepts it and then fails, the message stays in the chat marked "not sent", with the reason, a Retry button and an Edit button. Its text is also kept as the draft, so reloading the app does not lose it.

## 0.2.87

- Haiku 5.5 keeps its effort level. Relaymote assumed no Haiku model has an effort setting (true of Haiku 4.5), so it dropped the effort when starting a Haiku 5.5 session and hid the effort picker. Only Haiku 4.x is treated that way now.

## 0.2.86

- Relaymote no longer tries to turn on Claude's debugger while Claude Desktop shows its Sign In screen (for example after you switch accounts). It used to click through the menus there and fail; now it waits, and turns the debugger on within a minute of you signing in.

## 0.2.85

- Read aloud scrolls steadily through a long reply again. A long reply is read in parts, and the screen followed each part as if it were the whole reply, so it ran to the bottom during one part and jumped back when the next began. It now follows the position in the whole reply.

## 0.2.84

- A message you send while the session is busy no longer disappears from the chat. It is handed to the running turn, and Claude Code records it in a different form from a normal message, which Relaymote skipped; it now shows in its place in the conversation.

## 0.2.83

- Read aloud also reads replies that are added to the message being read (one turn's replies share a bubble), and when it reaches the end while the session is still working it waits for the next reply instead of stopping. The play button shows an hourglass while it waits; tap it to stop.

## 0.2.82

- Read aloud keeps going: when several replies arrive back to back, each one is played in turn after a beep, instead of stopping after the first. Updating the chat used to lose track of the message being read.
- Your own messages get their own cue (two low notes) before they are read; a reply gets the single high beep, so you can tell by ear whose words come next.

## 0.2.81

- Attaching many files no longer pushes the message box off the screen. The files now sit in one row you can scroll sideways, under a line that reads "N files · Clear all". Each file can still be removed on its own, and long file names are shortened. A message with 30 attached files was tested and arrived with all 30.

## 0.2.80

- Typing / now lists every command and skill in a scrolling list. It used to show only the first eight, which hid /goal and most skills until you typed more letters.

## 0.2.79

- Typing / opens the list of commands and skills again. If the first attempt to load the list failed (for example while the PC was restarting), the list stayed empty until the page was reloaded. Now the phone keeps the last list it loaded and shows it straight away, tries again on the next /, and says so when the list cannot be loaded. The list also refreshes every few minutes, so newly added skills appear.

## 0.2.78

- Fixed the background service's memory leak, which reached 1–2.5 GB and slowed everything down as it was swapped out. To list a session's running background agents, it read each long transcript whole, and a few short ids it kept from it held the entire file (up to hundreds of MB each) in memory. It now reads in pieces and copies what it keeps.

## 0.2.77

- For diagnosis: if the background service's retained memory goes past 300 MB, it writes one memory snapshot to the state folder by itself.

## 0.2.76

- For diagnosis: creating `heap-snapshot.request` in the state folder makes the background service write a memory snapshot there within 30 seconds. You can open it in Chrome DevTools.

## 0.2.75

- When a model or effort change fails, the picker now goes back to the old value along with the header. Before, it stayed on the value that had failed for up to 20 seconds.

## 0.2.74

- A model or effort change that fails now shows only its real reason. A generic "set" message used to appear right after it and hide the error.

## 0.2.73

- The real cause of the false "effort not found": Claude Desktop no longer offers the call the app used to read an effort back, so every effort change was reported as failed although Desktop had applied it. The app now reads the effort from the session itself. Effort changes from the phone confirm in about half a second.

## 0.2.72

- Changing effort from the phone takes effect at once and stays put. The picker no longer jumps back, no "effort not found" appears after a change that worked, and the header shows the new effort straight away. The change is read back from Claude Desktop before the phone says it is done; a change that really failed says why and leaves the old effort showing. "Extra" is sent as Desktop's own value, so it now sticks too.
- A relative file path written with backslashes in a message (for example `folder\sub\NOTES.md`) is now a tappable link, like the forward-slash and absolute forms.
- Memory: a phone connection that stops reading is dropped (it reconnects by itself) instead of buffering without end, and the background service collects unused memory every ten minutes. Its log now shows how much memory survives each collection.

## 0.2.71

- New session answers as soon as Claude Desktop has started it (well under a second for the start itself), then opens the session once Desktop has listed it, a few seconds later. It no longer holds the Create button for that wait, and it never opens too early ("no such session").

## 0.2.70

- New session confirms in about a second rather than about eight: Relaymote rescans for the new session at once, instead of waiting out its session-list cache.

## 0.2.69

- New session works for any folder and any model. It now starts the session with one call to Claude Desktop, rather than clicking through Desktop's New-session screen. That is why only folders in Desktop's recent list could be used and Sonnet was refused (its menu text carried a shortcut digit, "Sonnet 5.53").
- A create takes about a second. The session starts in the folder, model and effort you picked, with bypass permissions, and Relaymote reads back what Desktop recorded. You get "Started in <folder> · <model> · <effort>" and the session opens.
- A create that cannot be done says why in a sentence (folder missing, model not offered) and starts nothing. The folder list shows only folders that still exist.
- The sheet remembers your last folder, model and effort.
- Switching a session's model from the menu no longer refuses models because of the shortcut digit.

## 0.2.68

- A delivered message no longer comes back as "delivered, waiting for a reply". If it held a line starting with "@" partway through (a pasted mention, for example), Relaymote could not match it in the session and, after 15 minutes, showed it again at the bottom with Send again. Only leading "@<file path>" lines count as attachments now.
- Nothing is ever re-sent on its own. Send again works only when tapped, and it first checks that the message has not already arrived, using the same corrected match.

## 0.2.67

- Text you type while a session is working stays in the box. A render could empty it as soon as what you had typed so far (even one letter) appeared anywhere in the conversation.
- What you sent and what you are typing are now kept apart. Your draft is saved per session, survives a refresh, a reconnect and the turn ending, and is cleared only when you send. A failed send comes back into the box only if the box is empty.

## 0.2.66

- The model's thinking is no longer shown anywhere in a session view, neither as grey text in the conversation nor inside "Working". Desktop does not show it, and 0.2.65 should not have.
- The parity check now counts only what Desktop shows: user and peer messages and reply text.

## 0.2.65

- The model's thinking now shows in the chat as quiet prose, the way Claude Desktop shows it. It used to be folded inside the collapsed "Working" group, so replies you could read on Desktop seemed to be missing on the phone.
- New `scripts/transcript-parity.js <session> <from> <to>`: checks that everything a session said in a time window is in the reading view, once.

## 0.2.64

- A message sent while a session is working now goes in at its next step, within seconds, the same as typing it in Claude Desktop. Before, it waited for the whole turn to end, which could be 20 minutes or more.
- Send now pushes such a message in at once without stopping the turn.
- A delivered message shows as sent within about 5 seconds; it used to take up to a minute.

## 0.2.63

- One queued message, one bubble. A message with an attachment was drawn twice while queued (the just-sent copy and the waiting copy, which differ by the attachment line). It was only ever delivered once.

## 0.2.62

- A message held for a running session keeps its Send now and × until it is really delivered. It used to count as delivered the moment it was queued, which took both controls away.

## 0.2.61

- A queued message with attachments now has Send now and ×, like any other message.
- A queued message that has waited more than two minutes shows how long it has waited.
- Running is read from Claude Desktop's own session state on every refresh; the sidebar label is only the fallback.

## 0.2.60

- Session dots work again. Claude Desktop now keeps its CLI one folder deeper (claude-code/<version>/<build>/claude.exe); Relaymote could not find it, the sidebar refresh aborted, and every session showed a grey dot. Both layouts are found now, and a missing CLI no longer stops the dots, which come from Desktop's own sidebar.
- A compacted session shows one collapsed "Session compacted" row, as in Desktop, instead of the summary as your message.

## 0.2.59

- Usage reads again: Claude Desktop renamed its usage button ("Usage, Weekly …") and its "5-hour limit" to "Session limit", so the menu showed "Could not read usage from the desktop". Both wordings are now read, and a test fails if either shape stops parsing.
- The server logs one line per file opened from a chat link (ok or the reason), for diagnosing links that do not open.

## 0.2.58

**File links open from other projects.** A link such as `development\payroll\RULES.md` written by a session in a different folder used to show NOT_FOUND. Relaymote now also looks in the folders just above the ones your sessions work in, and opens absolute paths there too (only for you, never for a linked guest).

## 0.2.57

**Faster read-aloud speeds.** + now goes up to 1.6, 1.7 and 1.8×.

## 0.2.56

**Fix:** the top sessions in your list are now actually fetched in the background, so opening one of them is instant too (0.2.53 only did this for sessions you had already opened).

## 0.2.55

**Fix:** the compression added in 0.2.53 never switched on, so sessions still travelled to the phone at full size. Opening a session now sends about a tenth of the data.

## 0.2.54

**Read aloud starts sooner.** The first sentence is turned into speech on its own and starts playing while the rest is prepared, so a long message begins in about a second or two instead of up to half a minute. The voice engine stays loaded on the desktop, and the next part (or the next message) is prepared while the current one plays.

**More speeds.** − and + now step through 0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4 and 1.5×; 2× and above are gone. Your last choice is remembered.

## 0.2.53

**Switching sessions is much faster.** A session you opened recently, or one near the top of the list, now appears at once from its last view while the fresh copy loads behind it. The desktop no longer re-reads the whole conversation file on every open, and it compresses what it sends to the phone (about a tenth of the size).

**Read aloud keeps going.** Tap the speaker on any message: when it ends you hear a short beep and the next newer message starts, and so on until the latest. The message being read stays highlighted. Tap the speaker again to pause.

## 0.2.52

**Conductor behaviour settings.** Settings › Advanced now has a Conductor behaviour section: when a goal counts as stuck, how soon to ask again, when to give up, how many sessions to wake per pass, and the warm-cache window for nudges, each with a one-line explanation. Fixed: "Chase after" showed blank and could be ignored because it saved an old setting name.

## 0.2.51

**Tidy-up.** Documentation and release notes now describe Relaymote only. The importer from an older tool and the old-install migration script are removed.

## 0.2.50

**Working sessions come first.** In the session list, sessions that are working (blue dot) now sit above the ones waiting for you (yellow dot), then the rest. Newest first inside each group.

## 0.2.49

**Read aloud sounds natural.** It now uses a free Microsoft neural voice (Indian English, Neerja) instead of the robotic built-in one. No account, no key, no payment. It needs Python with the `edge-tts` package and an internet connection on the desktop; without them it falls back to the built-in voice as before.

## 0.2.48

**Read aloud works again.** In 0.2.46 the phone showed the player but the audio never started: the audio address used the same URL parameter as the login key, so the desktop refused every audio request. Fixed.

## 0.2.47

**Relaymote no longer switches your session while you are typing.** Actions that open a session for you (starting a suggested task, moving or renaming) now wait until you have had no keyboard or mouse input for 2 minutes (was 15 seconds), and give up politely instead of forcing it. If you start typing while it is already switching, it puts you straight back on the session you were on and does not press anything.

## 0.2.46

**Read aloud keeps playing with the screen locked.** The desktop now turns the message into speech and your phone plays it as normal audio, so Chrome no longer silences it when the screen locks. The lock screen and Bluetooth headsets show Play, Pause and a seek bar. Nothing runs in the background unless something is playing. The voice is now the desktop's (Windows David or Zira, the Mac voice, or espeak on Linux) rather than the phone's. If the desktop has no speech engine, the phone voice is used as before.

**Seek bar, Play/Pause, Stop and 15-second skips.** Move back and forth through a message. The position is saved for each message, so a lock, a reload or a phone call resumes where you were instead of starting over.

**After a phone call it carries on by itself.** If a call or another app takes the audio, read-aloud waits and resumes when it is released. A pause you make yourself is never overridden.

## 0.2.44

**Find can include working steps.** The 🔍 bar inside a session has an "Include working steps" box, unticked by default. Unticked, it searches only your messages and the replies, as before. Ticked, it also searches thinking, tool calls and tool output, and opens the folded step that holds a match. The box is remembered for each session.

**Opening a session clears its "needs you" dot.** The dot goes as soon as you open the session in the app, instead of waiting for the desktop to catch up. A new turn that needs you raises it again. A session with an unanswered question or permission prompt keeps its dot until you answer.

## 0.2.43

**Settings › Models shows model names, not ids.** A difficulty level set to a model id (for example by a script or an older version) now shows as the picker's own name, such as "Sonnet 5.5", instead of a second raw entry beside it. This release also brings back the Intel Mac downloads that 0.2.42's build missed.

## 0.2.42

**Model names stay clean for models that do not exist yet.** Instead of removing one known badge character, every label is now cleaned by rule: icon glyphs, invisible formatting characters and emoji badges are dropped, whatever model they sit beside. The model list is only what the desktop picker offers, never a built-in list of names.

**"sonnet" means the newest Sonnet.** Asking for a model by family name picks the newest of that family in the desktop's own list, so a switch to Sonnet lands on Sonnet 5.5 even though the desktop's picker shows it greyed out.

## 0.2.41

**Search sits in the header.** The 🔍 button (it replaces the eye) searches inside the open session. Showing or hiding working steps moved to the ⋯ sheet.

**Searching across sessions shows what was said.** It now matches only your messages and the final replies, never tool steps or ids. Each result shows the text around the match with the word highlighted, and tapping it opens the session at that message.

**No more "finished" alerts for old turns.** When the desktop re-marked sessions unread, the app could announce a turn that had ended hours earlier (one was 21 hours old). A finished alert now needs a turn written in the last 10 minutes, and the same turn is never announced twice.

## 0.2.40

**Model names read cleanly.** The desktop's model picker marks some models with an icon ("new"), and that icon came through as a box next to the name, as in "Sonnet 5.5 □". It is dropped now, and switching to such a model finds it by name again (the stray character had stopped it matching).

## 0.2.39

**"Open session" on a board card lands on the message it is about.** A card can carry an anchor, one message in its session (`relaymote inbox add … --session <id> --anchor <uuid>`, or `inbox link <n> <session id> <uuid>`). Opening it loads history back to that message, scrolls to it and highlights it. A card without an anchor is found by its own words (a phrase in quotes, then a goal id such as g123), taking the match nearest to when the card was raised; if nothing matches, it opens as before.

## 0.2.38

**Find inside a session.** Tap 🔍 in the top bar and type: every match in your messages, the replies and messages from other sessions is highlighted (tool steps are not searched). ▲ goes to older matches and ▼ to newer ones; Enter does the same. The search covers the whole session on the desktop, so a match in history the phone has not loaded yet is found too: ▲ loads older messages until it reaches it. The count ("3/17") counts those as well. Opening the bar does not move what you are reading.

## 0.2.37

**Sending a message no longer moves you.** Scrolled up reading, you stay where you are after you send; at the bottom, the view still follows to your message.

**The page stops twitching in sessions with a video or picture.** Every update rebuilt a sent video at a placeholder size and it grew back a moment later, so everything below it jumped (about 370 px, every few seconds while the session worked). Its real size is now kept.

**A long reply no longer snaps back to its start.** When a reply you had open grew in the same moment a newer message arrived, it came back collapsed and the view jumped to its first line. An opened reply now stays open while it grows.

## 0.2.36

**The suggested reply appears only when the session is idle**, as in the desktop app. While a session is working, the "Suggested" strip and its text are hidden; they come back when the turn ends.

**`~/` file links open.** A link such as `~/.claude/notes.md` now opens from your home folder (owner only; shared users get no `~`). Sign-in and key files (`.credentials.json`, `.env`, `*.pem`, `id_rsa`…) are never shown in the file viewer, wherever they are.

## 0.2.35

**No more "queued" ghost above a message that was delivered.** If the app caught a message in the instant between being queued and being picked up, and you were scrolled up, that "queued · waiting to be picked up" copy could stay on screen above the delivered one, with a live "send now". It is now removed as soon as the message arrives, and never kept from an older page.

## 0.2.34

**The chat stops moving under you.** At the bottom, a new message no longer leaves you looking at the middle of it (content that finished laying out after the scroll used to push the newest text below the edge). Scrolled up to read, nothing moves what you are reading: not new messages, not rows settling above you, not a bar appearing at the top. Tapping Show more or a Working row keeps the thing you tapped where your finger is.

**The "↓ N new" count is of replies you can read.** Tool steps and "Working" rows no longer count, and neither does older history loading at the top: 100 steps and 5 replies reads as 5.

**Fewer buzzes with the app open.** A burst of "Finished" banners vibrates once a minute at most, matching the phone notifications in 0.2.32.

## 0.2.33

**An open web app tells you when a new version is ready.** Leave Relaymote open on your phone and update the desktop, and a banner at the top now says "Relaymote 0.2.33 is ready" with Reload (or ✕ for later). Before, the only sign was a line at the foot of the session drawer.

## 0.2.32

**Hear a message read aloud.** Each message has a 🔊 button. It uses your phone's or browser's own voice (nothing is downloaded or sent anywhere), with − / + to change the speed, a Stop button, and the message scrolling along as it reads; scroll yourself and it stops following for a few seconds. Code blocks are skipped. The speed you pick is remembered.

**Opening a session from the board no longer sends your queued replies.** "Open session ›" is for looking: your replies stay queued, and a card at the bottom says "N messages scheduled" with **Send all** (or **Board** to go back). Closing the board the ordinary way still sends them, as before. A reload while they are held does not send them either.

**A burst of "Finished" alerts is one notification.** When several sessions finish within a minute, the phone shows one notification that updates itself ("3 sessions finished: …") instead of buzzing for each. "Needs your input" alerts are unchanged: each one still alerts.

## 0.2.31

**File paths with spaces open from chat.** A path in backticks such as `` `memento mcp/docs/PLAN.md` `` used to become a link to only the part after the last space (`mcp/docs/PLAN.md`), which the viewer then could not find. A path in a code span now opens whole, a markdown link may point at a path with spaces (plain or in `<...>`), and a bare Windows path such as `D:\My Projects\app\PLAN.md` links in full. The phone and desktop web app pick this up on their next reload.

## 0.2.30

**The file viewer works when your project folder is reached through a link.** On macOS (where temporary folders live behind `/var` → `/private/var`) and on Windows paths with short or linked names, a file that had not been written yet was reported as outside every project instead of "not found", and the 0.2.29 cross-project lookup never got a chance to run. Paths are now compared through their real location. 0.2.29 was not published: its tests caught this on macOS and Windows.

## 0.2.29

**File links from another project now open.** A session often names a file by a path relative to the project it worked in, which may not be its own folder (`docs/marketing/reddit-post.md` from a session started elsewhere). The file viewer used to answer NOT_FOUND. It now also looks in the sibling folders of the projects your sessions work in and opens the file when exactly one matches; if two projects have that path it says so instead of guessing. This applies to the owner only, never to a shared sub-user.

## 0.2.28

**Phone alerts can no longer stop silently.** If every phone's push subscription is gone for 30 minutes, Relaymote now says so once over your backup channel (or `notifications.healthAlarm`), and again when a phone is back; while it lasts it repeats once a day, never more. Each alert is logged with what actually happened (`web push sent 1/1`, pruned or failed phones by name), and one that reached no phone is logged as DROPPED instead of looking delivered. A push service that answers 5xx, 429 or times out no longer costs you the subscription (only 404/410 remove one), and an unreadable `push.json` is refused instead of being replaced by an empty one, which used to unsubscribe every phone. The app now tells the desktop what happened when it re-subscribes on open.

## 0.2.25

**Relaymote puts you back on the session you were on.** When a call has to open another session (a goal, a chip start, a picker change, a compaction, an answer), Relaymote now routes you back, reveals your session's row if the sidebar had scrolled it out of view, and checks that it worked. Before, it clicked the row only if it was visible and never checked, and a goal that hit an error skipped the step entirely.

## 0.2.24

**Your own model and effort choices are kept; everything else starts on the default.** A model or effort you change by hand in a session is left alone for 4 hours (Settings › Models, "Keep my own changes for"); after that, Relaymote may put the Settings › New session default back. With "Use these before a wake" on (the default), Relaymote moves a session to the default before the Conductor or a master wakes it. Chips now start on the default model and effort before their first message: the session that starts a chip is switched for the moment of the start and then put back. New tool: relaymote_prepare_wake, to call before waking sessions with send_message.

## 0.2.23

**Every spawn starts on the model and effort you chose.** A worker started with no model or effort now takes Settings › New session, the same default the phone uses. The Conductor protocol tells it to set model and effort before every wake or spawn; ops lanes may go lower.

**General teachings ship with Relaymote.** Rules that fit anyone (finish the task, clean up, never tune a figure to sit under a threshold, a check must be able to fail) now come in the box and are read with relaymote_protocol "teachings". Your own teachings file stays on your machine and is never shipped.

## 0.2.22

**Only the keyboard pauses the debugger countdown, and only on the last second.** Moving or clicking the mouse never pauses it. A key pressed while the bar shows "1" snoozes it until the keyboard has been quiet for 5 seconds; keys pressed on "3" or "2" are ignored.

## 0.2.21

**The debugger countdown says why it paused, and sits at the top of the screen.** When you move the mouse, click
or type during the "3, 2, 1", the bar now reads, for example, "Relaymote: snoozed - mouse moved. Trying again in 5s".
The bar moved from the bottom of the screen, where it covered Claude's message box, to the top centre.

## 0.2.20

**The debugger countdown waits for you.** If you move the mouse or type during Relaymote's "3, 2, 1", it pauses
("paused while you use the computer - trying again in 5s") and counts down again once you have been still for
5 seconds. If you keep working for a minute, it gives up for now and tries again a minute later. When it is
done, the mouse pointer goes back to exactly where it was.

**Relaymote comes back as soon as Claude Desktop opens, without the tray too.** With "Run Relaymote only while Claude
Desktop is open" on and Relaymote started without its tray icon (headless autostart), Relaymote used to return only on
the 10-minute check. It now starts within a few seconds of Claude Desktop opening.

## 0.2.19

**"Turn it on for me" always says what happened.** Pressing it could end with nothing on screen: Relaymote threw
away the reason the switch-on failed. It now always ends with a result or a plain reason, kept on the card, for
example that Claude Desktop is not signed in, or that Windows blocked the clicks because the computer is locked
or its Remote Desktop session is closed. Windows does not deliver simulated clicks to a locked or disconnected
session. With no answer after 90 seconds, the button says so.

**The debugger comes back on by itself, fast, and without touching the window size.** After Claude Desktop starts
and you are signed in, Relaymote shows a small bar at the bottom of the screen ("Relaymote: turning on Claude's debugger
in 3, 2, 1"), then switches it on in a few seconds. It no longer waits for you to be away from the keyboard. A
maximised Claude window stays maximised; before, it could be restored to a smaller size.

**Run Relaymote only while Claude Desktop is open** (Settings › Advanced, off by default). With the tray icon, Relaymote
starts within seconds of Claude Desktop opening. When Desktop exits, Relaymote runs the account sync if it is on
(that is the only time every account can be written), then stops. It waits for running Relaymote tasks first, and it
stays up if Desktop reopens during the sync.

## 0.2.18

**Markdown and text files a session sends open in Relaymote.** Tapping a sent `.md` file opens it in Relaymote's file
viewer, formatted: headings are real headings that wrap on a phone, lists show as bullets, and bold that runs
across a line break still reads as bold. Other text files (`.txt`, `.log`, `.json`, `.csv`, scripts and the like) open
there as plain text instead of in a new tab. A very large file shows its first 2 MB.

## 0.2.17

**Files a session sends you open in the app.** When a session hands you a file (Claude Code's SendUserFile), the
chat now shows it as its own card: audio and video play and seek in place, images show inline, and every file has a
link that opens it in a new tab. Before, the file usually sat outside the project folder, so Relaymote could not open it,
and the send was hidden inside the "Working" steps. Only files the session actually sent can be opened this way.

## 0.2.16

**The message you are reading stays put.** In a long conversation, after you scrolled up far enough to load older
messages, the next reply could throw those older messages away and jump the view to somewhere else. New replies
now land below without moving what is on screen; the ↓ button says how many arrived. An expanded "Working"
group also stays open while the turn runs.

## 0.2.15

**The connection dot is round.** In 0.2.14 the green dot beside "Relaymote" was stretched into a wide oval. It is a
round dot again, the same size as the others.

## 0.2.14

**Reopening Relaymote continues where you were.** Close the app and open it again within 30 minutes and you land exactly
where you left off: the same session, the Board, or the session list. After longer than that, the first time, or when
that session has gone, Relaymote opens the session that is open in Claude Desktop on your PC, so the most relevant
conversation is in front of you and you can switch from there. The Board no longer opens by itself.

**A green dot when Relaymote is connected.** With no session open, the dot beside "Relaymote" is green while the app is
connected to your PC and Claude Desktop answers, red when Desktop cannot be reached, and grey while connecting.

**"This app cannot be installed" fixed over plain http.** Chrome can only install web apps from an `https://` address.
Opened over a Tailscale or LAN `http://` address, Install and Create shortcut used to fail with that message. Over
http Relaymote now offers no app manifest, so Chrome's **Add to Home screen** makes an ordinary shortcut. Opened over
`https://`, Relaymote installs as an app as before.

## 0.2.13

**Web links in chat are tappable.** A plain `http://` or `https://` address in a message now opens in a new tab
when you tap it. Only web addresses become links, never `javascript:` or `data:`. File paths still open Relaymote's
file viewer, and the path inside a web address is no longer mistaken for a file.

## 0.2.12

**No more console windows.** On Windows, starting Relaymote in the background (`relaymote start`, `relaymote open`, the Start-menu
shortcut, a self-repair, and the restart after an automatic update) could leave an empty "node" console window on
the desktop. Closing it stopped Relaymote. Every background start now goes through the same hidden launcher the sign-in
task uses, so no window appears. The update that installs 0.2.12 is still started by the version you have now, so
one brief window may appear during it; later updates do not show one.

## 0.2.11

**Board replies go as one message.** Every tap on the Board (Done, Yes, Skip, an answer) is now queued instead of
sent on its own. The queue goes to your Conductor as a single message, one `[board]` line per card, when you tap
**Send all as one**, when you close the Board by any route, or the next time you open the app if it was closed
first. A queued card shows what you chose and can be undone until then, and a retry after a dropped connection
is never delivered twice. The old opt-in Batch switch is gone.

**More room for the list on a phone.** Refresh is now the ↻ in the Board's title row, search and the day chips
share one row, and in compact density the footer Done gives way to the X at the top. A day chip now filters the
"For you" cards too, and the list says how many older ones it is holding back, with one tap to show them all. The
Handled count now matches what tapping it shows. A session you open while the app is still starting is no longer
covered by the first screen.

**Updates on locked-down Windows.** Where Windows refuses the updater's first way of starting the installer (seen on
Windows Server as a standard user), it now uses a one-off scheduled task instead, and the tray icon comes back
after the update if it was running before.

## 0.2.10

**Opens where you left off.** A fresh start of the app no longer shows an empty page behind the session list.
If the Board has something only you can do, it opens on the Board; otherwise it opens the session you were last
in (or, the first time, the most recently active one). Anything you tap while it loads wins, and a link to a
session or to the Board still goes straight there.

## 0.2.9

**Automatic updates.** A Windows install now keeps itself current. Every 6 hours Relaymote checks for a new release,
downloads the installer, and installs it only if the release's checksum file carries a valid signature by the Relaymote
release key and the installer matches it. It then restarts, which takes about 15 seconds and never happens while a task
is running. Turn it off under Settings › Main features › Automatic updates. `relaymote update` says whether a newer
release is out; `relaymote update --apply` installs it now. The portable zip and macOS copies only report a new release
for now. Install 0.2.9 once by hand; from then on updates arrive by themselves.

## 0.2.8

**Closing a sheet.** Swipe down to close now starts only on the bar at the top of a sheet (the handle); scrolling
the content back up no longer closes the Board by accident. Every sheet also has an X in that bar, which stays in
view while you scroll. Opening the Board from a link no longer puts the session list behind it, so the first
X, Done or swipe closes the Board instead of seeming to do nothing.

## 0.2.7

A link to the Board's goals (`#board=goals`) now opens the goals register expanded, as the Goals chip does;
before, it opened collapsed and looked empty.

## 0.2.6

**Text size and density** ("Aa" at the foot of the session list). Text size runs from 70% to 150% and
scales the whole layout, not only the fonts, so smaller text fits more sessions, cards and messages on the screen.
Density is Compact (the new default: less white space, same tap targets on a touch screen) or Comfortable (the
earlier look). Both are saved per device. On a desktop window, sheets now open centred and use most of the height.

## 0.2.5

**Idle-CLI reaper: a Remote Control session is now never released, and the option to allow it is gone.** 0.2.4
had a `reaper.spareRemoteControl` setting and a `relaymote reaper --rc-too` flag. Releasing a Remote Control session
clears its phone link, so it disappears from the phone, and a message from the desktop brings it back under a new
link, leaving the old phone entry dead. Both were removed; an old `spareRemoteControl: false` in your settings is
ignored. The guard also covers a session that only has a live Remote Control link.

## 0.2.4

**Idle-CLI reaper** (optional, off by default). Every open session keeps a Claude Code process of about 400 MB,
used or not. The reaper frees the ones idle for 3 hours or more through Claude's own teardown; your next message
resumes the session with its full history. It never touches a session that is running, unread, waiting on you,
queued, on Remote Control, owning a goal or in an await. For its first 24 hours it only logs
what it would free (`relaymote reaper` shows a pass now).

## 0.2.3

Windows: no Relaymote command opens a console window any more. `relaymote setup`, `relaymote debugger` and the
MCP registration (also run by the uninstaller) now start their helpers hidden; in a terminal their output still
shows. A new check fails the build if any future helper could open a window.

## 0.2.2

Model and effort are compared by exact version, never by family. Before, a session on Opus 5.5 lit both
"Opus 5.5" and "Opus 5" on the phone; switching to Opus 5 could pick Opus 5.5 and report success; moving
from Opus 5 to Opus 5.5 skipped the confirm dialog; and a change to High effort that never landed passed as
"Extra high".

## 0.2.1

The 0.2.0 macOS builds did not pass their checks, so 0.2.0 shipped for Windows only. 0.2.1 fixes that and adds
the macOS downloads. Also fixed: account sync now copies a record's modified time exactly on macOS and Linux
(before, it could differ by under a millisecond from the source).

## What's new in 0.2

- **Goal chaser** — goals with owners, checks and due dates; a session that stopped early is nudged, and a
  "done" waits for your verification. **Cache keeper** — nudges land inside a session's 1-hour prompt cache.
- **Board + inbox** — everything that needs you on one screen; tap several answers and send them in one batch.
- **Project index** — transcripts read into the index incrementally: pending and buried questions, fleet tree,
  context size; routing that learns from your corrections.
- **Context hygiene** — which sessions should compact, write state first, rotate or be archived; optional safe
  auto-compact. Archive candidates now come with reasons.
- **Session overviews and roles** — optional, through an engine you choose (off by default).
- **Accounts** — safer sync (group folding opt-in, a fresh check that Claude is closed inside the lock), a check
  after Claude restarts, Gateway-mode groups, undo.
- **Backup alerts** via ntfy, a webhook or a local command; **finish-the-task hook** (optional).
- **Fixes:** web push was rejected by push services; `relaymote stop <task-id>` stopped the whole daemon; "This
  computer only" also listened on the Tailscale address; the session drawer's icons spilled onto the main screen
  on phones.

## Downloads

| File | For |
|---|---|
| `Relaymote-Setup-<version>-x64.exe` | **Windows 10/11 installer (recommended).** Installs for your user only and needs no admin rights. |
| `Relaymote-<version>-win-x64-portable.zip` | Windows without installing. Unzip it, then run `start-relaymote.cmd` (or `relaymote.cmd setup`). |
| `Relaymote-<version>-arm64.dmg` | macOS on Apple Silicon (M1 and newer). **Untested, see below.** |
| `Relaymote-<version>-x64.dmg` | macOS on Intel. **Untested, see below.** |
| `Relaymote-<version>-macos-<arch>-portable.tar.gz` | macOS without the app bundle. Run `./relaymote setup`. |
| `SHA256SUMS.txt` | Checksums for every file above. |

You also need **Claude Desktop**, installed and signed in: https://claude.ai/download

## Windows

1. Run `Relaymote-Setup-<version>-x64.exe`. Windows SmartScreen may say the publisher is unknown, because the installer is not code-signed. Click **More info › Run anyway**.
2. Leave both boxes on the last page ticked:
   - **Start Relaymote when I sign in** starts Relaymote and its tray icon when you log in.
   - **Run first-time setup** checks Claude Desktop, turns on its **Developer Mode** and **main-process debugger** (Relaymote needs the debugger to send messages and resume sessions), registers Relaymote's tools with Claude Code, and opens Relaymote.
3. If setup had to turn Developer Mode on, quit Claude Desktop (tray icon › Quit) and open it again. Relaymote then switches the debugger on by itself once you are signed in, after a 3-2-1 countdown on screen. You can also run **Relaymote — Status** from the Start menu, or `relaymote debugger`.
4. To connect your phone, use **Start menu › Relaymote — Pair a phone** and scan the QR code.

The installer adds a `relaymote` command to your PATH (open a new terminal to use it). Uninstall from **Settings › Apps**. Uninstalling stops Relaymote and removes its autostart and its Claude Code tool registration. It keeps your settings and pairing key in `%USERPROFILE%\.relaymote`; delete that folder yourself if you no longer want them.

## macOS: untested

**We have not tested the macOS builds on a real Mac.** CI builds them, mounts the DMG and runs the bundled CLI, and that is all. Please open an issue if something does not work. The Windows-only extras (tray icon, sign-in autostart, automatic debugger switch-on) are not available on macOS.

The app is **not signed or notarized**, so macOS blocks the first launch:

1. Drag **Relaymote.app** into **Applications**.
2. Open it once. When macOS refuses:
   - macOS 14 and older: right-click Relaymote.app, choose **Open**, then click **Open**.
   - macOS 15 and newer: go to **System Settings › Privacy & Security** and click **Open Anyway**.
   - Or in Terminal: `xattr -dr com.apple.quarantine /Applications/Relaymote.app`
3. The first launch runs setup: it turns on Claude Desktop's Developer Mode and opens Relaymote. Quit and reopen Claude Desktop, then choose **Developer › Enable Main Process Debugger** in Claude Desktop's menu.

The command line is inside the app: `/Applications/Relaymote.app/Contents/Resources/app/relaymote status`. The launcher writes its log to `~/.relaymote/state/launcher.log`.

## Checking a download

On Windows: `certutil -hashfile <file> SHA256`. On macOS: `shasum -a 256 <file>`. Compare the result with `SHA256SUMS.txt`.
