// Renders a synthetic 240 fps flight to tests/fixtures/topspin-240fps.webm. Needs ffmpeg on PATH.
// Framed by the app's default calibration at 1080p.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: `export { renderSyntheticBallSequence } from './src/core/ballSimulator';
      export { scaleCalibration } from './src/core/calibration';
      export { calibrationOf, DEFAULT_CAMERA_CONFIG } from './src/core/cameraConfig';`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  write: false,
});
const sim = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

const width = 1920;
const height = 1080;
const cal = sim.scaleCalibration(sim.calibrationOf(sim.DEFAULT_CAMERA_CONFIG), width, height);
const { frames } = sim.renderSyntheticBallSequence({
  width, height, cal, ballRadiusPx: cal.ballRadiusPx,
  speedKmh: 60, spinRps: 60, spinAxisDeg: 0, fps: 240, frameCount: 20,
});
const empty = Buffer.alloc(width * height * 4);
for (let i = 0; i < empty.length; i += 4) empty.set([13, 19, 34, 255], i);

const ffmpeg = spawn('ffmpeg', [
  '-y', '-loglevel', 'error',
  '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', '240', '-i', '-',
  '-c:v', 'libvpx-vp9', '-crf', '12', '-b:v', '0', '-g', '1', '-pix_fmt', 'yuv420p',
  'tests/fixtures/topspin-240fps.webm',
], { stdio: ['pipe', 'inherit', 'inherit'] });
for (const px of [...Array(10).fill(empty), ...frames.map((f) => Buffer.from(f.rgba)), ...Array(10).fill(empty)]) {
  if (!ffmpeg.stdin.write(px)) await once(ffmpeg.stdin, 'drain');
}
ffmpeg.stdin.end();
const [code] = await once(ffmpeg, 'close');
process.exit(code);
