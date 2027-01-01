# Calendar

A shared team calendar for Powerhouse drives: day, week, month and agenda views, invitations, repeating events, and video meetings in the app.

## What it does

- **Plan**: press a time to mark it. A small card comes from below: write the title and save, or press the marked time for the whole form. The next press on the calendar only clears it. Move the marked time, or pull its two dots; on a computer you can also drag over the hours at once. Drag an event to move it, pull its lower edge to change its length. Events can repeat, last all day, and have a colour and a reminder.
- **On a phone** the calendar has the whole screen. Swipe from the left edge for the views, the people, the settings and Connect's bar of apps. Swipe between days, weeks and months, and spread two fingers for higher hours. Pull the card up for the whole form, or down to see more of the calendar. The phone's Back button closes one thing at a time.
- **The week starts on Monday.** Change it to Sunday or Saturday in the settings. It counts only for you, in that browser.
- **Invite**: add members by name, or anyone by email address. The dialog shows who is busy at that time. Members answer with yes, no or maybe.
- **Meet**: each event has its own room with camera, microphone, screen sharing, chat, reactions and raised hands. Hosts can lock the room, remove somebody, or end the call for everyone. **Meet now** opens a room without an event.
- **Use another call**: an event can hold a Google Meet, Zoom or Teams link instead of a room.
- **Keep something to yourself**: whoever is signed in also has a private calendar. Choose **Private** in the form of an event, and only you see it, marked with a lock. It has no guests, but it can have a meeting room whose link you pass on yourself. See [Private calendar](#private-calendar).
- **Ask a bot**: a bot in Power Chat on the same Switchboard can be connected to the calendar. It tells what is on, who comes and when people are free, and proposes to add, change or cancel a meeting on a card that a person confirms. It has the rights of whoever runs it, and never passes on mail addresses, links of calls or what is said in a meeting.

## Use it

1. Create a drive with the **Calendar** app on a Switchboard that has this package installed.
2. Open the drive and enter your name. The first person owns the calendar. After that, whoever has write access to the drive can join as a member. Everybody else is added by an owner or admin.
3. To add somebody yourself, open **Settings** and press **Add member**. Owners and admins can: enter the person's wallet address, a name and a role. If you also manage the drive, they get access to it at once, and removing them takes it back. Otherwise somebody who manages the drive has to do that, and can give the access by adding the same person again. Whoever is removed is also put out of a call that is running.
4. To let a member into a call, copy the team link from the event or from **Meeting details**. They need access to the drive.
   For somebody without an account, press **Copy guest link** in the same places, also days ahead. The link is their invitation: they type a name and answer yes, maybe or no, and you see it among the guests of the event. On the day they open the same link and ask to join, and anybody in the call lets them in. **Stop** makes the link worthless and takes its answers off the event.
5. To show somebody an event, press **Copy a link to this event** on its card and send the link, for example in a chat. It opens the calendar on that day with the event. They need access to the drive, too.

## Who needs which access to the drive

- **Members need to read the drive, and no more.** Adding somebody in **Settings** gives them that. The Switchboard writes for them, and goes by their role in the calendar: owner, admin, member or guest.
- **Write access goes past the roles.** Whoever has it can change the calendar's documents without the app, and join the calendar or a meeting without being added. Members who got it from version 1.0.9 or earlier can be lowered to read access. Before you go back to such a version, give them write access again.
- **To set up the first calendar**, you need write access. To give or take access through the app, you need to manage the drive.
- Whoever can only read the drive and isn't a member sees the calendar, and can't change or join anything.

## Install the package

```bash
ph install @froid1911/powerhouse-calendar
```

Install it on the Switchboard as well as in Connect: the calendar's API runs on Switchboard.

## Call settings

Open the gear in the lobby or meeting to test your microphone and speaker, choose devices and volume, or preview a camera, quality and background. General shows connection details and video options. Changes apply immediately. This browser remembers your choices and lobby switches. Mirroring affects only your view. If a background fails, the camera stays off until you try again.

### Layout

**Layout** in the bar of a call, or on the page of that name in its settings, arranges the pictures. Guests have it too.

- **Auto** gives everyone the same size, and puts a screen that somebody else shares in front.
- **Tiled** always gives everyone the same size, shared screens too.
- **Spotlight** shows one large picture: the shared screen, else whoever speaks or spoke last.
- **Sidebar** shows the same one large, with the others beside or below.

**Tiles at most** counts for Auto and Tiled. More people are on further pages. Whoever speaks or raises a hand without being on the screen is named above the pictures. People without video have a tile with their name. A pinned tile goes before the layout until you unpin it or choose a layout. This browser keeps the choice, but not the pin. Pictures that are not shown are not received.

**Two people who see each other.** In **Auto**, a meeting of two who both have their camera on looks like a video call on a phone: the other person fills the page, and you are a small picture in a corner. Press the small picture to swap the two, or drag it to another corner; the arrow keys do that too. The buttons and a small menu lie over the picture and go after 4 seconds without a movement; a tap, the mouse or the keyboard brings them back. The menu swaps the pictures, gives both the same size, shows the whole picture and opens the full screen. With a third person, a shared screen or a camera off, it is as before. The rules are in `editors/calendar/lib/call/call-layout.ts` and `pair-view.ts`; Power Chat has the same two files.

The microphone ring shows outgoing sound. Phones use echo guard and computers suppress background noise by default. Every two seconds and when you return, Calendar checks capture and sending. It can restart a device, send again or reconnect. After more than 90 seconds without a check, the microphone and camera stay off. If permission was blocked, allow it in the browser and choose **Try again**.

## Private calendar

- **It never leaves the browser.** Nothing of it goes to the Switchboard, to the bots or to other people (a meeting room is the one exception, see the next point). So it isn't on your other devices either, and nobody can bring it back for you.
- **A meeting that the team doesn't see.** Choose **Meeting room** in the form of a private event: the room is made at once, and its link is there to copy. Any member of the calendar who has the link can join. The Switchboard gets only a room named "Ana's meeting", as **Meet now** makes them: no title, no time and no notes. For somebody without an account, the event offers a guest link from the day before, because such a link works for 24 hours. The room stays when the event is deleted.
- **Clearing the browser's data removes it.** Save a copy in the settings now and then. **Bring in a copy** adds the events that are missing.
- **Others who use the same browser profile** could read it, even though the calendar shows it only to the person who is signed in.
- **Switch each calendar on or off** in the sidebar. Reminders of a calendar that is switched off still come.
- **An event can move** between the two calendars: change it in its form. On the way to the private one it loses its guests, and others may have seen it already. Its meeting room doesn't move with it, so pass on the new link.
- **Deleting the private calendar** in the settings removes all of it at once.

For developers: the events are one entry in the browser's `localStorage`, and not a document in Connect's own database. Each tab of Connect writes back its own state of that whole database, so a tab that was open before would wipe what another one saved (`editors/calendar/lib/private/kept.ts`).

## Set up video calls

Calls need a [LiveKit](https://docs.livekit.io) server, your own or LiveKit Cloud. Set these variables on Switchboard and restart it:

| Variable                    | Value                                                                                                           |
| --------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `LIVEKIT_URL`               | The server's URL, such as `wss://meet.example.com`. Browsers connect to it, so it has to be public and use TLS. |
| `LIVEKIT_API_KEY`           | Its API key.                                                                                                    |
| `LIVEKIT_API_SECRET`        | Its API secret. It stays on Switchboard.                                                                        |
| `CALENDAR_DEFAULT_TIMEZONE` | Optional. The timezone of a new calendar when the browser sends none.                                           |

Switchboard signs a pass for each person who joins, valid for five minutes. Without LiveKit, the calendar works and **Meet now** is off.

LiveKit renews the pass of everybody in a call and takes none back. So when somebody who was put out comes back with an old pass, the meeting gets a new LiveKit room and the old one is closed: a guest who was removed or whose link was stopped, or a member who lost their access. The others move over by themselves within a few seconds, with microphone and camera as they were. Whoever shared a screen has to share it again. A call that guests had passes for never uses its room again after it ends. Old rooms are closed again whenever somebody opens them, for a day. A member whom a host only takes out of the call may join again.

For development, copy `.env.example` to `.env` and run `bun run livekit`, which starts LiveKit in Docker with the keys of that file.

## The guests' page

Somebody without an account joins one meeting with a link: they type a name, ask, and a member in the call lets them in. Then they have sound, picture, their screen, messages and a raised hand. Two minutes after the last member left, the call ends for them. Their names and messages are deleted after 7 days, and their own browser forgets the name 7 days after they last asked with it. Switchboard serves the page at `/api/<package>/call`. Its files come from the package registry that Switchboard installs from (`PH_REGISTRY_URL`, or `packageRegistryUrl` in `powerhouse.config.json`), in the version that is installed. The page may load only this version's files and reach only this Switchboard, the registry and the LiveKit server.

Until 30 minutes before the meeting the page is an invitation. It asks for no camera and no microphone.

- **The answer.** Guests can change it later in the same browser. For a repeating event it counts for all dates. If the time of the event changes, the page asks again, and members see "Answered for the old time" until the guest has answered.
- **What members see.** The event lists the answers with the mark "Guest". Whoever may edit the event can remove one. When a guest asks to join from the browser they answered in, "Said yes to the invitation" stands below the name. Still, a member lets them in, because links get forwarded.
- **Their own calendar.** One button, "Add to calendar", adds the meeting with the guest link to Google Calendar, Outlook or Microsoft 365, or saves an `.ics` file for Apple and others. The two from Microsoft take only the next date of a repeating event. Nothing is sent to these companies before the guest presses a button.
- **How long a name is kept.** Until 7 days after the last date of the event, or after the link was stopped. If the event repeats without an end, until 7 days after the last date the guest answered for or opened the link for.

## Limits

- The calendar sends no email. For guests outside the calendar it opens a draft in your mail program and offers a calendar file (`.ics`). Both hold the guest link.
- It doesn't create Google Meet links or sync with Google Calendar. Paste a link into the event instead.
- A guest link takes 50 answers.
- An entry that a guest added to their own calendar stays as it is when the event changes. The page then offers to add the new time.
- Reminders appear while the calendar is open in a browser tab.
- A change to a repeating event applies to all its repeats.
- Calls aren't recorded.
- On a Switchboard without authentication, people are who they say they are. Turn on `AUTH_ENABLED` and `DOCUMENT_PERMISSIONS_ENABLED` before you put one on the internet.
- Live updates reach the clients of one Switchboard process. With several replicas, the others catch up within a minute.

## What is in the package

| Module                  | Holds                                                                                    |
| ----------------------- | ---------------------------------------------------------------------------------------- |
| `calendar/calendar`     | Document model: settings, members, working hours, events, answers and reminders.         |
| `calendar/meeting-room` | Document model: a room's people, chat, raised hands, lock, and start and end.            |
| `calendar-api`          | Subgraph: every read and write of the app, with its role checks, and the LiveKit passes. |
| `calendar-index`        | Processor: tables of calendars, events and rooms.                                        |
| `calendar`              | Drive app. The editors of both document types open the same views.                       |

The guests' page, `editors/guest`, is a build of its own (`vite.guest.config.mjs`). It has no `index.ts` or `module.ts`, so Connect doesn't find it, and it holds nothing of Connect or Renown.

**The icon.** A drive with this app gets the calendar icon (`assets/brand/app-icon.svg`) the first time somebody who may change the drive opens it. A new version of the icon replaces an earlier one; an icon that someone chose stays.

If the app looks for the API in the wrong place, set `localStorage["calendar:graphql"]` to the Switchboard's GraphQL URL, such as `https://switchboard.example.com/graphql`.

## Powerhouse project

This project is a Powerhouse package: document models, and the editors, drive apps, subgraphs and processors around them. `ph init` created it.

## Docs

The Powerhouse docs that match this project's version are installed with it. Start with `node_modules/@powerhousedao/ph-cli/dist/docs/README.md`. `AGENTS.md` points coding agents at the same docs.

## Run the project

This project uses [Bun](https://bun.com) 1.4.5 or later to install its dependencies and start its scripts. The scripts themselves run on Node.js 24 or later.

```bash
bun install
bun run vetra
```

`vetra` runs `ph run vetra`: Vetra Studio and a Switchboard. The applications this project can run are its hosts, defined under `hosts/` and started with `ph run <host>` (for example `ph run vetra` or `ph run switchboard`). See `hosts/README.md`.

## Add a module

`ph generate` writes a module's files once. After that, they are yours. It also adds the module to the generated lists in its folder and to `powerhouse.manifest.json`.

| Module                          | Command                                                   |
| ------------------------------- | --------------------------------------------------------- |
| Document model, with its editor | `ph generate document-model --name <name>`                |
| Editor                          | `ph generate editor --name <name> --document-type <type>` |
| Drive app                       | `ph generate app --name <name>`                           |
| Processor                       | `ph generate processor --name <name>`                     |
| Subgraph                        | `ph generate subgraph --name <name>`                      |

Without a global install of `ph`, run the project's copy: `bunx ph-cli`.

A document model with a `<name>.json` file or a `gen/` folder, and a subgraph class that extends `BaseSubgraph` but not `Subgraph`, are legacy code. 6.4 removes support for them. See `13-legacy-and-migration/01-legacy-code.md` in the docs.

## Scripts

- `vetra`: runs the `vetra` host (`ph run vetra`): Vetra Studio and a Switchboard.
- `connect`: runs the `connect` host (`ph run connect`).
- `build`: builds the package with `ph build`, then the guests' page (`editors/guest`) into `dist/browser/guest`.
- `generate`: runs `ph generate`.
- `test`, `test:watch`: run the tests with Vitest.
- `test:coverage`: runs the tests and fails when reducer coverage is below 95%.
- `tsc`, `tsc:watch`: type-check the project.
- `lint`, `lint:fix`: check the code with oxlint, with type information. `lint:fix` fixes what it can.
- `format`, `format:check`: format the code with oxfmt, or report files that need it.
- `check-circular-imports`: lists the circular imports reachable from `index.ts`, with dpdm. It exits 0 even when it finds some.
- `mcp`: runs the `reactor-mcp` server for coding agents. Its first tool call starts Vetra when it isn't running.

## Check your work

After a change, run these from the project root:

```bash
bun run tsc
bun run lint:fix
bun run test
```

After a change to a document model, also run `bun run test:coverage` and `ph model check`. See `01-get-started/07-check-your-work.md` in the docs.

## Build and publish

See `01-get-started/08-build-and-publish.md` in the docs.
