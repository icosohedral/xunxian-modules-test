import type { GroundPaintLayer } from './custom-scene-storage';

export const groundPaintCanvasSize = 1024;

export function paintPointToCanvas(point: [number, number], plotSize: number): [number, number] {
  // PlaneGeometry UVs use +Y upward; after rotating the plane onto XZ, world +Z
  // maps to the canvas bottom because CanvasTexture flips its source on upload.
  return [(point[0] / plotSize + 0.5) * groundPaintCanvasSize,
    (0.5 + point[1] / plotSize) * groundPaintCanvasSize];
}

export function drawPaintDab(context: CanvasRenderingContext2D, point: [number, number], radius: number): void {
  const [x, y] = point;
  const gradient = context.createRadialGradient(x, y, radius * 0.55, x, y, radius);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

export function drawPaintSegment(context: CanvasRenderingContext2D, from: [number, number], to: [number, number], radius: number): void {
  const distance = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const steps = Math.max(1, Math.ceil(distance / Math.max(1, radius * 0.3)));
  for (let step = 0; step <= steps; step++) {
    const fraction = step / steps;
    drawPaintDab(context, [from[0] + (to[0] - from[0]) * fraction, from[1] + (to[1] - from[1]) * fraction], radius);
  }
}

export function drawGroundPaintLayer(context: CanvasRenderingContext2D, layer: GroundPaintLayer, plotSize: number): void {
  for (const stroke of layer.strokes) {
    const points = stroke.points.map((point) => paintPointToCanvas(point, plotSize));
    const radius = stroke.radius / plotSize * groundPaintCanvasSize;
    if (points.length === 1) drawPaintDab(context, points[0], radius);
    else for (let point = 1; point < points.length; point++) {
      drawPaintSegment(context, points[point - 1], points[point], radius);
    }
  }
}
