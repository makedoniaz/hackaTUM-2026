# Anchor: 3-minute pitch

**One line:** Anchor quietly tells someone with Alzheimer's who is on the call and what matters to them.
It runs fully on the device, only knows what the family approved, and is free for families through charities.

**Story arc:** a personal moment → millions of families → IMC already gives to this cause → *we built this* (demo) →
the family side → why it's safe → how it reaches families → close.

Deck: `showcase/pitch.html`. Open it from disk in Chrome and press F11. Arrows or clicker move on, `M` toggles sound, `R` replays the wheel.
Track: IMC **IM-CHANGE**. Sources: `pitch/research.md`.
**Speakers:** A = story and scale (2–3). B = opener, IMC and demo (1, 4–7). Slides 8–11: split.

**Before the pitch:** copy `recognition.mp4`, `important_people.mp4`, `facts.mp4` and `tree.mp4` into `showcase/assets/videos/`
(they are not in git). Play the deck once on the real projector **with sound**. Check that the QR code opens the site.

## Script (target 3:00)

| Time | Slide | Who | Say |
|---|---|---|---|
| 0:00 | 1 · Wheel → "This is Anchor" | B | *Silent until it lands.* "Maria. Thomas. Lukas. For most of us, just names. For someone with Alzheimer's, knowing *who* is calling can be the hardest part. This is Anchor." |
| 0:12 | 2 · Memory fades. Connection shouldn't. | A | Personal story, **max 25 s**: one call, one moment. It's spoken only, nothing personal on the slide, and only with the family's consent. End with: "*Who is this? When did we last talk? What's new in their life?* Every call depends on these three questions." |
| 0:45 | 3 · Not one family. Millions. | A | "About 57 million people live with dementia, 1.8 million in Germany, and a new case every three seconds. When calls get confusing, people stop calling." |
| 0:57 | 4 · Turning giving into daily dignity | B | "Through *Make Your Mark*, the IMC Charitable Foundation has already supported Alzheimer Nederland. So, for IMC's challenge, **we built this.**" → *pause, next* |
| 1:10 | 5 · Incoming call → demo | B | *(black screen, next: ringtone)* "Imagine you're Jafar's grandmother. Your grandson is calling." *Click Accept, stay quiet for 13 s.* Next: "Anchor **recognises family and friends** and **reminds her what's important**." |
| 1:35 | 6 · Talk about someone. See who they are. | B | *Quiet for the 15 s video.* "When a name like Laura comes up, Anchor shows who she is and her photos. Now grandma can join in." |
| 1:55 | 7 · The little things, remembered. | B | *Quiet for the 14 s video.* "Same for topics: football comes up, so grandma can ask: *How's the leg?*" |
| 2:12 | 8 · A second brain, grown by family. | A/B | "On the family side, everything lives in one memory graph. Relatives add people and facts. After each call a local AI suggests new facts, and a relative approves them." |
| 2:27 | 9 · Private by design. Glasses next. | A/B | "Every model runs on the device: no cloud, no face photos kept. If Anchor isn't sure, it shows nothing. The browser is only the first client: next come phones and smart glasses. Same models, same API." |
| 2:42 | 10 · Free for every family. Built for charities. | A/B | "Anchor is free for families. We bring it to them through the Alzheimer societies they already trust, and we've started reaching out in Munich." |
| 2:52 | 11 · Thank you + QR | both | "Memory fades, but connection doesn't have to. We're Jafar and Timur, and this is Anchor. Thank you." |

**Slide 5 clicks:** black → *next* = ringtone and call → *Accept* = video → *next* (even mid-video) = video moves right and the text appears → *next* = slide 6.
Slides 6 and 7 start their videos by themselves; *next* works mid-video.

## Wording rules
- **Never say** "partner", "endorsed" or "with IMC". Say "IMC's Foundation **has supported**…" and "for IMC's challenge". No amounts.
- **No clinical claims:** it's an assistive communication tool, not a medical device.
- **Facts are approved by family.** Never say Anchor adds facts by itself.
- **Offline, honestly:** all AI runs locally, but the call itself uses the internet.
- **Say "about"** for every figure. Only real numbers: no invented users, outreach counts or latencies.
- **The engine is the product;** the Chrome extension is the demo client.

## Q&A
- **Privacy?** Frames and audio stay in RAM only. Face photos become embeddings and are deleted. Unknown faces are never logged. The transcript is wiped after the summary.
- **Wrong name?** It only shows a name when the match clears a threshold *and* clearly beats the second-best person. Otherwise it shows nothing.
- **Who sets it up?** The family. The person with dementia doesn't have to do anything.
- **Models?** InsightFace for faces, NVIDIA Parakeet for speech (CPU) and a local Ollama model for suggestions.
- **Licences?** The InsightFace packs are non-commercial only. Charity distribution would use licensed or retrained models.
- **Why not existing apps?** They're passive (life-story apps, photo frames) or send biometric data to the cloud. Anchor helps *during* the call, locally.
- **Business model?** Non-profit, funded through foundations and charity partners.

## Still open
1. A's story: write it, get consent, keep it ≤ 25 s.
2. The ask: what do we want from IMC and the jury (e.g. an intro to the IMC Foundation, or pilot partners)?
3. Two timed rehearsals, one of them on the real projector and speakers.
