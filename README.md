# Pandora

An overseer-style colony sim set on a living alien world. RimWorld-style art and Songs of Syx-style scale, built for the iPhone as an installable web app.

**Play:** https://spagz11.github.io/Pandora/

## Install on iPhone

1. Open the link above in **Safari**.
2. Tap **Share**, then **Add to Home Screen**.
3. Launch it from the home screen. It runs full-screen, works offline and saves on the phone.

## How to play

You're the overseer. You don't steer individual colonists; you plan, set jobs, and they get on with it.

- **Drag** to pan, **pinch** to zoom, **tap** to inspect, **double-tap** a colonist to follow them.
- **Build:** pick a structure, drag the map so the ghost sits where you want it, then tap **Place**. Trees in the way are cleared first.
- **Clear jungle:** drag a finger across trees to mark them for cutting (two fingers to pan). Each tree gives 5 timber.
- **Jobs:** set how many people work hydroponics, the workshop, construction and forestry. The best-suited colonists fill the slots automatically.
- **Survive:** the air is unbreathable. Colonists wear exopacks outside and swap filters at the landing pad or a supply depot. Keep the scrubbers powered, grow food, make filters, and build beds for everyone.
- A supply shuttle arrives every 15 days with steel, food, filters and new colonists if you have spare beds.
- A day lasts about 30 minutes at 1× (15 at 2×, 10 at 3×). The game autosaves each morning and whenever you leave the app.

## Expeditions (Phase 2: First expeditions)

- Departments and colonists **request missions**: sample runs, scouting into the fog of war, and salvage at wrecks you've discovered. A badge on **Missions** shows waiting requests; the game pauses while you review one.
- **Approve, modify or deny.** Pick who goes (2 to 6 people) and who leads, whether they fly in the Samson or hike, and the rules of engagement (avoid contact, defend only, weapons free). The quartermaster packs filters and rations.
- Watch it happen: the Samson flies out, drops the team at the landing zone and returns to base. Status bubbles and radio chatter report progress, threats and discoveries.
- **The leader decides when to turn back.** A threat level builds from tracks, weather, night and predators. Brave leaders push on; cautious ones call the dustoff early. You can **Recall** a team while you have radio contact.
- **Radio range:** the helipad mast reaches 45 tiles. Beyond that, teams go silent until they come back into range. Build **radio relays** to extend coverage.
- **Thanators** stalk field teams. Your people shoot back based on skill and orders; injuries and deaths are permanent.
- Samples are sold to the Company on the next supply shuttle (3 steel each). Salvage brings back steel.

## Development

```bash
npm install
npm run dev      # local dev server (open on your phone via your computer's LAN address)
npm run build    # type-check and build to dist/
```

Pushing to `main` builds and deploys to GitHub Pages via `.github/workflows/deploy.yml`.

### Layout

- `src/game/`: simulation, with no rendering (world generation, colonists, jobs, power and air, saves). Setting names live in `flavor.ts` so the world can be re-skinned.
- `src/render/`: PixiJS renderer, procedural art, touch input.
- `src/ui/`: the HTML HUD.
