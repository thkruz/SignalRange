# Working in a 3D place

This folder lets the player point at things in a 3D scene and use them. It knows no equipment. A place lists its parts, and
each action is a function that changes the simulation.

The player gets, without further work:

- a line around the part under the pointer or the keyboard, and a tag with its name and state
- a click: walk to the part, then look closely, then do its main action
- a menu on right click, the Menu key, Shift+F10 or a long press
- a close look with a panel for the state, the actions and "Step back" (Escape does the same)

## Add a pickable part

A place is an object with `spots` (from the site layout) and `parts()`. `parts()` is called again after every action.

```ts
const place: Place = {
  spots: layout.spots,
  parts: () => [{ id: 'acu-1', name: 'Antenna control unit', object: models.get('acu-1'), spot: 'rack-front' }],
};
new PlaceView(element, stage, place);
```

Say what is clicked in one of these ways:

| The part is | Write |
| --- | --- |
| an object or group of its own | `object: group` |
| one copy of an instanced mesh | `object: { mesh, copy: 12 }` |
| a piece of a merged mesh, or too small to hit | `hit: { geometry, on: group }`. The shape is not drawn. |
| a cable | add `reach: 'cable'`: it can be clicked a few pixels beside the line |
| a plug | add `reach: 'plug'` and `over: ['the device', 'the cable']` |

With both `object` and `hit`, the object lights up and both can be clicked. With only `hit`, the shape itself lights up, so
make it follow the thing closely.

`spot` is where the player has to stand to use the part. From elsewhere, a click walks there. A layout spot that names the
part in `part` does the same.

## Add an action

```ts
actions: () => [{
  id: 'override',
  label: acu.localOverride ? 'Switch override off' : 'Switch override on',
  run: () => acu.setLocalOverride(!acu.localOverride),
}],
state: () => (acu.localOverride ? 'Override on' : 'Override off'),
```

- The first action is what a plain click does. Set `primary: true` on another one to change that.
- `more: true` puts an action under "More". `confirm: '...'` asks first, and then a plain click opens the menu.
- `actions` and `state` are functions, so they always say what is true now. Offer only what is possible.
- When something changes without the player, call `view.refresh()`.

## Add a close-up

```ts
closeup: { size: 0.4, dir: [0, 0.2, 1] },
```

`size` is how many meters fit in the height of the picture. `dir` points from the part to the eye. Set `at` to look at
another point than the middle of the part. A clock with only `state` and `closeup` can be read and nothing else.

## Connect a scene

The scene implements `StageScene` (`stage.ts`). `RoomPicking` does the picking part of it:

```ts
const picking = new RoomPicking(scene, camera, place.parts());
composer.addPass(picking.pass); // after what draws the scene
```

Pass `look`, `areas`, `pointsOf` and `highlight` on to it, and call `picking.follow()` before every drawing. When objects
moved, call `picking.again()` and return `'things'` from `setState`. When parts were added or removed, call `setParts`.
In `resize`, set the size of the renderer and of the composer: the composer does not size the canvas.
`new SceneStage({ open })` then shows the scene.

`test/site3d/example-place.ts` is a complete small place.

## Files

| File | Does |
| --- | --- |
| `place.ts` | what a place writes, and what a click and the menu offer |
| `place-view.ts`, `place.css` | the overlay, tag and panel |
| `room-picking.ts` | parts of a room for the picker and the outline |
| `stage.ts`, `camera.ts`, `drag.ts` | the shared picture, walking, looking around |
| `picker.ts`, `pick-areas.ts` | what is in front at every pixel, as clickable outlines |
| `outline.ts` | the line around the part |
| `placement.ts`, `projection.ts`, `overlay-svg.ts` | where parts are on screen |
| `bind.ts`, `menu.ts` | pointer, keyboard and the menu |

Campaign 6 uses all of this except `place.ts`, `place-view.ts` and `room-picking.ts`. Its site view and its close-ups with
face plates have markup of their own, and its plugs and cords need the rules in
`src/campaigns/frontline/site3d/pick-rules.ts`.
