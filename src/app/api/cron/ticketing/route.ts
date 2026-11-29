import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  processAutoAssign,
  processSendEmail,
  processSlaCheck,
  processWebhookDelivery,
} from "@/lib/queue/processors";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

/**
 * Serverless replacement for src/worker.ts. Vercel Cron calls this route with
 * `Authorization: Bearer $CRON_SECRET`; an external scheduler can do the same.
 * Every processor is idempotent, so overlapping runs are safe.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const sla = await processSlaCheck();

  const [emails, deliveries, unassigned] = await Promise.all([
    db.outboundEmail.findMany({
      where: { status: "PENDING" },
      take: 20,
      orderBy: { createdAt: "asc" },
      select: { id: true },
    }),
    db.webhookDelivery.findMany({
      where: { status: "PENDING" },
      take: 20,
      orderBy: { createdAt: "asc" },
      select: { id: true },
    }),
    db.ticket.findMany({
      where: { status: "OPEN", assigneeId: null },
      take: 20,
      orderBy: { createdAt: "asc" },
      select: { id: true },
    }),
  ]);

  let emailsSent = 0;
  for (const row of emails) {
    try {
      await processSendEmail(row.id);
      emailsSent += 1;
    } catch (error) {
      console.error(`[cron] email ${row.id} failed`, error);
    }
  }

  let webhooksDelivered = 0;
  for (const row of deliveries) {
    try {
      await processWebhookDelivery(row.id);
      webhooksDelivered += 1;
    } catch (error) {
      console.error(`[cron] webhook ${row.id} failed`, error);
    }
  }

  let ticketsAssigned = 0;
  for (const row of unassigned) {
    try {
      const result = await processAutoAssign(row.id);
      if (result.assigned) ticketsAssigned += 1;
    } catch (error) {
      console.error(`[cron] auto-assign ${row.id} failed`, error);
    }
  }

  return NextResponse.json({
    ok: true,
    sla,
    emailsProcessed: emailsSent,
    webhooksProcessed: webhooksDelivered,
    ticketsAssigned,
  });
}
