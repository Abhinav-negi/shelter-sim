# API.md — `apps/studio-server` contract (P1)

Fastify server, port **4100** (env `PORT`), all routes under prefix **`/api`**. This file fixes the
contract every other Studio task (P2, P3, the client) builds against — keep it honest against the
code. `apps/studio-server` is a fresh workspace, independent of `apps/server` (S1, frozen); the two
do not share runtime code, only conventions.

`ShelterDesign` (`src/design/types.ts`) is the one shelter representation. The client imports
**only types** from `@shelter/engine` and from this package's `"types"` field
(`src/design/types.ts`) — never `simulate()`, never `@shelter/data` (uses `node:fs`, not
browser-safe).

## 1. `GET /api/health`

```ts
interface HealthResponse {
  ok: true;
}
```

200, always. No auth, no body required.

## 2. `GET /api/options`

```ts
interface LocationOption {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  elevation: number;
} // m
interface PresetOption {
  id: string;
  name: string;
  description: string;
  locationId: string;
  thicknessM: { wall: number; roof: number; floor: number }; // m, total of the preset's own layer stack
}
interface MaterialOption {
  id: string;
  name: string;
  category: 'structural' | 'insulation' | 'finish' | 'storage';
  conductivity: number;
  defaultThicknessM: number; // m, starting thickness when picked for a surface
  blurb?: string;
} // conductivity W/(m*K)
interface GlazingOption {
  id: string;
  name: string;
  U: number;
  SHGC: number;
  blurb?: string;
} // U: W/(m^2*K)
interface OccupancyPresetOption {
  id: string;
  name: string;
  blurb: string;
}
interface Range {
  min: number;
  max: number;
  step?: number;
}

interface Options {
  locations: LocationOption[]; // @shelter/data TMY_LOCATIONS -- valid `location.id` for kind:'preset'
  presets: PresetOption[]; // @shelter/data PRESETS
  materials: MaterialOption[]; // @shelter/data MATERIALS -- valid materialId for wall/roof/floorConstruction
  glazings: GlazingOption[]; // @shelter/data GLAZING
  occupancyPresets: OccupancyPresetOption[]; // NOT in @shelter/data -- see §6 note 2
  defaults: ShelterDesign; // the traditionalLadakhiByre (Leh) preset, expressed as ShelterDesign
  ranges: {
    azimuthDeg: Range; // -180..180
    lengthM: Range; // 2..30, step 0.5
    widthM: Range; // 2..30, step 0.5
    heightM: Range; // 2..6, step 0.1
    thicknessM: Range; // 0.02..1.0 -- wall/roof/floorConstruction.thicknessM
    windowWwr: Range; // 0..0.9, step 0.05
  };
}
```

## 3. `ShelterDesign`

```ts
type DesignLocation =
  | { kind: 'preset'; id: string } // TMY_LOCATIONS id: 'leh' | 'kargil' | 'drass' | 'nubra' | 'jaisalmer'
  | { kind: 'custom'; name: string; lat: number; lon: number; elevation: number }; // (P3)

interface SurfaceConstruction {
  materialId: string; // @shelter/data MATERIALS id
  thicknessM: number; // 0.02..1.0 -- single layer at EXACTLY this thickness
}

interface ShelterDesign {
  location: DesignLocation;
  date: string; // ISO 'YYYY-MM-DD', reference year 2023 (isoDateToDayOfYear)
  presetId: string; // shelter-type card id, e.g. 'traditionalLadakhiByre'
  lengthM: number; // 2-30 -- S/N wall run for 'box'; DIAMETER for 'cylinder'/'dome' (widthM ignored then)
  widthM: number; // 2-30 -- E/W wall run, 'box' only; ignored for 'cylinder'/'dome'
  heightM: number; // 2-6, PER STOREY; ignored for 'dome' (a hemisphere has no independent height)
  azimuthDeg: number; // -180..180, 0 = long side faces south -> Building.azimuth
  wallConstruction: SurfaceConstruction | null; // null = keep the preset's own (multi-layer) construction
  roofConstruction: SurfaceConstruction | null; // same rule
  floorConstruction: SurfaceConstruction | null; // same rule
  windowWwr: { S: number; E: number; W: number; N: number }; // 0-0.9, window-to-wall-area ratio per orientation (§3a)
  glazingId: string; // @shelter/data GLAZING id
  nightShutters: boolean; // closed 20:00-06:00 when true, adds shutterResistance=0.4 m^2*K/W
  occupancyPresetId: string; // server-side table id -- see §6 note 2
  shape?: 'box' | 'cylinder' | 'dome'; // optional, default 'box' (§3b)
  storeys?: 1 | 2; // optional, default 1 (§3b); 'dome' + storeys 2 is rejected
}
```

`ShelterDesign` is `apps/server`'s `DesignInput` (S1) with: `locationId` replaced by `location`
(preset | custom), `azimuthDeg` added (new -- maps to `Building.azimuth`), the three
`*MaterialId` fields replaced by `SurfaceConstruction | null` (the thickness is now given directly,
not looked up from a category default), and `shape`/`storeys` added (G2, §3b).

`shape`/`storeys` are OPTIONAL, both defaulting when absent, so every design saved before G2 and
every frozen run `inputSnapshot` predating it stays valid with no migration. `/api/options`
`defaults` spells the default out explicitly (`shape:'box', storeys:1`) rather than relying on the
client inferring it.

### 3a. Window-to-wall ratio and the box/cylinder/dome envelope

The engine (`packages/engine/src/types.ts:67`) has no notion of "box" -- `Building.surfaces` is
just a flat list of `Surface{type,area,tilt,azimuth,construction,...}`. `apps/studio-server`'s
`design/assemble.ts` is the ONLY place a shape exists; the frozen `packages/**` is unchanged by G2.

`windowWwr.{S,E,W,N}` names a _quadrant_, not a single wall. `wallsInQuadrant(orientation)`
(`design/assemble.ts`) collects every `wall`-type surface within **±45° of the cardinal azimuth**
(ties at exactly ±45°/±135° go to S/N, never E/W), and the quadrant's WWR ratio is applied to EACH
of those walls' own area -- since every wall in a quadrant gets the same ratio, the window area
sums in proportion to each wall's share of the quadrant's total wall area automatically. A box has
exactly one wall per quadrant, so this is byte-identical to the pre-G2 single-wall rule. A cylinder
or dome can have several walls in one quadrant (their facets fall within ±45° of S/E/W/N too), and
the same WWR is spread across all of them.

### 3b. Shape -> facets (`setShapeFacets`, `cylinderGeometry`, `domeGeometry` in `design/assemble.ts`)

For `shape:'box'` (default), nothing changes: `setSize` is exactly the pre-G2 function (byte-
identical output when `storeys` is also absent/1). For `'cylinder'`/`'dome'`, `setShapeFacets`
replaces `setSize` and generates a facet list, copying the preset's OWN S wall / roof / floor as
TEMPLATES (construction, boundary, `exteriorAbsorptivity`/`exteriorEmissivity`/`interiorEmissivity`)
so that `wallConstruction`/`roofConstruction`/`floorConstruction` overrides -- which replace a
surface TYPE's construction, applied after this step -- still apply uniformly no matter how many
facets exist of that type.

- **Cylinder** (`lengthM` = diameter `D`, radius `r = D/2`): 12 wall facets at azimuth `-150,
-120, ..., 180` (30° apart), each `area = pi*D*h/12` where `h = heightM * storeys`. One roof and
  one floor facet, each `area = pi*r^2`. `building.volume = pi*r^2*h`.
- **Dome** (hemisphere, `lengthM` = diameter; `widthM`/`heightM` ignored; `storeys` must be 1): 3
  equal-HEIGHT elevation bands (each `dz = r/3`) x 12 azimuth sectors (same 30° spacing). Every
  sector's area is `2*pi*r*dz/12` -- the Archimedes "hat-box" identity that a spherical zone's area
  depends only on its height, not its angular span, so all 3 bands have equal facet area despite
  unequal angular width. A band's tilt is `90 - elevationMidDeg`, where `elevationMidDeg` is the
  elevation angle at the band's mid-HEIGHT (`asin(zMid/r)`); tilt >= 60 deg -> `wall` (can host
  windows, uses the wall template); otherwise -> `roof` (uses the roof template). With 3 bands this
  puts the lower two (24 facets) at `wall` and the top cap (12 facets) at `roof`. One floor facet,
  `area = pi*r^2`. `building.volume = (2/3)*pi*r^3`.
- Facet ids are unique per shape (`wallC<k>` for a cylinder wall, `<type>D<band>S<k>` for a dome
  band facet, e.g. `wallD0S3`), so window ids (`<wallId>Window`, unchanged rule) stay unique too.
- Regenerating the facet list clears `windows` (the box template's `windowSouth`-on-`wallSouth`
  etc. would otherwise dangle -- `wallSouth` no longer exists as a surface). This is never
  user-visible: the very next assembly step re-derives every orientation's windows from
  `windowWwr` regardless of shape (§3a).

### 3c. Two storeys -- SINGLE-ZONE approximation

`storeys:2` is honestly a **single-zone approximation**, not a second floor: there is still exactly
one indoor-air node. Both shapes it applies to (box, cylinder; dome is 1-storey only) get:

- Wall area and `building.volume` **doubled** (via `h = heightM * storeys` baked into the same
  area/volume formulas used for storeys 1 -- there is no separate "resize then double" step).
  Roof/floor footprint (`building.floorArea`) is unchanged.
- One `rock` `StorageElement` (`packages/engine/src/types.ts:102`) added, representing the
  intermediate floor slab between the two storeys, coupled only to the single air node (the
  engine's own T-20 storage-node model, `packages/engine/src/solve/assemble.ts`):
  - `materialId`: the CURRENT floor surface's own construction's last (innermost/room-facing)
    layer -- read at this point in `assemble`, i.e. the preset's own floor material, before any
    `floorConstruction` override.
  - `massKg = footprint * 0.15 * density(materialId)` -- `0.15` m is a documented GUESS at a
    nominal intermediate-storey slab thickness (a thin timber deck or rammed-earth floor, not the
    ground floor's own usually-thicker construction); not user-configurable.
  - `conductanceToRoom = 2 * footprint * 8` W/K -- `8` W/(m^2*K) is a documented GUESS at a nominal
    interior convective coefficient, doubled because the single-zone approximation exposes BOTH
    faces of the slab (top and bottom) to the same air node.
  - `kind: 'rock'`, `surfaceAreaToRoom = 2 * footprint`.
    These constants are approximations, not measured values -- exactly the kind of simplification
    the project discloses rather than hides; the UI must label 2 storeys as an approximation.

## 4. `POST /api/simulate/preview`

Body: `ShelterDesign` (§3). Not persisted (P2's `POST /api/designs/:id/simulations` is the
persisted version).

### Server assembly (`src/design/assemble.ts`)

Same nine steps as `apps/server/src/assemble.ts` (`apps/server/API.md` §4), with:

1. Weather + site resolve from `design.location`, not a bare `locationId`. `location.kind==='preset'`
   uses the bundled TMY exactly as before. `location.kind==='custom'` calls an injected
   `weatherFor(location)` hook -- the preview route (`src/app.ts`) resolves it for real (Open-Meteo
   archive falling back to NASA POWER, `normaliseWeather`, Mongo cache; §4's "Custom-location weather"
   subsection) before calling `assemble()`, since the hook itself is synchronous but fetching is not. A
   caller that invokes `assemble()` directly with no `weatherFor` still gets `CUSTOM_LOCATION_UNAVAILABLE`
   (§6, 422) for a custom location -- that path is untouched, just no longer reachable through the route.
2. `building.azimuth = design.azimuthDeg` (new step -- the engine applies the rotation itself,
   `packages/engine/src/solve/assemble.ts:121`; per-surface `azimuth` stays relative to south,
   unrotated).
3. `wallConstruction`/`roofConstruction`/`floorConstruction`, when non-null, become a single
   construction layer at the design's own `thicknessM` (no category-default lookup, unlike
   `apps/server`'s `defaultThicknessM`).
4. `options = { ...DEFAULT_SIM_OPTIONS, simulationDays: 1, skyModel: 'isotropic' }` -- unchanged,
   load-bearing (see `apps/server/API.md` §4 step 9).

### Response 200

```ts
interface PreviewResponse {
  kpis: SimulationKpis; // @shelter/engine
  result: ResultJson; // resultToJson(simulate(request)) -- see apps/server/API.md §4 for the full shape
  weatherProvenance?: WeatherProvenanceSummary; // present iff location.kind === 'custom' (P3)
}

interface WeatherProvenanceSummary {
  source: 'open-meteo' | 'nasa-power';
  year: number; // reference year fetched, 2023 (matches `defaults.date`'s year)
  notes: string[]; // disclosed assumptions: standardMeridian's derivation, groundAlbedo=0.2, plus
  // normaliseWeather's own provenance.notes (gap-fills, derived DNI/DHI/LW_down, pressure) and, on a
  // cache hit, a "served from weatherCache (no network call)" note
}
```

`ResultJson`'s shape (KPI keys, heat-flow pathway keys, units) is identical to `apps/server/API.md`
§4's `ResultJson`/`SimulationKpis` tables -- not repeated here, that file is the source of truth for
the engine-result wire shape shared by both servers.

### Custom-location weather (P3, `src/weather/resolve.ts`)

`location.kind==='custom'` is resolved BEFORE `assemble()` runs (the seam in `design/assemble.ts`,
`WeatherFor`, is synchronous; fetching is not): the preview route calls `resolveCustomWeather(location)`
first, then passes a plain sync closure over its result as `weatherFor`. Steps, for the fixed reference
year **2023** (matches the bundled TMY / `defaults.date`):

1. **Cache read** -- `weatherCache` Mongo model keyed by `{source, lat(2dp), lon(2dp), year}` (mongoose's
   default connection; when nothing is connected, `mongoose.connection.readyState !== 1`, the cache is
   skipped entirely and every call fetches fresh -- P2's DB-less tests and this route both keep working
   with no Mongo running). A hit needs no network call at all.
2. **Fetch** -- Open-Meteo archive (`@shelter/data`'s `openMeteoUrl`/`parseOpenMeteo`, frozen builders),
   with `&timezone=auto` appended by this file (the frozen builder issues no `timezone` param, so the
   response would otherwise be UTC with no offset to read -- `RawWeather.startHour` is documented as a
   _local_ clock hour, so this also fixes correctness, not just the offset). Falls back to NASA POWER
   (`nasaPowerUrl`/`parseNasaPower`) on any Open-Meteo failure (network, non-2xx, parse, or
   `normaliseWeather` validation). If both fail: throws, **no fallback to a preset site** (project rule --
   weather values are never invented).
3. **Normalise** -- `@shelter/data`'s `normaliseWeather` (gap-fill, Erbs DNI/DHI, Swinbank LW_down,
   resample to 3600 s).
4. **Site** -- `groundTempMeanAnnual` = the mean of the normalised year's `T_amb` (K); `standardMeridian`
   = `utc_offset_seconds/3600*15` from Open-Meteo's response root (its own `timezone=auto` field), or, on
   the NASA POWER fallback, the nearest 15° meridian to the longitude (NASA POWER's hourly endpoint
   reports `time_standard: "LST"` -- Local Standard Time for that fixed-width zone, so its meridian is by
   definition the nearest multiple of 15°); `groundAlbedo` = **0.2** (fixed assumption, disclosed in
   `weatherProvenance.notes`, not measured).
5. **Cache write** -- the normalised series + `standardMeridian` (upsert), so the second request for the
   same rounded coordinate/year is a pure cache hit.

`GET fetch` is global (Node 24), injected as `buildApp({ fetchImpl })` for tests -- no install.

## 4b. `GET /api/locations/search?q=` (P3)

Open-Meteo geocoding, no auth. `src/locations/routes.ts` (registered as a Fastify plugin) +
`src/weather/geocode.ts`.

```ts
interface LocationSearchResult {
  name: string;
  country: string;
  admin1?: string;
  lat: number;
  lon: number;
  elevation: number; // m
}
```

200 with `LocationSearchResult[]`, at most 8 (Open-Meteo's own `count` param). A blank/missing `q`
returns `[]` with no upstream call. Upstream failure (network error or non-2xx) → 502
`UPSTREAM_UNAVAILABLE`.

## 5. `src/providers/` — the simulation seam

```ts
interface SimulationProvider {
  id: string;
  run(req: SimulationRequest): Promise<{ kpis: SimulationKpis; result: SimulationResult }>;
}
```

`fastPhysics` (`id: 'fast-physics'`) wraps `@shelter/engine`'s `simulate()`; routes call the
provider, never `simulate` directly. A future ANSYS/high-fidelity provider is a second
implementation of the same interface -- no fake provider exists today.

## 6. Errors

Every response, success or failure, is JSON. Failures are always:

```ts
interface ApiError {
  code: string;
  message: string;
  field?: string;
} // field only on VALIDATION_ERROR
```

| Code                          | HTTP | Source                                                                                                                                                                    |
| ----------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VALIDATION_ERROR`            | 400  | `ShelterDesign` itself malformed (bad type, out-of-range, unknown id) — `field` names the offending dotted key, e.g. `"wallConstruction.thicknessM"`                      |
| `CUSTOM_LOCATION_UNAVAILABLE` | 422  | `location.kind==='custom'` and no `weatherFor` hook is wired up (dead in practice since P3; kept for a caller that constructs `assemble()` directly with no `weatherFor`) |
| `UPSTREAM_UNAVAILABLE`        | 502  | `GET /api/locations/search` or custom-location weather fetch: Open-Meteo (and, for weather, NASA POWER too) unreachable/non-2xx (P3)                                      |
| `INVALID_INPUT`               | 400  | engine: assembled `SimulationRequest` invalid                                                                                                                             |
| `GEOMETRY_INCONSISTENT`       | 400  | engine                                                                                                                                                                    |
| `WEATHER_INVALID`             | 422  | engine                                                                                                                                                                    |
| `UNKNOWN_MATERIAL`            | 422  | engine                                                                                                                                                                    |
| `UNKNOWN_GLAZING`             | 422  | engine                                                                                                                                                                    |
| `DATA_SCHEMA_MISMATCH`        | 422  | engine                                                                                                                                                                    |
| `SOLVER_DIVERGED`             | 500  | engine                                                                                                                                                                    |
| `SINGULAR_MATRIX`             | 500  | engine                                                                                                                                                                    |
| `PAYLOAD_TOO_LARGE`           | 413  | body over 5 MB                                                                                                                                                            |
| `INTERNAL_ERROR`              | 500  | anything unexpected                                                                                                                                                       |
| `UNAUTHENTICATED`             | 401  | (P2) missing/invalid/expired auth cookie on a protected route                                                                                                             |
| `EMAIL_TAKEN`                 | 409  | (P2) `POST /api/auth/register` with an email already in use                                                                                                               |
| `INVALID_CREDENTIALS`         | 401  | (P2) `POST /api/auth/login` with a wrong password OR an unknown email — same message either way                                                                           |
| `NOT_FOUND`                   | 404  | (P2) a design/simulation id that doesn't exist, or belongs to another user (ownership misses are 404, never 403)                                                          |

`STATUS_BY_CODE` for the engine codes is reused verbatim from `apps/server/src/app.ts`.

**Notes**

1. CORS: every response carries `Access-Control-Allow-Origin: *`, `-Methods: GET,POST,OPTIONS`,
   `-Headers: Content-Type`; `OPTIONS /api/*` returns 204 (ported from `apps/server`).
2. `occupancyPresets` has no `@shelter/data` export -- `src/design/assemble.ts` reproduces the same
   hand-copied table as `apps/server/src/assemble.ts` (ids `familyLivestock`, `barrackPersonnel`,
   `smallHousehold`, `heatedOffice`).

## 7. Auth (P2)

Email+password. Passwords are hashed with `crypto.scrypt` and a random per-user salt
(`src/auth/password.ts`; stored as `"<saltHex>:<hashHex>"`, never returned). `@fastify/jwt` +
`@fastify/cookie` issue a 7-day JWT in a cookie named `token` — httpOnly, `SameSite=Lax`, `Secure`
only when `NODE_ENV=production`. Every route below reuses this same cookie via
`request.jwtVerify()` (`src/auth/authenticate.ts`); a missing/invalid cookie is `UNAUTHENTICATED`
(§6).

```ts
interface PublicUser {
  id: string;
  email: string;
  name: string;
} // never passwordHash
```

| Route                     | Auth | Body                                    | 200/201                                                                                                                                |
| ------------------------- | ---- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/auth/register` | –    | `{email, password (min 8 chars), name}` | 201 `{user: PublicUser}`, sets the cookie. Duplicate email → 409 `EMAIL_TAKEN`.                                                        |
| `POST /api/auth/login`    | –    | `{email, password}`                     | 200 `{user: PublicUser}`, sets the cookie. Wrong password or unknown email → 401 `INVALID_CREDENTIALS` (identical message either way). |
| `POST /api/auth/logout`   | –    | –                                       | 200 `{ok: true}`, clears the cookie.                                                                                                   |
| `GET /api/auth/me`        | ✓    | –                                       | 200 `{user: PublicUser}`. No/invalid cookie → 401 `UNAUTHENTICATED`.                                                                   |

## 8. Designs (P2)

`design` is a whole `ShelterDesign` (§3), validated with the **same** ajv schema as
`POST /api/simulate/preview` (`shelterDesignSchema()`, exported from `src/app.ts` for this reuse).
All routes require auth; a design id that doesn't exist or belongs to another user is 404
`NOT_FOUND` (never 403), for every route below.

```ts
interface DesignSummary {
  id: string;
  name: string;
  design: ShelterDesign;
  ansysStartedAt: string | null; // ISO; set by POST .../ansys, cleared by DELETE
  createdAt: string; // ISO
  updatedAt: string; // ISO
}
```

| Route                           | Body                                                      | 200/201                                                                                                                            |
| ------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/designs`             | `{name, design}`                                          | 201 `DesignSummary`                                                                                                                |
| `GET /api/designs`              | –                                                         | 200 `DesignSummary[]`, newest (`updatedAt`) first                                                                                  |
| `GET /api/designs/:id`          | –                                                         | 200 `DesignSummary`                                                                                                                |
| `PUT /api/designs/:id`          | `{name, design}` (whole replacement, same schema as POST) | 200 `DesignSummary` (`ansysStartedAt` unchanged)                                                                                   |
| `DELETE /api/designs/:id`       | –                                                         | 204, empty body                                                                                                                    |
| `POST /api/designs/:id/ansys`   | –                                                         | 200 `DesignSummary`. Placeholder "run on ANSYS": idempotent — a design that's already running keeps its original `ansysStartedAt`. |
| `DELETE /api/designs/:id/ansys` | –                                                         | 200 `DesignSummary`, `ansysStartedAt` back to `null`.                                                                              |

## 9. Simulations (P2)

`POST .../simulations` runs the design's **current** state through `fastPhysics`
(§5) and freezes it: `inputSnapshot` is a deep copy (`structuredClone`) of the design at that
moment, so editing the design afterward never changes a past simulation's stored snapshot,
`kpis`, or `result`.

```ts
interface SimulationSummary {
  id: string;
  designId: string;
  provider: string; // 'fast-physics'
  engineVersion: string; // packages/engine/package.json's version at run time
  requestHash: string; // canonicalRequestHash(assembled request)
  inputSnapshot: ShelterDesign; // frozen deep copy
  weatherProvenance?: { source: string; year: number; notes: string[] }; // custom locations only, same as preview
  kpis: SimulationKpis;
  createdAt: string; // ISO
}
interface SimulationFull extends SimulationSummary {
  result: unknown; // resultToJson(SimulationResult), same shape as §4's PreviewResponse.result
}
```

| Route                               | Auth    | 200/201                                                                                                |
| ----------------------------------- | ------- | ------------------------------------------------------------------------------------------------------ |
| `POST /api/designs/:id/simulations` | ✓ owner | 201 `SimulationFull`. Design not owned → 404 `NOT_FOUND`; engine/validation failures reuse §6's codes. |
| `GET /api/designs/:id/simulations`  | ✓ owner | 200 `SimulationSummary[]` (no `result`), newest first.                                                 |
| `GET /api/simulations/:id`          | ✓ owner | 200 `SimulationFull` (with `result`). Not owned → 404 `NOT_FOUND`.                                     |

## 10. Environment

`env.ts`'s `MONGODB_URI`/`JWT_SECRET` were optional in P1; `src/index.ts` now requires both and
exits with a clear message if either is missing (§ condition 5, `db.ts` owns the mongoose
connect/disconnect lifecycle; P3's `weatherCache` collection uses the same default connection).
