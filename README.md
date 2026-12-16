# NYCWalker Web v2.1 — Endless New York

A web-based first-person walker through an **endless** procedural New York:
avenues and cross streets generate forever in every direction, numbered as
far as you walk (start at W 34th St & 5th Ave — walk north and the street
numbers keep climbing past 100th, 200th…). Blocks are deterministic: leave a
block and come back, it looks exactly the same.

Buildings are real 3D models with embedded textures from the
**New York City Builder Kit by atimearound** (20 street-scale models:
brownstones, brick and art-deco apartments, lofts, glass towers, a bank, a
diner, a civic hall, corner buildings, a ticket booth — modern and old-era
variants). Each model ships LOD0/LOD1/LOD2; the app shows detailed models up
close and lighter ones far away.

## Run it

You need the folder served over http (browsers block model/module loading
from `file://`, so double-clicking `index.html` will not work) plus internet
once for the Three.js library from its CDN.

```bash
cd NYCWalker-Web-v2.1
python3 -m http.server 8000
```

Then open <http://localhost:8000> in your browser and click **Click to walk**.

On macOS, `python3` is included with the developer tools; any other static
server (`npx serve`, VS Code Live Server, …) works too.

## Controls

| Input | Action |
|---|---|
| W A S D / arrows | walk |
| Mouse (pointer lock) | look |
| Shift | run |
| Space | jump |
| F | fly on/off |
| Q / E | down / up while flying |
| Esc | pause / release mouse |
| Touch | left-half joystick to move, drag right half to look, JUMP/FLY buttons |

You walk at 5.5 ft eye height, collide with buildings (slide along walls),
step up curbs onto sidewalks, and share the avenues with simple traffic.
HUD shows the nearest street sign, FPS, distance walked, and a quality
picker (Low/Medium/High changes pixel ratio, view distance, shadows).

## How the endless city works

- Grid: avenues every 112 m, cross streets every 72 m, 90×56 m blocks with
  street walls on all four sides and corner buildings at the corners.
- Each block's buildings are chosen by a seeded hash of its grid coordinate,
  so the city is infinite but stable — no storage, revisits match.
- Only blocks around you exist (5×5 on Medium, 7×7 on High); far blocks are
  recycled as you move. Fog hides the edge.
- Streetlights and trees are instanced; traffic is instanced cars on the
  avenues. One sun + hemisphere light, shadows near the player.

## Files

- `index.html`, `style.css` — page, HUD, loading screen
- `js/main.js` — Three.js scene, streaming, player, traffic
- `js/citygen.js` — pure deterministic city generation (unit-tested)
- `js/models.js` — model catalogue (dimensions/weights)
- `assets/models/*.glb` — the 20 building models used
- `LICENSE.txt`, `THIRD_PARTY_NOTICES.md` — kit licence and notices

## Licence

Assets: New York City Builder Kit by atimearound, royalty-free for use in
games/apps (see `LICENSE.txt`). The assets themselves may not be
redistributed as an asset pack. Third-party CC0 material is listed in
`THIRD_PARTY_NOTICES.md`.

## v2.1 changes
- Crosswalks fixed: zebra bands sit outside the intersection box (merged
  geometry at y=0.02), corners can never overlap or z-fight.
- 1024px street/sidewalk textures: aggregate, cracks, patches, manholes,
  worn paint, concrete slabs; max anisotropy.
- Building hitboxes from each model's actual footprint geometry
  (bay windows, turrets, corner chamfers), slide collision.
- Heavy optimisation: LOD swaps hidden in fog, only near buildings cast
  shadows, pixel-ratio caps, time-sliced chunk builds, instanced props/cars.
- 25 enterable interiors (E at a building front): diner, bodega, subway
  station, museum, penthouse and 20 more; same building = same interior.
- Car AI: lanes both ways, turns, traffic lights, yielding, car-following.
  Detailed procedural cars (taxi/van/truck/SUV), bishop's-crook lampposts.
- Day/night cycle (1 day = 10 min default, adjustable): sun/moon, dawn/dusk
  sky, stars, glowing streetlights + light pools, lit windows, headlights.
  HUD clock; Dawn/Noon/Dusk/Midnight buttons in the pause card.
