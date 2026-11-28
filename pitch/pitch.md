# Anchor: 3-minute pitch (working draft)

Deck: `showcase/pitch.html` (open it in Chrome, press F11, arrows to move, `R` replays the wheel, `M` toggles sound).
Facts and sources: `pitch/research.md`. Track: IMC **IM-CHANGE**, *"Use technology to create positive social impact"*.

**Speakers:** **A** = tells the personal story (slide 2). **B** = opener, IMC, future, close.
Assign names before the first rehearsal.

## Run of show

| Time | Slide | Who | What happens |
|---|---|---|---|
| 0:00 – 0:12 | 1 · "This is Anchor" wheel | B | Wheel spins through family name cards and lands on Anchor |
| 0:12 – 1:00 | 2 · Memory fades. Connection shouldn't. | A | Personal story, then the problem |
| *1:00 – 1:55* | *(no slide yet: live demo)* | *B drives, A narrates* | *Proposed, see "What we are still missing"* |
| 1:55 – 2:20 | 3 · IMC: Turning giving into daily dignity | B | IMC already supports Alzheimer's causes |
| 2:20 – 2:48 | 4 · Free for every family. Built for charities. | A or B | Distribution and the future of the app |
| 2:48 – 3:00 | 5 · Thank you (team + QR) | both | Close and ask |

Without the demo, slides 2–4 each get about 20 s more. Don't fill that time with extra statistics; use it for the story and the future.

---

## Slide 1: Wheel (B, ~12 s)

> Stay silent while the wheel spins (about 6 s). Let the cards and the click sound do the work. Speak only once it lands on Anchor.

**B:** "Maria. Thomas. Lukas. For most of us these are just names. For someone living with Alzheimer's,
remembering *who* is on the other side of the call can be the hardest part of the conversation.
This is Anchor."

## Slide 2: The problem (A, ~48 s)

**Ethics (agreed):** the story is only spoken. Nothing personal goes on the slide: no names, relations,
photos or details. Before the pitch, ask the family member (or their family) whether the story may be told.
Speak about the person with dignity: what they *still* are, not only what they lost.

**Story frame:** A fills in the story in their own words. Aim for about 30 s and keep it concrete: one moment, one call.

> **A:** "[One concrete moment, e.g. a call where the person didn't know who was talking, or lost the thread
> and went quiet.] [How that felt for them, and for the family.] [What stayed: the warmth was still there,
> only the name and the context were gone.]"

**Bridge to the problem (~18 s):**

> **A:** "That's not just our family. About 57 million people live with dementia worldwide, and
> Alzheimer's causes 60 to 70% of it. And it's not only memory that fades: about 28% of people with
> dementia don't use video calls at all, compared with about 3% of healthy older adults. Calls get harder,
> so they get rarer. Isolation speeds up decline, and two in three caregivers already feel lonely.
> We wanted the person to walk into every call knowing *who* is there and *what's new* with them."

The three cards on the slide (*Who is this? When did we last talk? What's new in their life?*) are exactly
the three things the Anchor card answers. Point at them on the last sentence.

## Demo (proposed, ~55 s, not on the deck yet)

> **B (while sharing the Meet window):** "Here's a normal Google Meet call. No new app, no new device.
> When Maria joins, Anchor puts a quiet card next to her face: *Maria, your sister, you spoke two days ago.*"
>
> "Now listen: when she mentions her dog, the card about Bruno appears, plus a photo if the family attached one.
> It reacts to what's being said, not only to who's on screen."

(Names and facts above match the screenshot; swap them for whatever profiles are seeded on the demo laptop.)
>
> "If Anchor isn't sure who someone is, it shows nothing. A wrong name is worse than no name, so it never guesses.
> Strangers are ignored, never stored."
>
> "After the call, a local language model suggests new facts, like *'Maria is back from Lake Garda'*. They don't go
> straight into memory: a relative approves them first in the caregiver dashboard. Nothing the AI makes up
> ever reaches the patient."
>
> "Everything you just saw ran on this laptop. No cloud: the video and audio never leave the machine."

Fallback if the live demo fails: switch to the HUD screenshot (hidden slide 3, `assets/call-demo.jpg`) or the recorded video (#16), and keep talking.

## Slide 3: IMC (B, ~25 s)

> **B:** "We built this for the IMC track, and we found something that made it personal for us too.
> Through *Make Your Mark*, where IMC employees nominate and vote on the causes the foundation supports,
> the IMC Charitable Foundation has already supported Alzheimer Nederland.
> So the mission is already shared. Anchor is a way to turn that kind of giving into something families
> use every single day: free software, delivered through the charities they already trust."

Wording rules: say "has supported", never "partners with" or "endorses". No amounts. Source: IMC Foundation
annual report on fondseninnederland.nl (`research.md` §2).

## Slide 4: Distribution and the future (A or B, ~28 s)

> "Anchor will always be free for families. Instead of selling it, we distribute it through the organisations
> families already turn to: Alzheimer societies, dementia networks and research centres like the ones you see here.
> We've already started reaching out to Alzheimer associations in Munich."
>
> "Three things make it safe to hand out: it runs 100% locally, it only remembers faces the family enrolled
> (as numbers, never photos), and every AI suggestion is approved by a caregiver."
>
> "And the browser is only the first client. The intelligence is a local engine with an open API.
> Next it runs on a phone, then on smart glasses, so the person gets the same quiet help
> at the kitchen table, not only on a video call. Same models, same API."

## Slide 5: Close (~12 s)

> **B:** "Memory fades, but connection doesn't have to. We're Jafar and Timur, and this is Anchor.
> Scan the code to see it, and thank you."

---

## Wording rules (from the research brief)
- **The engine is the product; the Chrome extension is the demo client.**
- Say "same models, same API", not "same code" (a phone port re-implements the runtime).
- **No clinical claims:** it's an assistive communication and caregiver-support tool, not a medical device or treatment.
- Be honest about "offline": all AI runs locally, but the Meet call itself of course uses the internet.
- Only real numbers: no invented outreach counts, users or latencies.
- Partners/logos: "organisations we are reaching out to", never "partners" or "endorsed by".

## Short Q&A prep
- **Privacy?** Frames and audio stay in RAM and are discarded. Enrolment photos become 512-number face embeddings and the photo is deleted. Unknown faces are never logged. The transcript is wiped after the post-call summary.
- **What if it shows the wrong name?** Never-guess rule: the best match must clear a similarity threshold *and* beat the second-best person by a margin; otherwise nothing is shown.
- **Why does the caregiver set it up?** The person with dementia shouldn't have to do anything. Relatives enrol faces, add facts and approve suggestions.
- **Which models?** InsightFace (`buffalo_sc`) for faces, NVIDIA Parakeet (local speech recognition, CPU), a local Ollama model for post-call suggestions. Small enough to aim for phones.
- **Licences, if it's free for charities?** The InsightFace model packs are non-commercial research only. The engine doesn't depend on one model, and charity distribution would use licensed or retrained models (roadmap item).
- **Why not an existing app?** Life-story apps (e.g. Alzheimer Nederland's *"Dat ben ik"*) are passive, digital photo frames give no context once the call starts, and cloud AI prototypes send biometric data off the device. Anchor works *during* the conversation, locally, in the tools families already use.
- **Business model?** Non-profit: free for families, funded through foundations and charity partners.

---

## What we are still missing
**Deck**
1. **No demo slide.** Right now nothing shows the product working; the HUD screenshot slide is hidden. Strongly suggest either a live-demo cue slide after slide 2, or un-hiding slide 3 as a "how it looks" slide while talking through the demo.
2. **No caregiver side.** The dashboard (enrolment, approval queue, Memory Graph, calendar) never appears. One screenshot would back up the "caregiver-approved" claim.
3. **No "how it works" or privacy visual.** The strongest differentiators (local, never-guess, embeddings only, approval) are only three pills on slide 4.
4. **Demo fallback** (#19): backup screenshots per demo step and/or the recorded video (#16, still open), tested with Wi-Fi off.
5. **QR code:** check with two phones that `QR.jpeg` opens https://cme-showcase.pages.dev.
6. **PDF export** of the deck for the presentation laptop (#19).

**Pitch**
1. **IMC judging criteria** were never collected (#18). Ask at the booth and adjust the emphasis.
2. **Speaker A's story:** fill it in, get consent, time it (≤ 30 s).
3. **Real numbers:** CPU latency for the demo (from the telemetry drawer) and the final outreach counts (#17: 10 messages sent, replies pending).
4. **The ask is vague.** Decide what we want from the jury and IMC: e.g. an introduction to the IMC Foundation / Make Your Mark, or pilot partners.
5. **Two timed rehearsals** (#18), plus one on the real projector, audio and Meet account.
