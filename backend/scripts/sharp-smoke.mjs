import sharp from 'sharp';

const buf = await sharp({
  create: {
    width: 8,
    height: 8,
    channels: 3,
    background: { r: 255, g: 0, b: 0 },
  },
})
  .rotate()
  .webp()
  .toBuffer();

console.log('SMOKE_OK', buf.length);
