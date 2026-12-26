# ShelterSim

ShelterSim predicts how warm a passive-solar shelter stays through a cold Ladakh night, so a design can be checked in
seconds instead of being built and found wrong. It was built for Smart India Hackathon problem statement 26051 (DRDO /
DIHAR Leh).

![ShelterSim Studio: a 3D shelter in Leh, with its design controls on the left and simulated results on the right](docs/screenshot.png)

## Features

- **Live 3D design:** shape a shelter (box, cylinder or dome, one or two storeys), then click a part of the model to
  change it.
- **Fast simulation:** tune materials, windows and orientation, and a simulation reruns as you edit. You get indoor
  vs outdoor temperature, heat-flow pathways, key figures and a plain-language "what happened and why".
- **Any location:** bundled hourly weather (NASA POWER, one real year) for Leh, Kargil, Drass, Nubra and Jaisalmer, or live weather for any
  place from Open-Meteo, falling back to NASA POWER.
- **Accounts and history:** saved designs, saved simulation runs (each keeps a frozen copy of its inputs) and
  side-by-side comparison of 2–4 designs.
- **Documented physics:** every equation the engine uses is listed with its source in [`EQUATIONS.md`](EQUATIONS.md).

## What's in the repo

This is an npm workspaces monorepo.

| Path                 | What it is                                                                                                      |
| -------------------- | --------------------------------------------------------------------------------------------------------------- |
| `apps/studio`        | **ShelterSim Studio**, the main web app: Vite, React 19, Tailwind v4, react-three-fiber, Recharts. Port 5273.   |
| `apps/studio-server` | Studio's API: Fastify 5, MongoDB (Mongoose), JWT cookie auth. Port 4100. Contract: `apps/studio-server/API.md`. |
| `apps/client`        | ShelterSim classic, the original form-based app: Vite, React, Tailwind v4, shadcn/ui. Port 5173.                |
| `apps/server`        | API for the classic app: Fastify. Port 4000. Contract: `apps/server/API.md`, usage guide: `INPUT.md`.           |
| `apps/web`           | The earlier Next.js version, which ran the engine in the browser. Legacy.                                       |
| `packages/engine`    | The thermal engine: a pure TypeScript, time-stepped model of heat flow through the shelter.                     |
| `packages/data`      | Materials, glazing, building presets, locations, bundled weather files and the live-weather pipeline.           |
| `packages/optimise`  | Design sweep: runs many variants of a design through the engine.                                                |

In Studio and classic the browser never runs the physics: only the servers import `@shelter/engine` and
`@shelter/data`, and the clients talk to them over the JSON API.

```
apps/studio  ──/api/*──▶  apps/studio-server  ──▶  packages/engine, packages/data
                                   │
                                   └──▶ MongoDB (users, designs, runs, weather cache)
```

## Run it locally

You need **Node.js 20 or newer** and npm.

```bash
npm run setup   # npm install, then build packages/engine and packages/data
```

### Studio

Studio needs a MongoDB (local `mongod` or a free Atlas cluster) and a JWT secret. Create
`apps/studio-server/.env` (it is gitignored):

```
MONGODB_URI=mongodb://127.0.0.1:27017/sheltersim
JWT_SECRET=<output of: openssl rand -hex 32>
```

```bash
npm run dev:studio   # apps/studio-server on :4100 and apps/studio on :5273
```

Open http://localhost:5273, register, and start a shelter.

### Classic

```bash
npm run dev   # apps/server on :4000 and apps/client on :5173
```

Open http://localhost:5173. Both apps can run at the same time.

## Tests

```bash
npm test                                     # every workspace that has tests
npm test --workspace @shelter/engine         # thermal engine only
npm test --workspace @shelter/studio-server  # Studio API (uses an in-memory MongoDB)
npm run build --workspace @shelter/studio    # Studio type-check and production build
```

There is also a Studio end-to-end flow in `apps/studio/e2e/flow.mjs` (headless Chrome via `playwright-core`, which is
not a repo dependency; point `PLAYWRIGHT_CORE` at an install of it).

## Troubleshooting

| Symptom                                                            | Fix                                                                                        |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Import errors from `@shelter/engine` or `@shelter/data`            | Rebuild them: `npm run build --workspace @shelter/engine --workspace @shelter/data`        |
| Studio server exits: "MONGODB_URI and JWT_SECRET must both be set" | Create `apps/studio-server/.env` as shown above                                            |
| Studio server can't connect to MongoDB                             | Check `mongod` is running, or the Atlas URI and IP allow-list                              |
| Classic client shows "Server offline"                              | Start the server with `npm run dev` from the repo root                                     |
| A port is already in use                                           | Stop the other process, or set `PORT` for the server and change the app's `vite.config.ts` |

## Licence

This repository does not include a licence file yet.
