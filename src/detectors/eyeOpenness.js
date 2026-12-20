// MediaPipe Face Mesh (468 / 478 landmarks) 6-point Eye Aspect Ratio indices.
// Verified in Phase 0 live capture on @smartspectra/node-sdk v3.5.0 (478 pts @ 30 Hz).
// Order per eye: [outerCorner, upperLid1, upperLid2, innerCorner, lowerLid2, lowerLid1]
export const LEFT_EYE_INDICES = Object.freeze([33, 160, 158, 133, 153, 144]);
export const RIGHT_EYE_INDICES = Object.freeze([362, 385, 387, 263, 373, 380]);

const MIN_REQUIRED_LANDMARKS = 388;

function isValidPoint(p) {
  return (
    Boolean(p) &&
    typeof p.x === 'number' &&
    Number.isFinite(p.x) &&
    typeof p.y === 'number' &&
    Number.isFinite(p.y)
  );
}

function euclideanDistance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

/**
 * Compute Eye Aspect Ratio (EAR) for a single eye using 6 landmark points.
 * Formula: (|p2 - p6| + |p3 - p5|) / (2 * |p1 - p4|)
 *
 * @param {Array<{x: number, y: number}>} points
 * @param {readonly number[]} indices
 * @returns {number | null}
 */
export function computeEyeEar(points, indices) {
  if (!Array.isArray(points) || points.length < MIN_REQUIRED_LANDMARKS) {
    return null;
  }
  const p1 = points[indices[0]];
  const p2 = points[indices[1]];
  const p3 = points[indices[2]];
  const p4 = points[indices[3]];
  const p5 = points[indices[4]];
  const p6 = points[indices[5]];

  if (
    !isValidPoint(p1) ||
    !isValidPoint(p2) ||
    !isValidPoint(p3) ||
    !isValidPoint(p4) ||
    !isValidPoint(p5) ||
    !isValidPoint(p6)
  ) {
    return null;
  }

  const horizontal = euclideanDistance(p1, p4);
  if (!Number.isFinite(horizontal) || horizontal <= 1e-6) {
    return null;
  }

  const vertical = euclideanDistance(p2, p6) + euclideanDistance(p3, p5);
  const ear = vertical / (2 * horizontal);
  return Number.isFinite(ear) ? ear : null;
}

/**
 * Compute averaged binocular Eye Aspect Ratio from MediaPipe face landmarks.
 *
 * @param {Array<{x: number, y: number}>} points
 * @returns {{ ear: number | null, leftEar: number | null, rightEar: number | null, valid: boolean }}
 */
export function computeEyeOpenness(points) {
  const leftEar = computeEyeEar(points, LEFT_EYE_INDICES);
  const rightEar = computeEyeEar(points, RIGHT_EYE_INDICES);

  if (leftEar === null || rightEar === null) {
    return { ear: null, leftEar, rightEar, valid: false };
  }

  return {
    ear: (leftEar + rightEar) / 2,
    leftEar,
    rightEar,
    valid: true,
  };
}
