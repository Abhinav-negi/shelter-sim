// The 3D ShelterViewer (F2). View-only: renders the current ShelterDesign
// truthfully and reacts immediately to design/hour changes. No picking, no
// gizmos, no pointer editing (F2.md condition 3) — orbit/zoom/pan only.
//
// `frameloop="demand"`: React-three-fiber invalidates automatically on every
// commit (a design/hour prop change) and drei's OrbitControls invalidates on
// its own 'change' event, so no manual `invalidate()` calls are needed here
// (F2.md condition 4).

import { OrbitControls, PerspectiveCamera } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { Color, Vector3 } from 'three';
import type { Options, ShelterDesign } from '@shelter/studio-server';
import { useSelection } from '../design/selection';
import type { PartId } from '../design/selection';
import { Building } from './Building';
import { Compass } from './Compass';
import { CAMERA_FOV_DEG, cameraDistance } from './framing';
import { buildSceneGeometry } from './geometry';
import { anchorPosition, PartPopover } from './PartPopover';
import { sunDirection } from './solar';
import { Sun } from './Sun';
import { useThemeColors } from './useThemeColors';

export interface ShelterViewerProps {
  design: ShelterDesign;
  options: Options;
  /** Local clock hour (0-24) for the sun-direction calculation. */
  hour: number;
  /** G5 (landing hero): slow, continuous orbit. Default false — every other
   *  caller (Studio, DevViewer) is unaffected. `frameloop="demand"` only
   *  renders when something invalidates the frame; drei's OrbitControls
   *  handles that for pointer-driven orbiting on its own 'change' event, but
   *  its *auto*-rotation needs a frame pumped every tick, which `RotatePump`
   *  below provides only while this prop is on. */
  autoRotate?: boolean;
  /** G4: enables hover/click part selection + the PartPopover (condition 2:
   *  "Viewer on Landing/Compare stays non-interactive"). Default off, so
   *  every existing non-Studio caller is unaffected. */
  interactive?: boolean;
  /** Q2F (landing hero only): shifts the camera's rendered frame — a
   *  `camera.setViewOffset` crop, plus a modest zoom-out — so the building
   *  (and the off-to-one-side compass) sit inside the right ~60% of the
   *  canvas instead of dead-centre, clearing a column on the left for the
   *  hero's overlaid text (Q2.md finding #1) without resizing the
   *  full-viewport canvas itself. Default false — Studio/DevViewer/
   *  ShapeStrip are all byte-identical (see `Scene`'s own comment for why
   *  this isn't done by moving OrbitControls' target/camera position
   *  instead). */
  frameShift?: boolean;
}

/** Keeps `frameloop="demand"` rendering while `autoRotate` is on -- mounted
 *  only in that case, so it changes nothing when the prop is off/absent. */
function RotatePump() {
  useFrame(({ invalidate }) => invalidate());
  return null;
}

function resolveLatLon(design: ShelterDesign, options: Options): { lat: number; lon: number } {
  const location = design.location;
  if (location.kind === 'custom') {
    return { lat: location.lat, lon: location.lon };
  }
  const loc = options.locations.find((l) => l.id === location.id);
  // Fallback keeps the scene from throwing on a transient/unknown location id;
  // Leh, the default preset's site.
  return loc ? { lat: loc.latitude, lon: loc.longitude } : { lat: 34.1642, lon: 77.5771 };
}

// Fixed daylight colours for the sun/sky — deliberately NOT the paper/ink
// design tokens. The tokens style the app chrome (background, ground,
// materials) and correctly go near-black in dark mode; the *light sources*
// model physical daylight, which doesn't get dark just because the UI theme
// did. Conflating the two made the dark-theme render nearly black — the
// "sun" was lighting the scene with near-black light. Only the backdrop
// (background colour, ground, hairlines, wall/roof/floor materials) follows
// the theme; illumination stays constant so the sun/hour controls (not the
// theme toggle) are what changes how lit the scene looks.
const SUN_COLOR = '#fff6e8';
const SKY_COLOR = '#eef3f7';

// Q2F (landing hero `frameShift`, see ShelterViewerProps' doc comment):
// tuned by eye against the hero at 1280/1440/1920 wide. `FRAME_SHIFT_CROP`
// is the fraction of the full (uncropped) frustum width kept — cropping
// necessarily magnifies slightly, which `FRAME_SHIFT_ZOOM_OUT` (extra camera
// distance) more than compensates, so the net effect is "smaller AND shifted
// right", not just shifted. `FRAME_SHIFT_TARGET_D` is the display-fraction
// (0=left edge, 1=right edge) the frustum's true centre (where the building
// sits) ends up at.
const FRAME_SHIFT_CROP = 0.82;
const FRAME_SHIFT_ZOOM_OUT = 1.55;
const FRAME_SHIFT_TARGET_D = 0.6;

function mix(a: string, b: string, t: number): string {
  return new Color(a).lerp(new Color(b), t).getStyle();
}

function Ground({ radius, color }: { radius: number; color: string }) {
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]} receiveShadow>
      <circleGeometry args={[radius, 64]} />
      <meshStandardMaterial color={color} roughness={1} />
    </mesh>
  );
}

function Scene({
  design,
  options,
  hour,
  autoRotate = false,
  interactive = false,
  frameShift = false,
}: ShelterViewerProps) {
  const colors = useThemeColors();
  const geometry = useMemo(() => buildSceneGeometry(design, options), [design, options]);
  const { lat, lon } = useMemo(() => resolveLatLon(design, options), [design, options]);
  const sunDir = useMemo(
    () => sunDirection(lat, lon, design.date, hour),
    [lat, lon, design.date, hour],
  );

  // G4 (condition 2): cursor becomes a pointer while hovering a selectable
  // part. Imperative DOM style, not a Canvas/R3F prop — no `invalidate()`
  // needed, it doesn't touch the three.js scene.
  const hoveredPart = useSelection((s) => (interactive ? s.hoveredPart : null));
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    gl.domElement.style.cursor = hoveredPart ? 'pointer' : 'auto';
  }, [gl, hoveredPart]);

  // G4 (condition 2): Esc clears the selection. Click-on-empty-space is
  // handled by Canvas's `onPointerMissed` below (ShelterViewer itself).
  const clearSelection = useSelection((s) => s.clearSelection);
  useEffect(() => {
    if (!interactive) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') clearSelection();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [interactive, clearSelection]);

  // G4.md condition 8's own test hook, explicitly allowed by the brief
  // ("use a test hook guarded to dev/test only"). The E2E script still
  // dispatches a REAL pointer click at these coordinates (so the click
  // genuinely exercises the raycaster + each mesh's own onClick handler,
  // `usePartInteraction.ts`) — this just answers "where on screen is
  // `wall:S` right now", which is otherwise only knowable by replicating
  // the camera/OrbitControls math outside the page. `__g4GetSelection` is a
  // read-only peek at the store, for asserting the reverse direction
  // (focusing a field -> hoveredPart changes) without a pixel-diff. Both are
  // inert for every real visitor: gated behind an explicit `?g4e2e=1` query
  // param nobody sets by accident, and only wired up when `interactive`.
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    if (!interactive || typeof window === 'undefined') return;
    if (new URLSearchParams(window.location.search).get('g4e2e') !== '1') return;
    const w = window as unknown as {
      __g4PartScreenPosition?: (part: PartId) => { x: number; y: number };
      __g4GetSelection?: () => { hoveredPart: PartId | null; selectedPart: PartId | null };
    };
    w.__g4PartScreenPosition = (part) => {
      const [x, y, z] = anchorPosition(geometry, part);
      const v = new Vector3(x, y, z)
        .applyAxisAngle(new Vector3(0, 1, 0), geometry.rotationY)
        .project(camera);
      return { x: ((v.x + 1) / 2) * size.width, y: ((1 - v.y) / 2) * size.height };
    };
    w.__g4GetSelection = () => {
      const s = useSelection.getState();
      return { hoveredPart: s.hoveredPart, selectedPart: s.selectedPart };
    };
    return () => {
      delete w.__g4PartScreenPosition;
      delete w.__g4GetSelection;
    };
  }, [interactive, camera, geometry, size]);

  // G3: `buildingHeightM` is the real envelope height (dome=radius, 2
  // storeys=2h, condition 3 "fits the camera to the real bounding box") —
  // was `geometry.heightM*2` pre-G3, byte-identical here at storeys:1 (box
  // and cylinder) since buildingHeightM===heightM then.
  const footprint = Math.max(geometry.lengthM, geometry.widthM, geometry.buildingHeightM * 2);
  const sunDistance = footprint * 3;
  const sunUp = sunDir.y > 0.02; // sun above the horizon
  const shadowExtent = footprint * 1.2;
  const groundRadius = footprint * 16;
  const fogNear = footprint * 4;
  const fogFar = footprint * 11;

  // Camera framing (F2c): reacts to the *canvas's own* aspect (its size in
  // CSS px, not the window's — the Studio page's centre pane is near-square
  // even at a wide viewport), not just the building's footprint — see
  // framing.ts's header for why. `cameraFootprint` intentionally excludes
  // height (matches F2/F2b's original `Math.max(design.lengthM, design.widthM)`
  // — a tall+thin design shouldn't zoom the camera out further than before).
  const aspect = size.width / size.height;
  const cameraFootprint = Math.max(geometry.lengthM, geometry.widthM);
  const camDist = cameraDistance(cameraFootprint, aspect) * (frameShift ? FRAME_SHIFT_ZOOM_OUT : 1);

  // Q2F: `frameShift` crops+shifts the rendered frame via a projection-matrix
  // view offset instead of moving OrbitControls' target/camera position.
  // OrbitControls' `autoRotate` continuously revolves the camera AROUND its
  // target at a fixed radius/polar angle, so the target is *always* rendered
  // at screen-centre by definition — if the target (or the camera position
  // relative to it) were the thing offset instead, the building would swing
  // from one side of the frame to the other over each rotation instead of
  // staying put on the right. `setViewOffset`'s shift lives in screen space
  // (the projection matrix), so it stays put regardless of the camera's
  // current orbit angle. Purely ratio-based (an abstract 1000-unit "full
  // width"), so it doesn't need to react to the canvas's actual pixel size.
  useEffect(() => {
    if (!frameShift) {
      camera.clearViewOffset();
      invalidate();
      return;
    }
    const FULL = 1000;
    const viewWidth = FRAME_SHIFT_CROP * FULL;
    const offsetX = (0.5 - FRAME_SHIFT_CROP * FRAME_SHIFT_TARGET_D) * FULL;
    camera.setViewOffset(FULL, FULL, offsetX, 0, viewWidth, FULL);
    invalidate();
    return () => {
      camera.clearViewOffset();
    };
  }, [camera, frameShift, invalidate]);
  // Lift the ground a step toward the (lighter) hairline token: on its own,
  // dark-theme `surface` is dark enough that the shadow disappears into it
  // (review: "the ground is pure black so the shadow disappears"). A small,
  // theme-agnostic mix keeps light mode's ground essentially unchanged
  // (hairline is close to surface there) while giving dark mode's ground
  // enough headroom for the shadow to actually read against it.
  const groundColor = useMemo(
    () => mix(colors.surface, colors.hairline, 0.4),
    [colors.surface, colors.hairline],
  );
  const sunColor = colors.thermalWarm;
  const buildingCenter: [number, number, number] = [0, geometry.buildingHeightM / 2, 0];

  return (
    <>
      <PerspectiveCamera
        makeDefault
        position={[camDist, camDist * 0.62, camDist * 1.05]}
        fov={CAMERA_FOV_DEG}
        near={0.1}
        far={cameraFootprint * 60}
      />
      <color attach="background" args={[colors.paper]} />
      <fog attach="fog" args={[colors.paper, fogNear, fogFar]} />
      <hemisphereLight args={[SKY_COLOR, colors.hairline, sunUp ? 0.65 : 0.35]} />
      <ambientLight intensity={sunUp ? 0.2 : 0.3} />
      <directionalLight
        position={[
          sunDir.x * sunDistance,
          Math.max(sunDir.y, 0.05) * sunDistance,
          sunDir.z * sunDistance,
        ]}
        intensity={sunUp ? 1.9 : 0.15}
        color={SUN_COLOR}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-shadowExtent}
        shadow-camera-right={shadowExtent}
        shadow-camera-top={shadowExtent}
        shadow-camera-bottom={-shadowExtent}
        shadow-camera-near={0.5}
        shadow-camera-far={sunDistance * 2}
        shadow-bias={-0.0015}
      />

      <Ground radius={groundRadius} color={groundColor} />
      <Compass geometry={geometry} colors={colors} />
      {sunUp && (
        <Sun direction={sunDir} radius={sunDistance} center={buildingCenter} color={sunColor} />
      )}

      <group rotation={[0, geometry.rotationY, 0]}>
        <Building geometry={geometry} interactive={interactive} accent={colors.accent} />
        {interactive && <PartPopover geometry={geometry} design={design} options={options} />}
      </group>

      <OrbitControls
        makeDefault
        target={[0, geometry.buildingHeightM / 2, 0]}
        minDistance={footprint * 0.6}
        maxDistance={footprint * 6}
        minPolarAngle={0.15}
        maxPolarAngle={Math.PI / 2 - 0.02}
        enableDamping={false}
        autoRotate={autoRotate}
        autoRotateSpeed={0.4}
      />
      {autoRotate && <RotatePump />}
    </>
  );
}

/** A view-only R3F scene of the current ShelterDesign. Pure props in, no
 *  store coupling — the caller (e.g. F3's Studio page, or the /dev/viewer
 *  preview route) decides where `design`/`options`/`hour` come from.
 *  `autoRotate` (G5, landing hero) and `interactive` (G4, Studio selection)
 *  are both optional and default off. */
export function ShelterViewer({
  design,
  options,
  hour,
  autoRotate = false,
  interactive = false,
  frameShift = false,
}: ShelterViewerProps) {
  const clearSelection = useSelection((s) => s.clearSelection);
  return (
    <Canvas
      frameloop="demand"
      shadows="percentage"
      dpr={[1, 2]}
      {...(interactive ? { onPointerMissed: () => clearSelection() } : {})}
    >
      <Scene
        design={design}
        options={options}
        hour={hour}
        autoRotate={autoRotate}
        interactive={interactive}
        frameShift={frameShift}
      />
    </Canvas>
  );
}
