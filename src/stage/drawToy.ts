import type { Toy } from './ToyManager';

// Draw the back and front of the box on opposite sides of the pet layer.
export function drawToy(ctx: CanvasRenderingContext2D, toy: Toy, back: boolean) {
  if (back && toy.kind !== 'box') return;
  ctx.save();
  ctx.translate(toy.x, toy.y);
  ctx.scale(toy.width / 100, toy.height / 100);
  ctx.lineJoin = 'round';
  const circle = (x: number, y: number, r: number, color: string | CanvasGradient) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fill();
  };
  const shape = (d: string, fill: string, stroke?: string, width = 2) => {
    const path = new Path2D(d);
    ctx.fillStyle = fill;
    ctx.fill(path);
    if (stroke) {
      ctx.lineWidth = width;
      ctx.strokeStyle = stroke;
      ctx.stroke(path);
    }
  };
  if (toy.kind === 'ball') {
    ctx.rotate(toy.rotation);
    circle(0, 0, 49, '#e6fff9');
    const sheen = ctx.createRadialGradient(-17, -21, 3, 0, 0, 49);
    sheen.addColorStop(0, '#8bffdb');
    sheen.addColorStop(0.66, '#1ec2af');
    sheen.addColorStop(1, '#157484');
    circle(0, 0, 44, sheen);
    shape('M-43 -10 Q-5 -32 37 -24 L43 -8 Q0 -16 -44 6Z', '#fff1ad');
    shape('M-38 21 Q-2 4 44 8 L40 19 Q0 15 -29 33Z', '#ffd372');
    circle(-17, -29, 6, '#ffffffc9');
  } else if (toy.kind === 'food') {
    circle(0, 0, 49, '#fff1d4');
    circle(0, 1, 44, '#a64d23');
    circle(0, -3, 41, '#f1a245');
    circle(-3, -7, 36, '#ffd178');
    for (const [x, y, r] of [[5, -28, 6], [-21, -14, 7], [22, -3, 8], [-3, 3, 5], [-18, 18, 6], [10, 22, 5]]) {
      circle(x, y, r, '#813e2c');
      circle(x - 1, y - 2, r * 0.56, '#aa6041');
    }
  } else if (back) {
    shape('M-46 -24 L-35 -47 L35 -47 L46 -24 L46 17 L-46 17Z', '#99532e', '#ffdfab');
    shape('M-35 -47 L-42 -58 L42 -58 L35 -47Z', '#f4b968', '#ffe6ba');
    shape('M-46 -23 L-35 -46 L35 -46 L46 -23Z', '#633722');
  } else {
    shape('M-46 -24 L46 -24 L43 46 L-43 46Z', '#db874a', '#fff0c9', 2.4);
    shape('M-43 -20 L33 -20 L31 43 L-41 43Z', '#efaa61');
    shape('M-46 -24 L46 -24 L56 -7 L-56 -7Z', '#ffcb86', '#fff0c9');
    shape('M-8 -24 L8 -24 L10 -7 L-10 -7Z', '#ffe5b0');
    shape('M-10 43 L-10 33 L10 33 L10 43Z', '#ffdf9f');
    circle(0, 17, 7, '#8f4829');
    for (const [x, y] of [[-10, 11], [-4, 6], [4, 6], [10, 11]]) circle(x, y, 3, '#8f4829');
  }
  ctx.restore();
}
