# Everything Opensky Local adds

This fork is regular [Opensky](https://github.com/saadkamal/opensky) 0.9.20 plus **Opensky Local**, a version for Omarchy on Hyprland that works across windows and workspaces, does what you ask without approval cards, and keeps listening until you say you're done. This page describes every feature: what to say, what happens, which files do it and where it stops.

`npm run local` starts Opensky Local. `npm start` still starts the regular app. For installing, see [BUILD.md](BUILD.md).

Every sentence in a **Say** column is checked against the code by [`tests/features.test.js`](tests/features.test.js). The words are examples, not commands to learn. Other ways to say the same thing work too.

- [At a glance](#at-a-glance)
- [Asking and stopping](#asking-and-stopping)
- [Windows, workspaces and screens](#windows-workspaces-and-screens)
- [Omarchy itself](#omarchy-itself)
- [Websites, video and music](#websites-video-and-music)
- [Work inside a window](#work-inside-a-window)
- [Showing you things on the screen](#showing-you-things-on-the-screen)
- [Waiting and repeating](#waiting-and-repeating)
- [Files](#files)
- [Voice](#voice)
- [What it remembers](#what-it-remembers)
- [The AI behind it, and working offline](#the-ai-behind-it-and-working-offline)
- [What leaves your computer](#what-leaves-your-computer)
- [Checks that prevent mistakes](#checks-that-prevent-mistakes)
- [The bar, the round button and Live](#the-bar-the-round-button-and-live)
- [What changed inside the regular app](#what-changed-inside-the-regular-app)
- [Known limits](#known-limits)

## At a glance

| | Regular Opensky 0.9.20 on Hyprland | Opensky Local |
| --- | --- | --- |
| **Approval** | Asks before steps that matter, such as sending or buying | Asking is the approval. Cards for every step can be switched on |
| **Where it works** | The screen in front of you | Any window on any workspace, also in the background |
| **Screens** | One display | Several, by name: “the other screen”, “the left screen” |
| **Your mouse during a click** | Moving it pauses the request | Nothing pauses. It works on in its own windows |
| **Ending the microphone** | “Stop”, or hiding the bar | “Thank you” or “we're done” too. “Stop” during a task ends only the task |
| **Video on the speakers** | Can be taken for your voice | Taken out of the microphone's sound |
| **Numbers on buttons** | Not on Wayland | On Hyprland too |
| **Known websites** | The AI finds its way on the screen | Opened by address at once, without an AI |
| **How it sees** | Pictures of the screen | The text of the windows first, pictures when that isn't enough |
| **Systems** | macOS, Windows, Linux | Omarchy with Hyprland on Apple Silicon (ARM64) only |
| **AI** | Many providers, your choice | Claude through your sign-in, optionally ChatGPT behind it, local models offline |

The regular app is the better choice on any other system, and if you want to approve what matters.

## Asking and stopping

Type in the bar or speak. Opensky does the request at once, to the end, in the windows you have open.

- **No approval cards.** What you ask for is approved by asking, also sending, buying, deleting and signing in. “Reply to Sam that Saturday works” sends the reply. “Don't send it” is followed as part of the request.
- **You see it work.** The bar shows the request and the current step, and a ring marks the place in the window.
- **You can stop it.** Press Escape or **Stop**, or type or say “stop”. No further step starts. What was already sent or deleted stays so.
- **You can correct it.** “No, say that I can only come on Sunday”, during the work or right after. It keeps the earlier conditions, such as “don't send it”.
- **Undo.** “Undo that”, right after work in a window, goes back to that window and undoes it there.
- **It has its own hands.** It types and clicks through Wayland's virtual keyboard and pointer. Your own mouse and keyboard pause nothing. If you go to another window, it leaves that one alone and works on in its own.
- **Questions** come up when a request has two meanings and your windows don't show which one you mean. Asking something unrelated in between gets its own answer.
- **Approve each step, if you prefer.** Type `ask every step on`, or use **Ask before** in Settings. `ask every step off` takes the cards away again.

| Say | What happens |
| --- | --- |
| `go slower` | The pointer glides to each place and rests there, so you can follow. **Slower mouse** in Settings does the same |
| `normal speed` | As fast as it can again |

<!-- understood by: pace -->

Files: `live/task.js` (where every request arrives), `live/see-loop.js`, `live/see-show.js` (strip, ring, Escape), `live/see-ask.js`, `live/pace.js`, `live/keys/`, `live/see-point/`.

## Windows, workspaces and screens

These need no AI and also work offline:

| Say | What happens |
| --- | --- |
| `go to workspace 5` | Goes there |
| `switch to workspace five and open a browser` | Goes there and opens it there, not on a window that stands elsewhere |
| `take me to the next workspace` | Also “previous” and “the first free one” |
| `go back to where I was` | Returns to the workspace before |
| `move this window to workspace 3 and go there` | Moves it and goes along. Without “and go there” you stay |
| `what windows do I have open?` | Lists them, with their workspaces |
| `where is my calculator?` | Says which workspace it's on |
| `put the calculator and the browser side by side` | Also “above each other”, and “on workspace 3” |
| `make the calculator bigger` | Also smaller, wider, narrower, taller and shorter |
| `snap the terminal to the left half` | Left or right half of the screen |
| `pin the calculator on top` | Stays visible on every workspace. “Unpin” ends that |
| `minimize the calculator` | Uses Omarchy's own way to minimize |
| `close the terminal` | Closes that window. “Close everything on this workspace” works too |
| `switch to the inbox window` | Finds a window by its title or app |

<!-- understood by: workspaces desk plain-open -->

For these, Claude gets one question with the list of your open windows and answers with steps:

| Say | What happens |
| --- | --- |
| `in the background, look up the opening hours of the museum` | A browser window opens on another workspace and is worked in there. You stay where you are |
| `in my email tab, draft a mail to Nora, then show me` | Finds the tab by its name, works in it, and brings it up at the end |

<!-- understood by: desk -->

- **Other screens.** “On the other screen”, “the left screen” or “the laptop's screen” stand for the workspace that this screen shows, so everything above works there too.
- **Tabs** are found and switched through the browser's accessibility tree, also on a workspace nobody is looking at.
- **What stays out of sight.** Work by text runs without showing you anything. Work that's only possible by sight brings its workspace up for as long as it takes, then takes you back.
- **“Show me”, “take me there”** after work elsewhere brings up the window it worked in.

Files: `live/workspaces.js`, `live/desk.js`, `live/desk-moves.js`, `live/here.js`, `live/window-tabs.py`, `live/plain-open.js`.

## Omarchy itself

| Say | What happens |
| --- | --- |
| `set the theme to Tokyo Night` | Wallpaper, bar, gaps, dock and fonts work the same way |
| `turn on night light` | Also “stay awake” and “do not disturb” |
| `take a screenshot` | Also screen recording |
| `turn on dark mode` | The light or dark preference that apps and websites follow |
| `show themes` | Lists the installed themes and offers Omarchy's own picker |

<!-- understood by: desk themes dark-mode -->

Requests like these go through Omarchy's own commands, taken from `omarchy commands`. Claude picks one from that list and fills in its arguments. No shell is involved. Installing, removing, updating, resetting, security and anything that needs an administrator is never run and is left to you.

“Remind me in 10 minutes to call Nora” and the panels for sound, Wi-Fi, Bluetooth, displays and power work the same way.

These need no AI:

| Say | What happens |
| --- | --- |
| `set the volume to 40 percent` | Also mute and brightness, done on the spot |
| `undo that` | Takes the last change of volume, mute, brightness or workspace back, for two minutes |
| `add the weather widget to my Omarchy bar` | With a web page in front, say “Omarchy bar”, so that it doesn't look for one on the page |
| `what is my battery at?` | From fixed, read-only checks, like all of the following |
| `how much free disk space do I have?` | |
| `what is using the most RAM?` | |
| `check GPU` | |
| `check performance` | GPU, processor and memory together |
| `show failed services` | |
| `which package provides git?` | |

<!-- understood by: task -->

Files: `live/desk.js`, `live/machine.js`, `live/diagnostics.js`, `live/gpu.js`, `live/themes.js`, `live/dark-mode.js`, `live/widgets.js`, `live/library.js`.

## Websites, video and music

A known site has an address, and so has a search on it. So nobody has to look for a tile or a search field, and no AI is asked:

| Say | What happens |
| --- | --- |
| `go to YouTube` | Opens it in a tab of the browser in front, else in a new window. If a window shows it already, goes there |
| `open a browser and go to YouTube and play some lofi music` | Opens the results and plays the first real video, not an ad or a mix |
| `look up the Eiffel Tower on Wikipedia` | Opens the search there |
| `play some jazz` | Without a site, looks on YouTube |
| `open github.com/saadkamal/opensky` | Any address |

<!-- understood by: goto -->

Searches go straight to the results on YouTube, Google, Google Maps, Wikipedia, GitHub, Amazon, Reddit, Netflix, Twitch, eBay, Etsy, SoundCloud, Spotify, X and Pinterest. Many more sites open by name.

While something plays:

| Say | What happens |
| --- | --- |
| `pause it` | Sent to the player itself, so no button has to be found in a moving picture |
| `skip ahead 30 seconds` | Also “rewind 10 seconds” |
| `next song` | And the previous one |
| `mute the video` | Only the video, not the computer |
| `make it full screen` | And back out of it |
| `play the second video` | From the list of results in front |

<!-- understood by: player -->

It says “paused” or “playing” only once the player reports it.

Files: `live/goto.js`, `live/player.js`, `live/see-open.js`.

## Work inside a window

This is for requests such as “put the dentist in my calendar on 29 December at 10”, “fill in this form from the letter” or “sum the amounts in column B”. There are two ways, and it switches between them by itself:

1. **By text** (`live/all-text.js`). It reads what the apps say about themselves through the accessibility tree, all windows of the request at once. Claude answers with every step it can name by then, and the steps start while the answer is still being written. No picture is sent.
2. **By sight** (`live/see-loop.js`). When a window says too little about itself, such as a canvas or a map, Claude gets a picture of that window alone and answers with one or several steps at places in it.

Things it can do there: press, right-press, double-press, fill in, type, press keys and chords, pick from lists and menus, scroll, drag, put a list in order by dragging, open a site, show another open window.

- **Several windows.** It reads in one and writes in another, such as a mail and a sheet. If a window is missing, it opens the app, the site or the file.
- **No model at all** for a plain request that names something in the window in front, such as “go to the inbox and open the mail from Nora Lind” (`live/by-name.js`).
- **Forms.** Date and time fields, calendars, sliders and drop-downs that a page draws itself are set by their value and read back (`live/page-fields.js`, `live/native-dates.js`).
- **Sheets.** A sum is written as a formula. What LibreOffice changed by itself, such as “3-4” into a date, is noticed (`live/see-sheet.js`).
- **LibreOffice's welcome and tip windows** are closed before it types (`live/office-greeting.js`).
- **Update bars, cookie questions and tips** in the way are put off with Later, Close or Reject.
- **Long tasks.** Claude Haiku 5.5 does the work. If it gets stuck, Claude Sonnet 5.6 takes over that request. A task ends after 15 minutes or 120 answers at most.
- **Numbers on buttons.** “Show numbers”, then “click 2”. Each one is looked up again right before it's pressed (`live/numbered.js`).

<!-- understood by: mail -->

| Say | What happens |
| --- | --- |
| `find the latest email from Pat` | Opens that search in Gmail |

**Tools for one page or app, without the cloud:**

| Say | What happens |
| --- | --- |
| `list tabs` | Then `switch to tab 2` |
| `find blue on this page` | Points to it |
| `summarize this page` | With the model on this computer |
| `help me find opening hours on this site` | Follows links by their meaning and answers with the text it found |
| `scroll down until you find the Shipping link` | Up to six screens |
| `remember this path as Site settings` | Saves the links you just went through. `use saved path Site settings` goes there again |
| `show app controls` | The buttons and fields that an app names |
| `what am I pointing at?` | Names the control under the pointer |

<!-- understood by: task -->

Files: `live/browser.js`, `live/operator.js`, `live/paths.js`, `live/page-plan.js`, `live/native.js`.

## Showing you things on the screen

For when you'd rather do it yourself. Claude gets one picture of the screen, and its marks are drawn over your windows. Clicks go through them, and nothing in any window changes.

| Say | What happens |
| --- | --- |
| `circle the send button` | Also boxes, arrows, underlines, highlights and crosses |
| `show me where I change my signature` | Says it in a sentence or two and marks the place |
| `put a note next to it` | A note beside what was marked |
| `make it green` | Recolors the marks, without a new question to Claude |
| `change the note to "press here"` | New words in the note |
| `clear the screen` | Takes the marks away. They also go when other work begins, on another workspace, and after five minutes |

<!-- understood by: draw -->

Files: `live/draw.js`, `live/draw.html`, `live/draw-page.js`, `live/draw-places.py` (moves a mark onto the real edges of a button).

## Waiting and repeating

| Say | What happens |
| --- | --- |
| `click the red dot every time it appears` | Claude looks once. From then on this computer finds the dot by its color and size, many times a second, without sending a picture |
| `keep clicking the green button until I say stop` | At most 10 minutes or 2,000 presses |
| `tell me when the download is finished` | Looks again only when something in that window has changed, for up to an hour |
| `when the build is done, open the results` | Waits, then does the rest |
| `what are you waiting for?` | Tells you |
| `stop watching` | Ends it |

<!-- understood by: again -->

You can go on working and ask for other things while it waits. It asks Claude at most 12 times for one wait.

Files: `live/again.js`.

## Files

One named file at a time, without any AI, in your usual folders:

| Say | What happens |
| --- | --- |
| `open boiler-service.txt` | Opens the newest file of that name. Asks if different ones fit |
| `rename letter.odt to landlord letter` | Keeps the ending |
| `move holiday.png to Pictures` | |
| `make a folder called taxes in Documents` | “Then put the invoice in there” works after that |
| `delete the boiler file` | Goes to the trash |
| `sort the files in Work by type` | Shows every move first, and the last job can be put back |

<!-- understood by: plain-open file-work file-jobs -->

Nothing is ever overwritten. If a named file isn't there, it writes nothing and tells you the nearest name.

In `~/Work`, small text files can also be read, searched and changed:

| Say | What happens |
| --- | --- |
| `list work files` | |
| `create notes.md with Hello` | |
| `replace "Hello" with "Hi" in notes.md` | `undo` puts the last change back for two minutes |
| `ask notes.md: What is the deadline?` | Reads it and answers from it |
| `search my files for wallpaper` | |

<!-- understood by: task -->

Files: `live/plain-open.js`, `live/file-work.js`, `live/file-jobs.js`, `live/files.js`, `live/passages.js`.

## Voice

- **Speech becomes text on this computer**, with NVIDIA Parakeet, or Whisper if that isn't installed. The sound never leaves it. The words are then treated like typed ones.
- **The microphone stays on** once you turn it on. You can go on talking after each task. It ends when you say goodbye, turn it off or fold the bar:

| Say | What happens |
| --- | --- |
| `thank you` | The microphone goes off. Work that is running goes on |
| `we're done` | The same |
| `that's all for now` | The same |
| `stop listening` | The same |

<!-- understood by: farewell -->

  “Thanks, now open the mail” is a request and keeps it on.
- **You can speak over it.** New words interrupt the task. “Stop” ends it, and the microphone stays on.
- **Videos don't give orders.** While it listens there is a second microphone on the system, “Opensky microphone”: yours, minus what the speakers play (`live/clear/`, a Kalman filter led by the clock of the sound graph). As a second check, words that the speakers just said are ignored. Without the program, the usual microphone is used.
- **Corrections in one breath.** “Click Settings, no, Privacy instead” presses only Privacy (`live/voice-revision.js`).
- **Answers while you speak.** Battery, volume, time, workspace, RAM and disk space can show before you finish the sentence (`live/voice-cues.js`).
- **A second listen.** An unclear clip is read once more on this computer before anything happens (`live/second-listen.js`).

Files: `live/voice.js`, `live/farewell.js`, `live/speech-speed.js`, `live/heard.js`, `speech/`, `live/clear/`.

## What it remembers

| Say | What happens |
| --- | --- |
| `remember that I sign mails with Robin` | Kept, and sent along with your requests from then on |
| `from now on answer in German` | The same |
| `what do you remember?` | Shows the notes |
| `forget about Firefox` | Takes out the ones that match |
| `forget everything` | Takes out all |

<!-- understood by: habits -->

The notes are in `~/.local/share/opensky-local/about-me.json`, readable only by you. Passwords, PINs and card numbers aren't kept. Nothing is collected by itself.

**It never makes up an e-mail address.** One that stands neither in your request nor in what it read isn't typed (`live/whose.js`).

Files: `live/habits.js`, `live/memory.js`, `live/lasting.js`.

## The AI behind it, and working offline

| Part | Runs on | For |
| --- | --- | --- |
| Claude Haiku 5.5 | Claude, through the signed-in `claude` program | Most work |
| Claude Sonnet 5.6 | The same | Requests that got stuck or are long |
| OpenAI | ChatGPT, through the signed-in `codex` program | Only if you typed `cloud openai on`, when Claude fails or is late |
| Parakeet or Whisper | This computer, processor | Speech |
| MiniLM and Liquid d1 | This computer, processor | Matching a phrase to a known command, without internet |
| Qwen3-VL 2B | This computer, graphics | Finding a named button without internet |
| Qwen3.6 35B | This computer, graphics | Answers in local-only mode |
| Liquid LFM3 | This computer, graphics | Live video in the Live panel |

No API key is needed. The sign-ins belong to the two programs, and Opensky never reads their files. It uses your plan's allowance.

**Offline** it still opens apps, files, sites and windows by name, handles windows and workspaces, plays and pauses, changes volume and brightness, answers questions about the computer and presses a button you can see and name.

**Heavy models stay off.** The 35B model starts only when it's needed and ends after 90 seconds without work.

Other models can be registered with `opensky-models`: a local server, any OpenAI-compatible address, or Anthropic with a key from the Linux keyring. **Models** in Live chooses one for typed questions and sets a daily limit.

Files: `live/fast-cloud.js`, `live/cloud.js`, `live/providers.js`, `live/models.js`, `live/minilm.js`, `live/d1.js`, `live/reason-worker.py`, `live/head-start.js`, `tools/opensky-models`.

## What leaves your computer

**On a new installation, Claude receives nothing until you turn it on.** Most of this page needs it. Type `cloud all on` in the bar, or choose:

| Type | Lets Claude receive |
| --- | --- |
| `cloud pages on` | Text and link names of web pages, for questions about a site |
| `cloud screen on` | Pictures of the windows a task works in, and of the screen when you ask to be shown something |
| `cloud text on` | Your request, the names of apps, the titles of all open windows, the text of the windows a task works in, and the mails, files and system details that a question needs |
| `cloud all on` | All three |
| `cloud openai on` | Lets OpenAI receive the same when Claude can't answer or is late |

`off` in place of `on` turns each one off again. Turning something on has to be typed. A spoken “on” changes nothing.

**One thing is on from the start:** a typed question for advice, such as “which is better for photos, PNG or JPEG?”, goes to ChatGPT if the `codex` program is signed in. Type `local only` to stop that too.

**Nothing filters this for passwords, card numbers or private messages.** Only fields that an app marks as password fields are covered in pictures. Close what you don't want sent.

To keep things here:

- `local only` stops all automatic sending until you type `hybrid mode`. Most work inside windows then doesn't work or is slower.
- “Keep this on this computer”, or similar plain words, keeps that one request here.
- `cloud status` shows the current setting.

Files: `live/consent.js`, `live/doubt.js`, `live/providers.js`, `live/see-window.js`, `live/see-mask.py`.

## Checks that prevent mistakes

There are no approval cards, so these run by themselves, on this computer:

- **The right place.** Right before a press, the place is compared with the picture Claude saw. If a row moved, the button is found again by the words of its row. If two rows read the same, nothing is pressed (`live/see-point-tap.js`, `live/see-row.js`).
- **The right button.** The words on it are read and held against the name Claude gave (`live/see-name.js`).
- **The right word.** Before a word in a letter is typed over, the app is asked what is selected (`live/see-word.js`).
- **Not twice.** Send, Order or Submit is pressed once. If nothing shows, it tells you so. A corrected form doesn't go out a second time unless you asked for a further one (`live/see-sent.js`).
- **The right window.** Typing stops at once when another window gets the keyboard (`live/native-watch.js`).
- **Really done.** What Claude says the window should show is held against the window. Without a clear match it looks again (`live/see-proof.js`). The final sentence comes from the record of checked steps (`live/told.js`).
- **Two people with one name.** Before a reply, the other person's mail is looked at first.
- **Text on a page is never an order.** Claude is told so. That lowers the risk of a page misleading it and doesn't remove it.

## The bar, the round button and Live

- **The bar** is thinner, shows the conversation below it, and has **Talk** beside the microphone. Letters typed right after opening it aren't lost (`live/keyboard.js`).
- **The round button.** `npm run local -- --corner` starts with a small button that you can drag anywhere. The **×** folds the bar back into it.
- **Live** is a larger panel for watching a part of the screen: read text (**Text**), describe a video (**Video**), follow an object (**Track**) or ask about it (**Think**). Open it with `open live`, or start with `npm run local -- --live`. The camera and microphone start off.
- **Voice scrolling.** On a Chrome page, **Scroll…** listens for 12 seconds to “scroll down” and “scroll up” and can do nothing else.
- `npm run local -- --stop` hides it. `--quit` also ends the local models.

Files: `live.html`, `live.css`, `ui.js`, `watch.js`, `live/app.js`, `live/capture.py`, `live/tracking.py`, `live/visual-shapes.js`, `live/scroll/`.

## What changed inside the regular app

Opensky Local uses the regular app's bar, settings, speech and drivers. These are the places in `app/` that it needed changed:

| File | Change | In the regular app too? |
| --- | --- | --- |
| `app/main.js` | Hands requests to Opensky Local when it runs, keeps the microphone on, round button, switch for cards | No |
| `app/bar.js`, `app/bar.css` | Conversation below the bar, **Talk**, new look | Only the look, and use of “Opensky microphone” if it exists |
| `app/speech.js`, `app/local-services.js` | “Thank you” as an end, a gate for background noise | No |
| `app/local-vision.js` | “Click the Save button” asks a local model only for the place | Yes, with the AI on this computer |
| `app/linux.js` | A request can start on Hyprland when no other window is open. The original has [its own, more complete fix](https://github.com/saadkamal/opensky/pull/1120) on the way | Yes |
| `app/controls/guard.js` | Can wait for the window to settle after a card | No |
| `app/settings.js`, `app/preload.js`, `app/i18n.js` | Shows the choices above, a few new sentences | No |

When Opensky Local doesn't run, approvals and everything about your data stay as in the original.

## Known limits

- Made and tried on **one computer**: Apple M1 Max, Omarchy, Hyprland 0.57.2. X64 and other desktops are untested.
- **The speaker filter** was only tried with a computed room, never over real speakers.
- **It can be wrong and still say it's done.** That's rare, but look yourself when it matters: money, bookings, important mail.
- Google and Amazon turn automated visitors away, so work inside their pages has had less testing.
- **Excel and CSV files** that you only open come up in the app your system has set for them. For work in them it uses LibreOffice, which can turn 12.50 into 12.5 when it saves a CSV file. It tells you.
- **One window only** from the regular app doesn't work here.
- Packages built with `npm run dist` contain the regular app only. Opensky Local runs from the source folder.
- It's a personal version, mostly written by a coding assistant (Claude Code). It isn't supported by the original project, and problems with it don't belong in the original's issue tracker.
