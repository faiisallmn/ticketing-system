import { Queue } from "bullmq";
import IORedis from "ioredis";

/**
 * Redis is optional in serverless deployments. When it is not configured we
 * skip enqueueing; the scheduled /api/cron/ticketing route processes pending
 * work directly from the database instead.
 */
function redisUrl(): string | null {
  const raw = process.env.REDIS_URL;
  if (!raw || raw.startsWith("redis://localhost") || raw.startsWith("rediss://localhost")) {
    return null;
  }
  return raw;
}

let queue: Queue | null = null;

function ticketQueue(): Queue | null {
  if (queue) return queue;
  const url = redisUrl();
  if (!url) return null;
  try {
    const connection = new IORedis(url, {
      // BullMQ requires command timeouts to be disabled so long-polling works.
      maxRetriesPerRequest: null,
    });
    connection.on("error", () => undefined);
    queue = new Queue("ticketing", { connection });
    return queue;
  } catch {
    return null;
  }
}

async function addJob(
  name: string,
  data: Record<string, string>,
  opts: Record<string, unknown>,
): Promise<void> {
  const q = ticketQueue();
  if (!q) return;
  try {
    await q.add(name, data, opts);
  } catch (error) {
    console.error(`[queue] failed to enqueue ${name}`, error);
  }
}

export async function enqueueAutoAssign(ticketId: string): Promise<void> {
  await addJob("auto-assign", { ticketId }, { removeOnComplete: 100, removeOnFail: 500 });
}

export async function enqueueEmail(emailId: string): Promise<void> {
  await addJob(
    "send-email",
    { emailId },
    {
      attempts: 3,
      backoff: { type: "exponential", delay: 10000 },
      removeOnComplete: 200,
      removeOnFail: 500,
    },
  );
}

export async function enqueueWebhookDelivery(deliveryId: string): Promise<void> {
  await addJob(
    "webhook-delivery",
    { deliveryId },
    {
      attempts: 5,
      backoff: { type: "exponential", delay: 30000 },
      removeOnComplete: 200,
      removeOnFail: 500,
    },
  );
}
