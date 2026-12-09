import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';

export async function sendDelivery(response, run) {
  run.begin();
  const controller = new AbortController();
  const disconnected = () => {
    controller.abort();
    if (!response.writableFinished) {
      run.finish('cancelled', 'Reader closed the stream');
    }
  };
  response.once('close', disconnected);
  try {
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Dispatch-Id': run.id,
      'Server-Timing': 'reserve;desc="Local dispatch"',
    });
    response.flushHeaders();
    for (const step of run.plan.steps) {
      if (step.delay > 0) {
        await delay(step.delay, undefined, { signal: controller.signal });
      }
      controller.signal.throwIfAborted();
      const backedUp = !response.write(step.bytes);
      run.append(step, backedUp);
      if (backedUp) {
        await once(response, 'drain', { signal: controller.signal });
      }
    }
    const completion = once(response, 'finish', { signal: controller.signal });
    response.end();
    await completion;
    run.finish(
      run.plan.sealed ? 'finished' : 'interrupted',
      run.plan.sealed ? null : 'Dispatch closed before the seal',
    );
  } catch (error) {
    run.finish('cancelled', error.name === 'AbortError' ? 'Reader disconnected' : error.message);
    response.destroy();
  } finally {
    response.off('close', disconnected);
  }
}
