import { buffersIn, type CableMessage, CableWork } from './cable-work';

const page = self as unknown as { postMessage(message: unknown, transfer: Transferable[]): void; onmessage: ((e: MessageEvent<CableMessage>) => void) | null };
const work = new CableWork((reply) => page.postMessage(reply, buffersIn(reply)));

page.onmessage = ({ data }): void => work.receive(data);
