/// <reference lib="webworker" />
/**
 * The simulated radio's programme builder (sim-programme-builder.ts): builds programmes so the stream never waits for one.
 * The page sends it a port to the io worker ({ type: 'connect', port }); requests and replies go over that port.
 */
import { type BuilderRequest, handleBuilderRequest, replyTransfer } from './sim-programme-builder';

const state = { tracks: null };
const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = (e: MessageEvent<{ type: 'connect'; port: MessagePort }>): void => {
  if (e.data?.type !== 'connect') {
    return;
  }
  const port = e.data.port;
  port.onmessage = (m: MessageEvent<BuilderRequest>): void => {
    const reply = handleBuilderRequest(state, m.data);
    if (reply) {
      port.postMessage(reply, replyTransfer(reply));
    }
  };
};
