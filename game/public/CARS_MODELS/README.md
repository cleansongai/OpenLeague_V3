# CARS_MODELS — drop in your own car bodies

One model per chassis, optional. If this folder has nothing for a chassis, the
game uses its built-in procedural car.

## How to add a model

1. In the game: **GARAGE → MODEL LAB**, import your model (`.glb`/`.gltf`/`.obj`),
   fit it to the hitbox ghost, hit **EXPORT**.
2. It downloads two files: `<chassis>.glb` and `manifest.json`.
3. Put both into this folder (`game/public/CARS_MODELS/`), replacing the old
   manifest if asked.
4. Rebuild / relaunch the game.

## Manifest format

```json
{
  "models": [
    { "preset": "octane", "file": "octane.glb",
      "scale": 1, "offset": [0, 0, 0], "rotation": [0, 0, 0],
      "hideWheels": false }
  ],
  "wheels": [
    { "preset": "octane", "file": "octane_wheel.glb",
      "scale": 1, "offset": [0, 0, 0], "rotation": [0, 0, 0] }
  ]
}
```

- `preset` — one of `octane`, `dominus`, `plank`, `breakout`, `hybrid`, `merc`
- `file`  — the GLB in this folder
- `scale` / `offset` / `rotation` — fine-tuning applied on top of the model
- `hideWheels` — set `true` if your model includes its own wheels

Model space matches the game car: **+Z = nose, +Y = up**, origin at the axle
center. Wheel models: origin at the hub center, **+X = axle (outward)**.
Use **MODEL LAB → WHEEL** to fit a wheel and export `manifest.json`
automatically. The hitbox is never affected by models.
