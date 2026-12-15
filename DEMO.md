# Demo video script (about 2½ minutes)

Record the phone screen (Android: the built-in screen recorder in Quick Settings; iPhone: Control Center → Screen Recording). Speak over it or add captions. Wake the API first: open the app a minute before recording.

**Setup:** two accounts. You on the phone as a manager; a second account (a supervisor) on a laptop browser or a second phone. One project with a few entries from earlier days, some with photos.

| Time | Show | Say |
|---|---|---|
| 0:00 | App icon, open the app, projects list | "Site Log: daily progress logging for construction sites, built for places with bad signal." |
| 0:10 | Open the project: timeline grouped by day, photos | "Each site has a timeline. Supervisors log what happened, with photos and GPS." |
| 0:25 | Turn on **airplane mode**. Pull to refresh: "Offline" banner | "Now there's no signal, which on a site is normal." |
| 0:35 | New entry: write a note, take a photo with the camera, Save. It appears with "Waiting to upload" | "Saving still works. The entry and the photo are stored on the phone, in SQLite." |
| 0:55 | Swipe the app away, reopen it: entry still there | "It survives the app being closed." |
| 1:05 | Turn airplane mode **off**. Watch the badge disappear and "Up to date" appear | "When the connection comes back, a background sync uploads everything, in order, and safely retries if the network drops halfway." |
| 1:20 | On the second device, the new entry and photo appear | "Everyone else's phones pull the change." |
| 1:30 | Conflict: put the phone in airplane mode, edit an entry. On the second device edit the same entry. Turn the phone back online: entry marked "Changed on another device". Tap it: both versions, **Keep mine** | "If two people edit the same entry, nothing is silently overwritten. You see both versions and choose." |
| 2:00 | Report → 7 days → Create and share PDF. Show the PDF: days, notes, photos, GPS | "Managers get a PDF progress report for any period, ready to send to the client." |
| 2:20 | Quick cut to the GitHub repo: README, the tests passing in Actions | "React Native and Expo, a Node and Postgres API, photos in Cloudflare R2, and 70+ tests including the sync engine against the real API." |

Keep it under 3 minutes. Upload to YouTube as **Unlisted** (or to LinkedIn directly) and link it from the README and your resume.
