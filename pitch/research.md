# Pitch & Presentation Research Brief

Reference document for **#18 (Pitch Script & Q&A)** and **#19 (Presentation Slides)** — hackaTUM 2026 (IMC **IM-CHANGE** track: *"Use technology to create positive social impact"*).

---

## 1. Alzheimer's & Dementia Statistics (Verified)

### Global Scale (World Health Organization — WHO Dementia Fact Sheet)
* **57 million** people worldwide are living with dementia (updated WHO baseline; earlier 2021 report cited >55 million).
* **60%–70%** of all dementia cases are caused by **Alzheimer's disease**.
* **~10 million new cases** every year — roughly **1 new case every 3 seconds**.
* Projected to reach **78 million by 2030** and **139 million by 2050** (WHO / Alzheimer's Disease International projections).

### Germany & Europe (Deutsche Alzheimer Gesellschaft — DAlzG & DZNE)
* **~1.8 million** people (~1.78 million) are currently living with dementia in Germany.
* **~2/3** of cases in Germany are Alzheimer's disease.
* **Gender split:** ~1.2 million women vs. ~0.6 million men (driven by higher female life expectancy).
* Projected to grow to **2.3–2.6 million by 2050** in Germany alone.

### Social Isolation, Caregiver Burden & Video-Call Friction
* **Caregiver loneliness:** ~**66%–68%** of dementia caregivers report significant loneliness (IDEAL program / Alzheimer's Society studies; ~44% moderate, ~18% severe loneliness).
* **Video-call exclusion:** ~**28%** of people living with dementia do not use video conferencing at all, compared to only **~3%** of healthy older adults.
* **Low satisfaction / high friction:** Only **~53%** of people with dementia report liking video calls (vs. 67% of healthy controls). Multi-person video calls (e.g., family group Zoom calls) are significantly harder and more disorienting than 1-on-1 calls.
* **Vicious cycle:** Social isolation is an independent risk factor for accelerated cognitive decline (Johns Hopkins National Health and Aging Trends Study), while maintaining regular social connection slows decline.

---

## 2. IMC's Connection to Alzheimer's & Track Alignment

### IMC Charitable Foundation & *Alzheimer Nederland*
* **Direct precedent:** Public Dutch foundation records (*fondseninnederland.nl*) document that the **IMC Charitable Foundation** (associated with IMC Trading's Amsterdam headquarters) has supported **Alzheimer Nederland** through IMC's employee-driven **"Make Your Mark"** giving and matching program, where employees nominate and vote on charities to receive grants.
* **Broader IMC philanthropy:** Alongside flagship education partnerships (*Room to Read*, *Trading/Gaming for Charity*) and APAC global health grants (*Against Malaria Foundation*, *Evidence Action*), *Make Your Mark* empowers IMC employees to direct foundation support to causes that matter personally—including Alzheimer's research and family support.

### How to Frame This in the Pitch (Accurate & Respectful)
* **Do say:** *"We saw that IMC's Charitable Foundation has supported Alzheimer Nederland through Make Your Mark—and our goal is the same: zero-cost distribution through eligible non-profit partners like Deutsche Alzheimer Gesellschaft or Alzheimer Nederland."*
* **Don't overclaim:** Do not claim an official partnership or endorsement; present it as a shared mission and a natural distribution channel for free community deployment.

---

## 3. Competitive Landscape: Why Existing Tools Fall Short

### What Alzheimer's Foundations Currently Offer
| Organization | Initiative / Tool | What It Does | Gap vs. Our Engine |
| :--- | :--- | :--- | :--- |
| **Alzheimer's Association (US)** | *My ALZ Journey* | Static guidance, planning, local resource directory | No live conversational or video-call support |
| **Deutsche Alzheimer Gesellschaft (DE)** | *B-TiP* & regional apps (*App Auguste*, DiGA *memodio*) | Needs-assessment questionnaire, cognitive training, daily structure | Does not assist during live social conversations |
| **Alzheimer Nederland (NL)** | *"Dat ben ik"* (This is me) | Static digital life-story / photo album | Passive; requires manual browsing, no live call awareness |
| **Alzheimer's Society (UK)** | Simplified video-call guides & smart-tech showcases | One-click tablet layouts; tracks emerging smart-glasses concepts | No unified, privacy-first local inference engine |

### Commercial & Prototype Alternatives
* **Timeless** (mobile app): AI face recognition + photo albums + calling, but traps families in a separate walled-garden app ecosystem.
* **ViewClix / Paige Frame / MemoryAid** (dedicated hardware): Solve "how to answer a call" with auto-answer frames/handsets, but cost hundreds of euros and give **zero memory or topic context** once the call starts.
* **Cloud AI prototypes (e.g., *I-Remember*):** Send live camera/audio streams to cloud vision/LLM APIs—creating unacceptable biometric privacy risks under GDPR.

### Our 5 Key Differentiators
1. **100% Local, Zero-Cloud Biometrics (GDPR-ready):** Video frames and audio stay strictly in RAM and are discarded immediately after inference. Enrollment stores **only** 512-d face embeddings (raw photos are deleted). Unrecognized faces are completely ignored—never logged or stored.
2. **Zero New Hardware & Zero App-Switching:** The Chrome MV3 Side Panel overlays existing browser video calls (Google Meet, Zoom Web, Jitsi) that families already use.
3. **Multimodal Context (Vision + Audio), Not Just a Name Tag:** Combines InsightFace recognition with rolling local ASR (`faster-whisper`) and deterministic entity matching to surface *who* is speaking *and* contextual prompts relevant to what is being discussed.
4. **Caregiver-in-the-Loop Anti-Hallucination:** Pure AI assistants risk inventing false facts—dangerous for someone with dementia. Post-call local LLM summaries go into a **pending approval queue** for the caregiver; nothing is ever auto-written into the patient's profile.
5. **Hardware-Agnostic Backend:** Intelligence lives in a decoupled local Python/FastAPI WebSocket server. Today's demo client is a Chrome extension; tomorrow, the **same models and same API** power a smartphone companion or smart glasses.

---

## 4. Presentation & Pitch Playbook

### Narrative Arc (3-Minute Target)
1. **Human Hook (15 s):** A grandmother joins a family Google Meet. She recognizes the warmth, not the name—or loses the thread mid-sentence. Today, 28% of people with dementia drop off video calls altogether, driving isolation for both patients and the 2-in-3 caregivers who already feel lonely.
2. **Live Demo (90 s):** Show the calm, dark-smoked glass HUD quietly surfacing who is on the call and relevant family context—zero clutter, zero popups—plus toggle the collapsible "Under the Hood" telemetry panel to prove 100% local, sub-second CPU inference.
3. **Caregiver Loop (20 s):** Show the Caregiver Dashboard: family enrollment (embeddings only, raw photo deleted) and the post-call approval queue so AI never hallucinates into a patient's memory.
4. **Architecture & Roadmap (45 s):** Local WebSocket engine (InsightFace + `faster-whisper` + local Ollama) decoupled from the thin client -> Chrome extension today, pocket phone / smart glasses tomorrow using the **same models and same API**.
5. **Impact & Close (10 s):** 1.8M people in Germany, 57M globally. Designed for free distribution via non-profit partners (*Deutsche Alzheimer Gesellschaft*, *Alzheimer Nederland*).

### Wording Guardrails (Consistent with #18)
* **Engine = Product; Extension = Demo Client.** Frame the browser extension as Phase 1 of a hardware-agnostic local engine.
* **Say "same models, same API"** (not "same code") when describing the path from Chrome extension -> phone -> smart glasses.
* **No clinical-effectiveness claims.** Present it as an assistive communication & caregiver-support tool, not a medical device or clinical treatment.
* **Be honest about "offline":** Inference is 100% local/offline; the Google Meet video call itself naturally uses the internet.
* **Only cite verified numbers:** If referencing outreach or latency, use only observed counts/measurements.

### High-Impact Slide Hooks
* *"57 million globally. 1.8 million in Germany. 1 new case every 3 seconds."*
* *"28% of people with dementia don't use video calls at all—not because they don't miss family, but because interfaces aren't built for them."*
* *"Zero cloud. Zero stored photos. Zero unapproved AI facts."*
* *"Same local engine. Browser today, smart glasses tomorrow."*
