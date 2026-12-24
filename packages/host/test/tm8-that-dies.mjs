// A tm8 in a process of its own: it starts one terminal, reads some of it, says so, and goes on until somebody kills it.
import { connect } from 'node:net';
import { encodeMessage, FrameReader } from '../dist/index.js';

const [, , path, start] = process.argv;
const socket = connect(path);
const say = (message) => socket.write(encodeMessage(message));
const frames = new FrameReader();
let read = 0;
say({ t: 'hello', protocol: 1, boot: 'the-one-that-dies', server: 'prod' });
say({ t: 'start', rid: 1, ...JSON.parse(start) });
say({ t: 'output', rid: 2, epoch: JSON.parse(start).epoch, stream: 'out', from: 0 });
socket.on('data', (chunk) => {
  for (const { message, bytes } of frames.push(chunk)) {
    read += bytes?.data.length ?? 0;
    if (message?.t === 'started') console.log(`pid ${message.pid}`);
  }
  if (read > 50_000) console.log('reading');
});
