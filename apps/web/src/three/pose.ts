import * as THREE from 'three';
import type { DeckId } from '@monopoly/protocol';
import type { CameraView } from './types';
import { DECK_YAW } from './geometry';

const _fwd = new THREE.Vector3();
const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _tilt = new THREE.Quaternion();
const _euler = new THREE.Euler();

/**
 * Pose of a card/deed billboarded in front of the camera.
 * The card plane faces +Z; quaternion = camera orientation * small tilt.
 */
export function billboardPose(
  view: CameraView,
  distance: number,
  bob: number,
  sway: number,
  tiltX: number,
  tiltZ: number,
  outPos: THREE.Vector3,
  outQuat: THREE.Quaternion,
): void {
  _fwd.set(0, 0, -1).applyQuaternion(view.quaternion);
  _up.set(0, 1, 0).applyQuaternion(view.quaternion);
  _right.set(1, 0, 0).applyQuaternion(view.quaternion);
  outPos
    .copy(view.position)
    .addScaledVector(_fwd, distance)
    .addScaledVector(_up, 0.03 + bob)
    .addScaledVector(_right, sway);
  _tilt.setFromEuler(_euler.set(tiltX, 0, tiltZ));
  outQuat.copy(view.quaternion).multiply(_tilt);
}

const _flatQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));

/** Orientation of a card lying face-up on a deck (top of the card pointing north / -Z). */
export function deckCardQuaternion(deck: DeckId, out?: THREE.Quaternion): THREE.Quaternion {
  const q = out ?? new THREE.Quaternion();
  q.setFromEuler(_euler.set(0, DECK_YAW[deck], 0));
  return q.multiply(_flatQ);
}
