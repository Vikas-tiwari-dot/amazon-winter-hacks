# Manual QA checklist: real-device microphone testing

Automated tests cannot exercise a real microphone. Run this on at least: Android Chrome (budget phone), desktop Chrome, and iOS Safari. Note the device / browser / OS for each run.

## Setup
- [ ] Open the deployed (HTTPS) app or `http://localhost:5173`. Log in with the seeded demo account (`demo@sarathi.example` / `Demo@12345`) or register and load demo data.
- [ ] Voice page shows the "speech recognition accuracy varies" notice.

## Microphone & permissions
- [ ] First tap on the mic prompts for permission. Allow: listening starts, the pulse animation shows, the status badge says "Listening".
- [ ] Deny permission: a clear message appears (Hindi/Hinglish/English per UI language), the text box still works.
- [ ] A browser without speech recognition (e.g. Firefox): the amber "use the text box" banner appears; typed commands work end to end.
- [ ] Stay silent for ~9 seconds: it auto-stops with a retry message. Fail twice: the "type your command instead" hint appears.

## Golden flow (each in Hindi, Hinglish, English)
- [ ] "Aaj Ramesh ko 500 rupaye ka samaan udhaar diya": transcript shows, confirmation card shows `Ramesh ke naam par ₹500 udhaar add kar doon?`, it is spoken.
- [ ] Check in Udhaar that **nothing is saved yet**. Say "haan": spoken "Ho gaya!…", Ramesh's balance rises by ₹500.
- [ ] Say a command, then "nahi": cancelled, nothing saved.
- [ ] Say a command, then "nahi 600": the card changes to ₹600 and asks again.
- [ ] Wait 2+ minutes on a card: it expires and cannot be confirmed.
- [ ] Say "Ramesh ko 15000 rupaye udhaar diya", then "haan": it must NOT save; the card asks to tap Confirm and re-type 15000.
- [ ] Say "undo": a confirmation card for the last record appears; confirm; check the ledger shows a reversal row and the original struck through.
- [ ] Say a name that matches two customers (e.g. "Ramesh" when "Ramesh Kumar" and "Ramesh Gupta" exist): a choose-customer list appears.
- [ ] Say an unknown name: "Naya customer banaun?" appears.

## Numbers (speak each, check the amount on the card)
- [ ] paanch sau → 500, dedh sau → 150, dhai sau → 250, saadhe teen sau → 350, ek hazaar → 1000, pachis sau → 2500, dedh hazaar → 1500, savaa sau → 125, "do hazaar paanch sau" → 2500, five hundred, two thousand.
- [ ] In a noisy place (shop radio on): note how often amounts are misheard. The app must ask or show the card, never save without confirmation.

## Spoken output
- [ ] Mute toggle silences replies; speed slider changes speech rate; "Repeat last answer" repeats.
- [ ] Dashboard "Aaj ka hisaab sunao" reads the summary and says "estimated profit".
- [ ] Hands-free mode: keeps listening after each reply; "bas" stops it.

## Offline / network
- [ ] Turn on airplane mode, submit a typed command: it is saved as a visible draft, NOT recorded. Back online: "Send now" works; nothing was auto-submitted.
- [ ] Install the PWA ("Add to Home Screen"); the app shell opens offline; data screens show a clear error, not stale numbers.

## Accessibility
- [ ] Tab through the whole app with a keyboard: focus ring always visible, dialogs trap/restore focus, Escape closes them.
- [ ] With TalkBack / VoiceOver: voice state changes are announced; buttons have labels.
- [ ] Increase browser text size to 200%: no overlapping or cut-off content.
