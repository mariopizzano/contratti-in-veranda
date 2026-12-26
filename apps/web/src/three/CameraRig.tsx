import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { gsap } from 'gsap';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { StageController } from './controller';
import { cameraDistanceForPose, cameraLimitsFor, panRangeFor, type CameraPose } from './geometry';
import type { CameraHandle } from './types';

const _off = new THREE.Vector3();

interface TweenState {
  az: number;
  el: number;
  dist: number;
  tx: number;
  ty: number;
  tz: number;
}

interface RigState {
  aspect: number;
  tween: gsap.core.Tween | null;
  resolve: (() => void) | null;
  tweening: boolean;
}

/**
 * Camera rig for the three player-local camera modes:
 *  - 'overview' (default): fitted full-board overview; OrbitControls are live so the first drag /
 *    pinch / wheel immediately becomes free camera (no jump, callback to the store). No auto drift.
 *  - 'dynamic': fitted full-board with a small az/el emphasis tween (never a close-up); no Orbit.
 *  - 'free': OrbitControls with limits; no automatic camera moves at all.
 *
 * Mouse: sinistro gira, destro sposta, rotella zooma verso il puntatore. Touch: un dito gira (o fa
 * scorrere il tabellone quando si è vicini), due dita zoomano e ruotano, doppio tocco avvicina.
 *
 * Fitted poses come from `overviewPoseFor` / `dynamicPoseFor` (HUD-aware, `fitted: true`): their
 * target and distance are used as-is. User presets use the non-fitted close-up poses (aspect-fitted).
 */
export function CameraRig({ controller }: { controller: StageController }) {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const scene = useThree((s) => s.scene);
  const rig = useRef<RigState>({ aspect: 1, tween: null, resolve: null, tweening: false });
  /** Camera angles at the beginning of the current user gesture (null = no gesture to evaluate). */
  const grab = useRef<{ az: number; el: number; dist: number; tx: number; tz: number } | null>(null);
  const dragging = useRef(false);
  rig.current.aspect = size.width / Math.max(1, size.height);

  const handle = useMemo<CameraHandle>(() => {
    const applyPose = (pose: CameraPose, aspect: number, snapControls: boolean) => {
      const controls = controlsRef.current;
      const dist = cameraDistanceForPose(pose, aspect);
      const [tx, ty, tz] = pose.target;
      const place = () => {
        const cosEl = Math.cos(pose.el);
        camera.position.set(
          tx + Math.sin(pose.az) * cosEl * dist,
          ty + Math.sin(pose.el) * dist,
          tz + Math.cos(pose.az) * cosEl * dist,
        );
        camera.lookAt(tx, ty, tz);
      };
      if (controls) {
        controls.target.set(tx, ty, tz);
        // Widen the orbit limits *before* update(): OrbitControls.update() clamps the camera
        // distance, and on resize the previous maxDistance may be smaller than the new fitted pose.
        controls.minDistance = Math.min(controls.minDistance, dist * 0.5);
        controls.maxDistance = Math.max(controls.maxDistance, dist * 1.45, 42);
        if (snapControls) {
          // Flush any residual damping deltas from a previous drag so they never fight the snap.
          place();
          for (let i = 0; i < 40; i++) controls.update();
        }
      }
      place();
    };

    const finishTween = () => {
      const st = rig.current;
      st.tween = null;
      st.tweening = false;
      const resolve = st.resolve;
      st.resolve = null;
      resolve?.();
    };

    const cancelTween = () => {
      grab.current = null;
      const st = rig.current;
      if (st.tween) {
        st.tween.kill();
        st.tween = null;
      }
      st.tweening = false;
      const resolve = st.resolve;
      st.resolve = null;
      resolve?.();
    };

    const snapTo = (pose: CameraPose) => {
      cancelTween();
      applyPose(pose, rig.current.aspect, true);
    };

    /**
     * Drain any residual OrbitControls damping (spherical/pan deltas left over from a free drag) so
     * it can never resume after a camera tween and nudge the camera away from the fitted pose.
     */
    const flushDamping = () => {
      const controls = controlsRef.current;
      if (!controls) return;
      for (let i = 0; i < 60; i++) controls.update();
    };

    const moveTo = (pose: CameraPose, durationMs: number): Promise<void> => {
      const st = rig.current;
      cancelTween();
      if (!(durationMs > 0)) {
        applyPose(pose, st.aspect, true);
        return Promise.resolve();
      }
      const controls = controlsRef.current;
      // Stop OrbitControls from updating during the tween (also prevents the one-frame race before
      // the next useFrame disables them) and flush any leftover damping deltas first.
      flushDamping();
      if (controls) controls.enabled = false;
      const endDist = cameraDistanceForPose(pose, st.aspect);

      // Start from the current camera pose (so free orbiting / partial tweens blend seamlessly)
      const curT = controls ? controls.target : new THREE.Vector3(0, 0.35, 0);
      _off.copy(camera.position).sub(curT);
      const dist = Math.max(0.01, _off.length());
      const el = Math.asin(Math.max(-1, Math.min(1, _off.y / dist)));
      const az = Math.atan2(_off.x, _off.z);
      let dAz = pose.az - az;
      while (dAz > Math.PI) dAz -= Math.PI * 2;
      while (dAz < -Math.PI) dAz += Math.PI * 2;

      const s: TweenState = {
        az,
        el,
        dist,
        tx: curT.x,
        ty: curT.y,
        tz: curT.z,
      };

      return new Promise<void>((resolve) => {
        st.resolve = resolve;
        st.tweening = true;
        st.tween = gsap.to(s, {
          az: az + dAz,
          el: pose.el,
          dist: endDist,
          tx: pose.target[0],
          ty: pose.target[1],
          tz: pose.target[2],
          duration: durationMs / 1000,
          ease: 'power2.inOut',
          onUpdate: () => {
            const cosEl = Math.cos(s.el);
            camera.position.set(
              s.tx + Math.sin(s.az) * cosEl * s.dist,
              s.ty + Math.sin(s.el) * s.dist,
              s.tz + Math.cos(s.az) * cosEl * s.dist,
            );
            if (controls) controls.target.set(s.tx, s.ty, s.tz);
            camera.lookAt(s.tx, s.ty, s.tz);
          },
          onComplete: finishTween,
        });
      });
    };

    const getDistance = (): number => {
      const controls = controlsRef.current;
      return controls ? camera.position.distanceTo(controls.target) : camera.position.length();
    };

    const zoomTo = (distance: number, at: { x: number; z: number } | null, durationMs: number): Promise<void> => {
      const controls = controlsRef.current;
      if (!controls) return Promise.resolve();
      const overview = controller.getOverviewDistance();
      const { minDist, maxDist } = cameraLimitsFor(overview);
      const t = controls.target;
      const dist = Math.max(minDist, Math.min(maxDist, distance));
      const range = panRangeFor(dist, overview);
      const clamp = (v: number): number => Math.max(-range, Math.min(range, v));
      const pose: CameraPose = {
        target: [clamp(at?.x ?? t.x), t.y, clamp(at?.z ?? t.z)],
        az: controls.getAzimuthalAngle(),
        el: Math.PI / 2 - controls.getPolarAngle(),
        dist,
        fitted: true,
      };
      return moveTo(pose, durationMs);
    };

    return {
      moveTo,
      zoomTo,
      getDistance,
      snapTo,
      cancelMove: cancelTween,
      getAspect: () => rig.current.aspect,
      getView: () => ({ position: camera.position, quaternion: camera.quaternion }),
      presentDistance: () => {
        const aspect = rig.current.aspect;
        return Math.min(5.6, Math.max(3.2, 2.15 / Math.max(0.3, aspect)));
      },
    };
  }, [camera, controller]);

  // Report the viewport before attaching so the first snap already uses the HUD-aware fit.
  useEffect(() => {
    controller.setViewport(size.width, size.height);
  }, [controller, size.width, size.height]);

  useEffect(() => {
    controller.attachCamera(handle);
    return () => controller.detachCamera(handle);
  }, [controller, handle]);

  // NOTE: never reset `controls.target` here (or in any other effect). CameraRig lives in the R3F
  // root, whose effects run *after* the app/parent effects: a "set target once" effect would run
  // after attachCamera()'s fitted snap and make OrbitControls re-aim the camera at a fixed legacy
  // point, pushing the board down under the action dock. The orbit target is owned exclusively by
  // applyPose() (snapTo) and the moveTo() tween, which always use the current fitted pose.

  useFrame(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    const st = rig.current;
    const mode = controller.cameraMode;

    // OrbitControls stay live in overview (first drag switches to free without a jump) and free.
    // They are disabled in dynamic and while a camera tween owns the transform.
    const enabled = mode !== 'dynamic' && !st.tweening;
    if (controls.enabled !== enabled) controls.enabled = enabled;

    const overviewDist = controller.getOverviewDistance();
    const dist = camera.position.distanceTo(controls.target);
    const limits = cameraLimitsFor(overviewDist);
    controls.minDistance = limits.minDist;
    controls.maxDistance = st.tweening ? 400 : Math.max(limits.maxDist, mode === 'free' ? 0 : dist);

    // Touch: col tabellone intero un dito gira la vista; da vicino lo fa scorrere, come una mappa.
    if (!dragging.current) {
      controls.touches.ONE = dist < overviewDist * 0.86 ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
    }

    // Il punto guardato resta sul tabellone (camera e bersaglio si spostano insieme, senza scatti).
    if (mode === 'free' && !st.tweening) {
      const range = panRangeFor(dist, overviewDist);
      const t = controls.target;
      const dx = Math.max(-range, Math.min(range, t.x)) - t.x;
      const dz = Math.max(-range, Math.min(range, t.z)) - t.z;
      if (dx !== 0 || dz !== 0) {
        const ease = dragging.current ? 1 : 0.2;
        t.x += dx * ease;
        t.z += dz * ease;
        camera.position.x += dx * ease;
        camera.position.z += dz * ease;
      }
    }

    // Foschia leggera sul fondo del giardino, mai sul tavolo, a qualunque distanza sia la camera.
    if (scene.fog && (scene.fog as THREE.Fog).isFog) {
      const fog = scene.fog as THREE.Fog;
      fog.near = dist + 30;
      fog.far = dist + 210;
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enabled={false}
      enableDamping
      dampingFactor={0.08}
      enablePan
      screenSpacePanning={false}
      zoomToCursor
      rotateSpeed={0.55}
      zoomSpeed={1.15}
      minPolarAngle={0.3}
      maxPolarAngle={1.34}
      onStart={() => {
        // A simple click/tap on a tile also fires 'start': wait for a real orbit/zoom (onChange).
        const c = controlsRef.current;
        dragging.current = true;
        if (c) {
          grab.current = {
            az: c.getAzimuthalAngle(),
            el: c.getPolarAngle(),
            dist: camera.position.distanceTo(c.target),
            tx: c.target.x,
            tz: c.target.z,
          };
        }
      }}
      onEnd={() => {
        dragging.current = false;
      }}
      onChange={() => {
        const from = grab.current;
        const c = controlsRef.current;
        if (!from || !c) return;
        const moved =
          Math.abs(c.getAzimuthalAngle() - from.az) > 0.015 ||
          Math.abs(c.getPolarAngle() - from.el) > 0.015 ||
          Math.abs(camera.position.distanceTo(c.target) / Math.max(0.01, from.dist) - 1) > 0.01 ||
          Math.hypot(c.target.x - from.tx, c.target.z - from.tz) > 0.08;
        if (!moved) return;
        // First real interaction while managed by overview/dynamic: the controller switches to free
        // in place and notifies the store; the drag keeps going because controls stay enabled.
        grab.current = null;
        controller.handleUserCameraControlStart();
      }}
    />
  );
}
