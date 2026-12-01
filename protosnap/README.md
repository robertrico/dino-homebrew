# ProtoSnap

A 3D layout bench for the DINO Proto perfboard card. Open a KiCad netlist, see the real card
and a shelf of the circuit's parts, drag chips onto the holes where they snap, route 30 AWG and
26 AWG wires and bare jumpers on the front and the back, and have the tool say what is still
unwired and what is wrong, before any solder. Design:
`docs/superpowers/specs/2026-11-29-proto-layout-design.md`, plan:
`docs/superpowers/plans/2026-11-29-proto-layout.md`.

## Run it

    make protosnap                              # serves peripherals/dino_proto_io on http://127.0.0.1:8765/
    make protosnap PROTOSNAP_GUEST=peripherals/dino_proto_io  # any KiCad project directory with a schematic

Draw the guest circuit in `peripherals/dino_proto_io/` (KiCad), or open any other project with **Open...** in the header. Its `PROTO1` symbol is the card's own
pads: pin number = pad id (`J6.2`), pin name = the card's net on it. Connect the guest chips to
those pins (`J2` is the raw edge, the buffered pads are a helper, the rails are unit 4). Reload
the page to pick up a changed netlist. The layout is saved next to the project as `layout.json`.

`python3 docs/notes/proto_card_gen.py --interface` rewrites the interface library
(`peripherals/dino_proto_interface/`) from the board; it never touches the board or an existing schematic.

## Keys

| key | does |
|---|---|
| drag a part card | place it; `R` turns it while dragging |
| drag a placed part | move it |
| `W` / `J` / `V` | wire tool / jumper tool / select |
| click, click, double click | route a wire; a pin on the same net ends it by itself |
| `Tab` | flip the bend of the next leg (wire) or the jumper's L |
| `Backspace` | take back the last wire point |
| `F` | turn the card over (Front / Back) |
| `1` `2` `3` | camera: top, angled, close-up |
| `R` / `Delete` | turn / remove the selected part; remove the selected wire or jumper |
| `Esc` | cancel what you are doing |
| `Cmd+Z` / `Shift+Cmd+Z` | undo / redo |
| wheel, drag, right-drag | zoom, pan, orbit |

## Rules it enforces

- A pin must land in a hole; a part cannot sit on the card's own parts or on another part.
- A wire is a path along rows and columns only, soldered at its two ends; it changes face only
  through a hole. One wire may cross at most 3 others.
- A jumper is straight or one L, never diagonal, at most 4 holes of reach.
- Connectivity is computed from what is placed, never from what was meant: a pin in the wrong
  rail, two nets joined, two pins in one hole and a wire ending in an empty hole are all named.

## Layout of this directory

| path | what |
|---|---|
| `src/holes.js footprints.js placement.js snap.js` | holes, pad geometry, can-it-sit-here, snapping |
| `src/wires.js routing.js` | wires, jumpers, crossings, the click-to-point router |
| `src/connectivity.js ratsnest.js checks.js` | physical nets, the objectives, the named checks |
| `src/store.js` | state, undo/redo, saving, loading against a changed netlist |
| `src/scene.js parts3d.js wires3d.js` | three.js: card, parts, wires |
| `src/main.js ui.js` | the page |
| `assets/` | board model, textures, part STLs (`docs/notes/protosnap_models_gen.py`), shelf thumbnails (`node tools/render_thumbs.mjs`, from the same part factory) |
| `vendor/three/` | three.js 0.187.0, the modules used (`VERSION.txt`) |
| `test/unit/` | `node --test`, DOM-free logic |
| `test/e2e/` | Playwright against the real page and server |
| `test/fixtures/project.json` | the serial card built on the proto card, from `make protosnap-fixture` |

## Tests

    make protosnap-test      # pytest, node unit tests, Playwright e2e

E2E serves the committed fixture with the Python standard library, so it needs only Node and
Chrome. It drives the installed Chrome (there is no CI here; `CI=1` makes it use Playwright's
Chromium). Add `?lowfx=1` to the page URL for flat lighting without shadows (the tests do).

## Not in v1

Parts on the back face, a black solder mask, a netlist drop zone (the server reads the netlist),
wire-order and routing suggestions.
