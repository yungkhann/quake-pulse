# Quake Pulse: design

Date: 2026-12-17. Status: draft, waiting for approval.

Calls I made that the owner has not confirmed yet are marked **[my call]**. Everything else was decided in the conversation.

## 1. What it is and why

Quake Pulse is a live globe of every earthquake USGS reported in the last 24 hours. Each new quake sends a shockwave across a particle globe. At the quake, a spike rises, sized by magnitude.

The project is a portfolio piece first, so design matters more than anything else. It should still be easy to watch for an hour, like an ambient screen. It must stay honest: every mark on screen comes from a real USGS report.

**It succeeds if:**
- the first 10 seconds make someone stop and watch;
- someone can leave it open for an hour and it stays calm, readable and correct;
- the shockwave and spike moment reads clearly on a laptop and on a phone.

**Goals**
- A cinematic, dark globe that is clearly made for this subject, not a generic data dashboard.
- Real data only, shown with its source and freshness.
- 60 fps on a recent laptop. Smooth on a mid-range phone.
- Fully static: free hosting, no backend.

**Non-goals for v1**
- Filters, search, history beyond 24 hours, other feeds or other event types.
- Accounts, settings beyond sound, sharing features.
- Real seismograms or real wave propagation.

**Anti-goals: these would be a failure even if everything works**
- Anything that could be mistaken for a warning or an alert. It is not an early warning system, and the page says so.
- Invented, smoothed or filler data, for example a fake quake to keep the screen busy, or a demo mode shown as live.
- Dashboard look: card grids, glassmorphism, purple gradients, many competing widgets.
- Motion so busy that someone can't leave it running.

## 2. Hard constraints (from the owner)

- **Zero cost:** no AI APIs, no local models, no paid services, no API keys, no backend.
- Runs in the browser from a free static host (Cloudflare Pages). **Ask the owner before any deploy.**
- **Never invent data. Never fake live data.**
- Project folder `~/Desktop/dev/quake-pulse`. Local git commits only. Never push.
- Respect reduced motion. Work on phones. Aim for 60 fps.
- Test-first for logic. Check the result in a real browser with screenshots and critique it harshly. One review at the end.
- Stack: Vite, TypeScript, no UI framework, three.js for the globe, HTML for all text. Vitest for unit tests, Playwright for browser tests.
- Fonts and map shapes are bundled locally with their open licences. No runtime CDN.

## 3. Approaches considered

Three throwaway prototypes were built from the same real feed (`prototypes/`, kept in git for reference):

| | Idea | Strength | Weakness |
|---|---|---|---|
| **A. Particle globe** | 180k bone particles form the land. A shockwave travels across the whole sphere, and a spike rises at the quake. | The signature moment lands. You see where things happen. | Particle globes are a familiar trope. The wave reads as haze over oceans. Small on phones. |
| B. Ridgelines | The last 24 h as 96 stacked waves in perspective, by longitude. | The most elegant. | No geography. Activity bunches up. Narrow on phones. |
| C. Seismograph drum | A full-screen helicorder drum that a pen writes on. | The most original and instrument-like. | No sense of place. Dead area at the top. Busy amber noise. |

**The owner picked A.** Its weaknesses are fixed in section 6.

**[my call] Carry over from C:** the trace strip under the globe borrows C's look of a pen writing on paper: a hairline ruling, a visible pen tip, marks that scroll off to the left. I'm not carrying over anything from B.

## 4. Data

**Source.** `https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson`. It is fetched directly from the browser (USGS sends CORS `*` and `cache-control: max-age=60`).

**Polling**
- Check at most once every 60 s.
- When the tab becomes visible again, check right away if 60 s or more have passed since the last check.
- On failure, keep retrying every 60 s. Never retry faster.

**What counts**
- Only `properties.type === "earthquake"`. Explosions, quarry blasts and others are dropped.
- Events with no magnitude are dropped, because the visual needs one. **[my call]**

**Fields used**
- `id`
- `properties`: `mag`, `magType`, `place`, `time`, `updated`, `url`
- `geometry.coordinates` as `[lon, lat, depth km]`
- `metadata.generated`

**Diffing each poll against what is already known**
- **New id:** an arrival.
- **Known id with a changed `mag` or `updated`:** a correction. Its spike height, colour, list row and card update quietly, with no ripple or sound.
- **Known id missing from the new feed:** it is removed quietly, whether it aged out of the 24 h window or USGS deleted it. **[my call]**
- An event older than 24 h before `metadata.generated` is also removed quietly. **[my call]**

**Freshness on screen (UTC)**
- "USGS feed hh:mm:ss UTC" shows `metadata.generated`.
- "Checked hh:mm:ss UTC" shows our last attempt.
- When a check fails, the checked time turns red and "Retrying" appears.
- **[my call]** If `generated` is more than 10 minutes old while our checks are succeeding, the feed time turns red too, with "feed delayed". This tells the owner's viewers that the quiet screen is the feed's fault, not the planet's.
- If the very first load fails, the globe still renders (land and plates), with "Can't reach USGS · retrying" in red where the reading normally sits. No quakes are drawn.

**Prototype bug to fix.** The prototype's backlog flag compared `Date.now()` with a `lastCheck` it had just reset, so it was nearly always false. The real rule: an arrival batch counts as a backlog when the tab was hidden at any point since the previous successful check.

## 5. Choreography (the director)

All timing comes from one tick-driven director, synced to the render loop. It is pure logic with no DOM or WebGL, so it is unit-tested.

### First load: the replay (8 s)

- The UI shows "REPLAY". The past 24 h, from `generated − 24h` to `generated`, plays in real time order, compressed into 8 s.
- At most 10 ripples run at once on desktop, 5 on phones. Quakes over the cap get a quick flash on their spike instead.
- The 5 largest quakes always get a ripple and a trace, even over the cap. They are the only quakes that write a trace during the replay; writing every M2.5+ in 8 s would smear the strip. **[my call]**
- A large replay quake (M5+) turns the globe toward it, with a quick 0.9 s turn.
- The UI then switches to "LIVE". The reading shows the largest quake of the past 24 h.
- With reduced motion, the replay is skipped: every spike appears settled, and the UI starts at LIVE.

### Live

**Arrivals queue and play one at a time, ~2.6 s apart.**

| Arrival | What happens |
|---|---|
| Any new quake | Ripple, spike rises, the reading shows it, a list row is added, and an `aria-live` announcement is made. |
| M2.5 and above | Also writes a trace on the strip. |
| M5 and above | The globe turns to it first (1.4 s), then a heavier, red ripple. The next gap is longer (~4.7 s). |

- New live arrivals jump ahead of any backlog.
- **[my call] Late reports.** USGS sometimes adds an event hours after it happened. An arrival whose event time is more than 30 min before the check that found it settles quietly: spike and list row only, marked "late report", with no ripple, sound, trace or "just reported". A ripple would claim it just happened.
- **[my call]** If one visible poll brings more arrivals than can play before the next poll (more than ~20), the largest play, the rest settle quietly, and the note says "+N more reported".

**After a hidden tab**
- If more than 3 quakes arrived while the tab was hidden, the 3 largest play, oldest first.
- The rest settle quietly, with a "+N while you were away" note.

**[my call] The user's own movement comes first.** If the user is dragging, or touched the globe in the last 6 s, an M5+ turn waits until they let go and that time has passed. The ripple still plays in the meantime.

**[my call] What the reading shows between quakes.** The reading shows the latest arrival for 2 minutes, then goes back to "Largest in the past 24 h".

### Debug

`?debug` adds a small "DEBUG" badge. The D key replays the 6 largest real quakes in the current feed, one per press, through the live path. The reading's kicker says "Debug · replaying a real report". Nothing is generated.

## 6. Visual design

### Art direction (from the owner)

- Dark only. Background `#07080A`.
- Bone `#EDE6D6` particles.
- Magnitude colour runs from amber `#FFB000` to red `#FF3B21`, across M2 to M6.
- Huge condensed type for magnitudes and monospace for data. The prototype used Big Shoulders Display and JetBrains Mono, both under the SIL OFL; keep them.
- None of: purple gradients, glassmorphism, card grids.
- Signature moment: a shockwave ripples across the whole particle globe, and a spike sized by magnitude rises at the quake.
- Grain and vignette, as in prototype A.

### Globe

- Fibonacci-sphere particles. Land is dense and bright, coasts are brighter still, and the ocean is sparse and dim.
- Faint tectonic plate lines that brighten as a wave passes.
- A dark body with a soft limb, so the sphere reads as a solid.

### Fixes to A's weaknesses (acceptance is by screenshot)

1. **The wave must read clearly over the ocean, not as haze.** The front needs a crisp leading edge everywhere on the sphere. Technique is left to the builder, for example denser ocean particles near the front, a thin bright ring, or both.
2. **The spike tag must be readable over any background.** Give it a dark backing behind the text, a leader line to the spike tip, and text at 12 px or larger.
3. **On phones the globe must be big.** It fills the width and the upper ~55% of the screen. The reading sits below it, and the list moves into a sheet (see Layout).
4. **The trace strip gets C's pen-on-paper look** (see section 3).

### Ripple strength

- A ripple's reach and brightness scale with magnitude.
- Small quakes make faint, local ripples ("lighter ink").
- M5+ ripples cross the whole globe and run red.
- The prototype's speed and lifetime are the starting point: the front moves at ~0.62 rad/s and lives ~9 s.

### Status indicator

- No blinking dot. The owner called it AI slop.
- The status shows the phase word (REPLAY or LIVE) followed by a 72 px hairline meter with a 1 px needle.
  - During the replay, the meter fills over the 8 s.
  - Live, it fills toward the next USGS check, once a minute, so it carries real information.
  - It turns red while checks are failing.
- Prototype A already uses this meter.

### Type

- Minimum text size is 11 px everywhere, including text drawn on canvas.
- Magnitudes in the reading use the huge condensed face.

### Labels that keep it honest

Shown on screen, not hidden in an about page:
- The strip is labelled "Not a seismogram · drawn from reported magnitude".
- The footer says "Shockwaves are an illustration".
- The footer says **"Not an early warning system"**.
- The footer credits USGS (linked) and the plate data: Bird (2003), via fraxen/tectonicplates, ODC-By. Land shapes come from Natural Earth (public domain), credited as well.

### Layout

**Desktop and tablet**, from prototype A:
- Brand at the top left. Status at the top right: phase, feed time, checked time.
- The reading at the left, over the globe's left edge.
- The globe takes most of the screen, slightly right of centre.
- "Latest reports" list at the right, 8 rows.
- Trace strip across the bottom, then the footer.

**Phone (≤ 700 px wide)**
- **[my call]** One screen, no page scroll. The globe takes every touch for rotation, with no conflict with scrolling.
- From top to bottom: the globe (about 50% of the height), then the reading, then the strip, then a compact footer. The compact footer has the linked credits on one line and "Not an early warning system" on its own line. It must fit at 320×640.
- On phones the detail card opens as a bottom sheet over the strip and footer, and closes the same way.
- "Latest reports" opens as a bottom sheet from a button. **[my call]**
- Nothing overlaps at 390×844 or 320 wide.

## 7. Interaction

**Globe**
- Drag to rotate, with inertia.
- Slow idle drift (~3°/s) starts 3.5 s after the last input. There is no drift under reduced motion.

**Selecting a quake** opens the detail card. Ways to select:
- click or tap a list row;
- click or tap a spike on the globe (nearest spike within ~16 px). **[my call]**

**Detail card**
- **[my call]** The reading block becomes the card. It shows the magnitude with its type, the full place, depth, the time in UTC and in the viewer's local time, and a link to the USGS event page.
- A close control (and Esc) returns to live.
- While a card is open, new arrivals still ripple and still enter the list, but they don't replace the card.

**Keyboard**
- Tab reaches, in order: sound toggle, list rows, the globe, footer links.
- In the list, ↑/↓ move between rows and Enter selects.
- With the globe focused, arrow keys rotate it.
- Esc closes the card.
- Focus is always visible.

**Sound** (off by default)
- A clearly labelled toggle.
- Each ripple plays a low, short thump synthesised with Web Audio, with no audio files. **[my call]**
- Pitch drops and volume rises with magnitude. M5+ plays a longer rumble.
- Volume is capped. No sound plays during the replay. **[my call]**

**Reduced motion**
- No replay, no ripples, no drift, no animated grain.
- Spikes are static.
- New quakes appear as settled spikes and list rows, and are still announced.

**Screen readers**
- The canvas has a text label.
- New arrivals are announced through a polite live region, at most one announcement every 5 s, batched. **[my call]**

## 8. Performance

- Desktop: 180k particles. Phone: 90k.
- **[my call]** If the median frame time stays above 20 ms for 3 s, halve the particle count once.
- Rendering pauses while the tab is hidden (requestAnimationFrame already does this).
- Spike buffers recycle slots when quakes leave the 24 h window, so memory stays flat over hours.
- Land and plate data are bundled and kept small. Whether the land mask is built at build time or at load is left to the builder.

**Budgets**
- Globe visible within 2 s on a fast connection.
- Total JS + data under ~1.5 MB gzip.

## 9. Testing

**Unit tests (Vitest, written first):**
- Feed parsing and type filtering.
- Diffing: arrivals, corrections and removals.
- The backlog rule.
- Director behaviour:
  - the replay schedule and ripple cap;
  - the top 5 always ripple;
  - M5+ handling;
  - queue order and jumping ahead;
  - the hidden-tab rule;
  - the overflow rule;
  - reduced motion.
- Trace generation is deterministic.
- Magnitude colour mapping.
- Time formatting in UTC and local time.
- The staleness rule.

**Browser tests (Playwright):**
- Network is stubbed with a recorded real USGS response. The fixture is real data, captured once and committed, with its capture date.
- Check the replay → live switch, list selection, the card, the keyboard path, the failure state (stub a 500), reduced motion and the debug path.

**Screenshots:**
- Real browser, at 1440×900, 1024×768, 390×844 and 320×640.
- Critiqued against section 6 before the work is called done.
- One code review at the end.

## 10. Left to the builder

- Module layout and file names.
- Shader details for the ocean wave fix (judged by screenshot).
- Build-time or load-time land mask.
- How fonts are bundled, as long as they are local, subset to Latin and OFL.
- Exact easing and timing values within the ranges above.
