import type { Env } from "../types";
import type { AuthenticatedActor } from "./auth";
import { id } from "../core/ids";
import { audit } from "./audit";
import { createOrUpdateUser } from "./accessAdmin";

export type EventRole = "EVENT_ADMIN" | "EVENT_REPORT_VIEWER" | "EVENT_FULFILLMENT";

export function normalizeEventSlug(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
}

export function selectEventDiscountCode(input: {
  totalQuantity: number;
  eventDiscountCode?: string | null;
  bulkDiscountCode?: string | null;
  bulkThresholdQty?: number | null;
}): string | null {
  const bulkThreshold = Number(input.bulkThresholdQty || 0);
  if (bulkThreshold > 0 && input.totalQuantity >= bulkThreshold && input.bulkDiscountCode?.trim()) {
    return input.bulkDiscountCode.trim();
  }
  return input.eventDiscountCode?.trim() || null;
}

export function buildShopifyCheckoutUrl(input: {
  storeDomain: string;
  lines: Array<{ variantId: string; quantity: number }>;
  orderIntentId: string;
  eventId: string;
  groupId?: string | null;
  discountCode?: string | null;
}): string {
  if (!input.lines.length) throw new Error("At least one checkout line is required");
  for (const line of input.lines) {
    if (!/^\d+$/.test(String(line.variantId)) || !Number.isInteger(line.quantity) || line.quantity < 1) {
      throw new Error("Checkout lines require numeric Shopify variant IDs and positive integer quantities");
    }
  }
  const host = input.storeDomain.replace(/^https?:\/\//i, "").replace(/\/$/, "");
  if (!/^[a-z0-9.-]+$/i.test(host)) throw new Error("Invalid Shopify storefront domain");
  const path = input.lines.map((line) => `${encodeURIComponent(line.variantId)}:${line.quantity}`).join(",");
  const params = new URLSearchParams();
  if (input.discountCode) params.set("discount", input.discountCode);
  params.set("attributes[event_order_intent_id]", input.orderIntentId);
  params.set("attributes[event_id]", input.eventId);
  if (input.groupId) params.set("attributes[event_group_id]", input.groupId);
  return `https://${host}/cart/${path}?${params.toString()}`;
}

export async function canAccessEvent(env: Env, actor: AuthenticatedActor, eventId: string, allowedRoles?: EventRole[]): Promise<boolean> {
  if (actor.isSuperUser || actor.roles.includes("OWNER_EXECUTIVE")) return true;
  const roles = allowedRoles?.length ? allowedRoles : ["EVENT_ADMIN", "EVENT_REPORT_VIEWER", "EVENT_FULFILLMENT"];
  const placeholders = roles.map(() => "?").join(",");
  const row = await env.DB.prepare(`
    SELECT 1 AS ok
    FROM event_admin_assignments ea
    WHERE ea.event_id=? AND ea.user_id=? AND ea.role_code IN (${placeholders})
      AND ea.valid_from<=datetime('now') AND ea.valid_to>datetime('now') AND ea.revoked_at IS NULL
    LIMIT 1
  `).bind(eventId, actor.userId, ...roles).first<{ ok: number }>();
  return Boolean(row?.ok);
}

export async function requireEventAccess(env: Env, actor: AuthenticatedActor, eventId: string, allowedRoles?: EventRole[]): Promise<void> {
  if (!(await canAccessEvent(env, actor, eventId, allowedRoles))) {
    throw new Response("Event access denied or assignment expired", { status: 403 });
  }
}

export async function listEventsForActor(env: Env, actor: AuthenticatedActor): Promise<any[]> {
  if (actor.isSuperUser || actor.roles.includes("OWNER_EXECUTIVE")) {
    const rows = await env.DB.prepare(`
      SELECT e.*, o.name AS organization_name
      FROM event_programs e LEFT JOIN event_organizations o ON o.id=e.organization_id
      ORDER BY e.created_at DESC
    `).all<any>();
    return rows.results;
  }
  const rows = await env.DB.prepare(`
    SELECT DISTINCT e.*, o.name AS organization_name
    FROM event_programs e
    JOIN event_admin_assignments ea ON ea.event_id=e.id
    LEFT JOIN event_organizations o ON o.id=e.organization_id
    WHERE ea.user_id=? AND ea.valid_from<=datetime('now') AND ea.valid_to>datetime('now') AND ea.revoked_at IS NULL
    ORDER BY e.created_at DESC
  `).bind(actor.userId).all<any>();
  return rows.results;
}

export async function createEventOrganization(env: Env, input: {
  name: string;
  organizationType?: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  notes?: string;
  actorEmail: string;
}): Promise<{ id: string }> {
  const organizationId = id("org");
  await env.DB.prepare(`
    INSERT INTO event_organizations(id,organization_type,name,contact_name,contact_email,contact_phone,notes,created_by)
    VALUES(?,?,?,?,?,?,?,?)
  `).bind(
    organizationId,
    input.organizationType || "SCHOOL",
    input.name.trim(),
    input.contactName?.trim() || null,
    input.contactEmail?.trim().toLowerCase() || null,
    input.contactPhone?.trim() || null,
    input.notes?.trim() || null,
    input.actorEmail,
  ).run();
  await audit(env,{actorEmail:input.actorEmail,action:"EVENT_ORGANIZATION_CREATED",objectType:"EVENT_ORGANIZATION",objectId:organizationId,newValue:{name:input.name,organizationType:input.organizationType||"SCHOOL"}});
  return { id: organizationId };
}

export async function createEventProgram(env: Env, input: {
  organizationId?: string;
  title: string;
  slug?: string;
  eventType?: string;
  subtitle?: string;
  description?: string;
  beneficiaryName?: string;
  eventDate?: string;
  orderOpenAt?: string;
  orderCloseAt?: string;
  fulfillmentDate?: string;
  pickupInstructions?: string;
  fundraiserGoalCents?: number;
  proceedsType?: string;
  proceedsValue?: number;
  eventDiscountCode?: string;
  bulkDiscountCode?: string;
  bulkThresholdQty?: number;
  postEventDiscountCode?: string;
  postEventCouponExpiresAt?: string;
  heroImageUrl?: string;
  piiRetentionDays?: number;
  actorEmail: string;
}): Promise<{ id: string; slug: string; publicCode: string }> {
  if(!input.title?.trim()) throw new Response("Event title is required",{status:400});
  if(input.orderOpenAt && input.orderCloseAt && Date.parse(input.orderCloseAt)<=Date.parse(input.orderOpenAt)) throw new Response("Order close must be after order open",{status:400});
  if((input.proceedsType||"NONE")==="PERCENTAGE" && (Number(input.proceedsValue||0)<0 || Number(input.proceedsValue||0)>10000)) throw new Response("Fundraiser percentage must be between 0% and 100%",{status:400});
  const eventId = id("evt");
  const baseSlug = normalizeEventSlug(input.slug || input.title) || "event";
  const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 6);
  const slug = `${baseSlug}-${suffix}`;
  const publicCode = `LV-${suffix.toUpperCase()}`;
  await env.DB.prepare(`
    INSERT INTO event_programs(
      id,organization_id,slug,public_code,event_type,title,subtitle,description,beneficiary_name,event_date,
      order_open_at,order_close_at,fulfillment_date,pickup_instructions,fundraiser_goal_cents,proceeds_type,proceeds_value,
      event_discount_code,bulk_discount_code,bulk_threshold_qty,post_event_discount_code,post_event_coupon_expires_at,
      hero_image_url,pii_retention_days,created_by
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `).bind(
    eventId,input.organizationId||null,slug,publicCode,input.eventType||"SCHOOL_APPAREL",input.title.trim(),input.subtitle?.trim()||null,
    input.description?.trim()||null,input.beneficiaryName?.trim()||null,input.eventDate||null,input.orderOpenAt||null,input.orderCloseAt||null,
    input.fulfillmentDate||null,input.pickupInstructions?.trim()||null,Math.max(0,Number(input.fundraiserGoalCents||0)),input.proceedsType||"NONE",
    Math.max(0,Number(input.proceedsValue||0)),input.eventDiscountCode?.trim()||null,input.bulkDiscountCode?.trim()||null,
    Math.max(0,Number(input.bulkThresholdQty||0)),input.postEventDiscountCode?.trim()||null,input.postEventCouponExpiresAt||null,
    input.heroImageUrl?.trim()||null,Math.max(30,Math.min(730,Math.round(input.piiRetentionDays||180))),input.actorEmail,
  ).run();
  await audit(env,{actorEmail:input.actorEmail,action:"EVENT_CREATED",objectType:"EVENT",objectId:eventId,newValue:{title:input.title,slug,publicCode,status:"DRAFT"}});
  return { id:eventId, slug, publicCode };
}

export async function setEventStatus(env: Env, input: { eventId: string; status: string; actorEmail: string; reason: string }): Promise<void> {
  const before = await env.DB.prepare(`SELECT status,order_open_at,order_close_at FROM event_programs WHERE id=?`).bind(input.eventId).first<any>();
  if (!before) throw new Response("Event not found", { status: 404 });
  const allowed:Record<string,string[]>={DRAFT:["REVIEW","CANCELLED"],REVIEW:["DRAFT","OPEN","CANCELLED"],OPEN:["CLOSED","CANCELLED"],CLOSED:["OPEN","FULFILLMENT","CANCELLED"],FULFILLMENT:["CLOSED","COMPLETED","CANCELLED"],COMPLETED:["ARCHIVED"],CANCELLED:["ARCHIVED"],ARCHIVED:[]};
  if (input.status!==before.status && !(allowed[String(before.status)]||[]).includes(input.status)) throw new Response(`Invalid event lifecycle transition: ${before.status} → ${input.status}`,{status:409});
  if (input.status==="OPEN") {
    if (before.order_open_at && before.order_close_at && Date.parse(before.order_close_at)<=Date.parse(before.order_open_at)) throw new Response("Order close must be after order open",{status:409});
    const itemCount=await env.DB.prepare(`SELECT COUNT(*) AS n FROM event_catalog_items WHERE event_id=? AND active=1`).bind(input.eventId).first<{n:number}>();
    if(Number(itemCount?.n||0)<1) throw new Response("At least one active event catalog item is required before opening ordering",{status:409});
  }
  await env.DB.prepare(`UPDATE event_programs SET status=?,updated_at=datetime('now') WHERE id=?`).bind(input.status,input.eventId).run();
  await audit(env,{actorEmail:input.actorEmail,action:"EVENT_STATUS_CHANGED",objectType:"EVENT",objectId:input.eventId,reason:input.reason,oldValue:{status:before.status},newValue:{status:input.status}});
}

export async function updateEventSchedule(env: Env, input: {
  eventId: string;
  orderOpenAt?: string;
  orderCloseAt?: string;
  eventDate?: string;
  fulfillmentDate?: string;
  pickupInstructions?: string;
  actorEmail: string;
}): Promise<void> {
  if (input.orderOpenAt && input.orderCloseAt && Date.parse(input.orderCloseAt)<=Date.parse(input.orderOpenAt)) throw new Response("Order close must be after order open",{status:400});
  await env.DB.prepare(`
    UPDATE event_programs SET order_open_at=?,order_close_at=?,event_date=?,fulfillment_date=?,pickup_instructions=?,updated_at=datetime('now') WHERE id=?
  `).bind(input.orderOpenAt||null,input.orderCloseAt||null,input.eventDate||null,input.fulfillmentDate||null,input.pickupInstructions?.trim()||null,input.eventId).run();
  await audit(env,{actorEmail:input.actorEmail,action:"EVENT_SCHEDULE_UPDATED",objectType:"EVENT",objectId:input.eventId,newValue:{orderOpenAt:input.orderOpenAt||null,orderCloseAt:input.orderCloseAt||null,eventDate:input.eventDate||null,fulfillmentDate:input.fulfillmentDate||null}});
}

export async function addEventGroup(env: Env, input: {
  eventId: string;
  name: string;
  groupType?: string;
  coordinatorName?: string;
  coordinatorEmail?: string;
  actorEmail: string;
}): Promise<{ id: string }> {
  const groupId = id("grp");
  await env.DB.prepare(`INSERT INTO event_groups(id,event_id,name,group_type,coordinator_name,coordinator_email) VALUES(?,?,?,?,?,?)`)
    .bind(groupId,input.eventId,input.name.trim(),input.groupType||"CLASS",input.coordinatorName?.trim()||null,input.coordinatorEmail?.trim().toLowerCase()||null).run();
  await audit(env,{actorEmail:input.actorEmail,action:"EVENT_GROUP_CREATED",objectType:"EVENT_GROUP",objectId:groupId,newValue:{eventId:input.eventId,name:input.name,groupType:input.groupType||"CLASS"}});
  return { id: groupId };
}

export async function addEventCatalogItem(env: Env, input: {
  eventId: string;
  shopifyVariantId: string;
  title: string;
  variantLabel?: string;
  itemType?: string;
  description?: string;
  imageUrl?: string;
  unitPriceCents: number;
  contributionCents?: number;
  maxQty?: number;
  bulkMinQty?: number;
  bulkDisplayPriceCents?: number;
  actorEmail: string;
}): Promise<{ id: string }> {
  if (!/^\d+$/.test(input.shopifyVariantId.trim())) throw new Response("Shopify variant ID must be numeric", { status: 400 });
  const itemId = id("itm");
  await env.DB.prepare(`
    INSERT INTO event_catalog_items(id,event_id,shopify_variant_id,title,variant_label,item_type,description,image_url,unit_price_cents,contribution_cents,max_qty,bulk_min_qty,bulk_display_price_cents)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
  `).bind(
    itemId,input.eventId,input.shopifyVariantId.trim(),input.title.trim(),input.variantLabel?.trim()||"",input.itemType||"APPAREL",
    input.description?.trim()||null,input.imageUrl?.trim()||null,Math.max(0,Math.round(input.unitPriceCents)),Math.max(0,Math.round(input.contributionCents||0)),
    Math.max(1,Math.round(input.maxQty||20)),Math.max(0,Math.round(input.bulkMinQty||0)),input.bulkDisplayPriceCents==null?null:Math.max(0,Math.round(input.bulkDisplayPriceCents)),
  ).run();
  await audit(env,{actorEmail:input.actorEmail,action:"EVENT_CATALOG_ITEM_CREATED",objectType:"EVENT_CATALOG_ITEM",objectId:itemId,newValue:{eventId:input.eventId,title:input.title,shopifyVariantId:input.shopifyVariantId}});
  return { id: itemId };
}

export async function assignTemporaryEventAdmin(env: Env, input: {
  eventId: string;
  email: string;
  displayName?: string;
  roleCode: EventRole;
  validTo: string;
  reason: string;
  actorEmail: string;
}): Promise<{ userId: string }> {
  if (!input.validTo) throw new Response("Expiry date/time is required", { status: 400 });
  const expires = Date.parse(input.validTo);
  if (!Number.isFinite(expires) || expires <= Date.now()) throw new Response("Expiry must be in the future", { status: 400 });
  const user = await createOrUpdateUser(env,{email:input.email,displayName:input.displayName,status:"ACTIVE",actorEmail:input.actorEmail});
  await env.DB.prepare(`
    INSERT INTO event_admin_assignments(id,event_id,user_id,role_code,valid_from,valid_to,assigned_by,assignment_reason)
    VALUES(?,?,?,?,datetime('now'),?,?,?)
    ON CONFLICT(event_id,user_id,role_code) DO UPDATE SET valid_to=excluded.valid_to,assigned_by=excluded.assigned_by,assignment_reason=excluded.assignment_reason,revoked_at=NULL
  `).bind(id("eva"),input.eventId,user.id,input.roleCode,input.validTo,input.actorEmail,input.reason).run();
  await audit(env,{actorEmail:input.actorEmail,action:"EVENT_ACCESS_ASSIGNED",objectType:"EVENT",objectId:input.eventId,newValue:{userId:user.id,roleCode:input.roleCode,validTo:input.validTo,reason:input.reason}});
  return { userId:user.id };
}

export async function revokeTemporaryEventAdmin(env: Env, input: { assignmentId: string; eventId: string; actorEmail: string; reason: string }): Promise<void> {
  await env.DB.prepare(`UPDATE event_admin_assignments SET revoked_at=datetime('now') WHERE id=? AND event_id=?`).bind(input.assignmentId,input.eventId).run();
  await audit(env,{actorEmail:input.actorEmail,action:"EVENT_ACCESS_REVOKED",objectType:"EVENT",objectId:input.eventId,reason:input.reason,newValue:{assignmentId:input.assignmentId}});
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b)=>b.toString(16).padStart(2,"0")).join("");
}

export async function issueLateOrderToken(env: Env, input: { eventId: string; expiresAt: string; maxUses?: number; actorEmail: string }): Promise<{ token: string; id: string }> {
  const event=await env.DB.prepare(`SELECT status FROM event_programs WHERE id=?`).bind(input.eventId).first<any>();
  if(!event) throw new Response("Event not found",{status:404});
  if(!["OPEN","CLOSED","FULFILLMENT"].includes(String(event.status))) throw new Response("Late-order access is not allowed in this event status",{status:409});
  const expires = Date.parse(input.expiresAt);
  if (!Number.isFinite(expires) || expires <= Date.now()) throw new Response("Late-order expiry must be in the future", { status: 400 });
  const token = crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "").slice(0,16);
  const tokenHash = await sha256Hex(token);
  const tokenId = id("lot");
  await env.DB.prepare(`INSERT INTO event_late_order_tokens(id,event_id,token_hash,expires_at,max_uses,created_by) VALUES(?,?,?,?,?,?)`)
    .bind(tokenId,input.eventId,tokenHash,input.expiresAt,Math.max(1,Number(input.maxUses||1)),input.actorEmail).run();
  await audit(env,{actorEmail:input.actorEmail,action:"LATE_ORDER_TOKEN_ISSUED",objectType:"EVENT",objectId:input.eventId,newValue:{tokenId,expiresAt:input.expiresAt,maxUses:Math.max(1,Number(input.maxUses||1))}});
  return { token, id:tokenId };
}

export async function validateLateOrderToken(env: Env, eventId: string, rawToken?: string): Promise<{ id: string } | null> {
  if (!rawToken) return null;
  const hash = await sha256Hex(rawToken);
  return env.DB.prepare(`
    SELECT id FROM event_late_order_tokens
    WHERE event_id=? AND token_hash=? AND expires_at>datetime('now') AND revoked_at IS NULL AND used_count<max_uses
  `).bind(eventId,hash).first<{id:string}>();
}

export function isWithinOrderingWindow(event: any): boolean {
  if (event.status !== "OPEN") return false;
  const now = Date.now();
  if (event.order_open_at && Date.parse(event.order_open_at) > now) return false;
  if (event.order_close_at && Date.parse(event.order_close_at) < now) return false;
  return true;
}

export async function getPublicEvent(env: Env, slug: string): Promise<{ event:any; groups:any[]; items:any[]; paid:any }> {
  const event = await env.DB.prepare(`
    SELECT e.*,o.name AS organization_name,o.organization_type
    FROM event_programs e LEFT JOIN event_organizations o ON o.id=e.organization_id
    WHERE e.slug=? AND e.status IN ('OPEN','CLOSED','FULFILLMENT','COMPLETED')
  `).bind(slug).first<any>();
  if (!event) throw new Response("Event not found", { status: 404 });
  const groups = await env.DB.prepare(`SELECT id,name,group_type,coordinator_name FROM event_groups WHERE event_id=? AND active=1 ORDER BY sort_order,name`).bind(event.id).all<any>();
  const items = await env.DB.prepare(`SELECT * FROM event_catalog_items WHERE event_id=? AND active=1 ORDER BY sort_order,title,variant_label`).bind(event.id).all<any>();
  const paid = await env.DB.prepare(`SELECT COUNT(*) AS orders,COALESCE(SUM(MAX(0,COALESCE(paid_total_cents,0)-COALESCE(refunded_total_cents,0))),0) AS revenue,COALESCE(SUM(MAX(0,COALESCE(paid_proceeds_cents,0)-COALESCE(refunded_proceeds_cents,0))),0) AS proceeds FROM event_order_intents WHERE event_id=? AND status IN ('PAID','PARTIALLY_REFUNDED','REFUNDED')`).bind(event.id).first<any>();
  return { event, groups:groups.results, items:items.results, paid:paid||{orders:0,revenue:0,proceeds:0} };
}

export async function findPublicEventByCode(env: Env, code: string): Promise<{slug:string} | null> {
  return env.DB.prepare(`SELECT slug FROM event_programs WHERE upper(public_code)=upper(?) AND status IN ('OPEN','CLOSED','FULFILLMENT','COMPLETED')`).bind(code.trim()).first<{slug:string}>();
}

export async function createPublicOrderIntent(env: Env, input: {
  slug: string;
  groupId?: string;
  recipientLabel?: string;
  quantities: Record<string, number>;
  lateToken?: string;
}): Promise<{ checkoutUrl: string; orderIntentId: string }> {
  const event = await env.DB.prepare(`SELECT * FROM event_programs WHERE slug=?`).bind(input.slug).first<any>();
  if (!event) throw new Response("Event not found", { status: 404 });
  if (["DRAFT","REVIEW","COMPLETED","ARCHIVED","CANCELLED"].includes(String(event.status))) throw new Response("Ordering is not available for this event",{status:409});
  const late = await validateLateOrderToken(env,event.id,input.lateToken);
  const lateAllowed=Boolean(late) && ["OPEN","CLOSED","FULFILLMENT"].includes(String(event.status));
  if (!isWithinOrderingWindow(event) && !lateAllowed) throw new Response("Ordering is currently closed for this event", { status: 409 });

  let group:any=null;
  if (input.groupId) {
    group=await env.DB.prepare(`SELECT id,name FROM event_groups WHERE id=? AND event_id=? AND active=1`).bind(input.groupId,event.id).first<any>();
    if(!group) throw new Response("Invalid group/class selection",{status:400});
  }

  const items=await env.DB.prepare(`SELECT * FROM event_catalog_items WHERE event_id=? AND active=1`).bind(event.id).all<any>();
  const selected:Array<any>=[];
  let totalQty=0, estimatedTotal=0, estimatedProceeds=0;
  for(const item of items.results){
    const rawQty=Number(input.quantities[item.id]||0);
    if(!Number.isFinite(rawQty) || !Number.isInteger(rawQty) || rawQty<0) throw new Response(`Invalid quantity for ${item.title}`,{status:400});
    if(rawQty>Number(item.max_qty||20)) throw new Response(`Maximum quantity for ${item.title} is ${item.max_qty}`,{status:400});
    const qty=rawQty;
    if(!qty) continue;
    if(qty<Number(item.min_qty||0)) throw new Response(`Minimum quantity for ${item.title} is ${item.min_qty}`,{status:400});
    totalQty+=qty;
    estimatedTotal+=qty*Number(item.unit_price_cents||0);
    const fixed=Number(item.contribution_cents||0) || (event.proceeds_type==="FIXED_PER_ITEM"?Number(event.proceeds_value||0):0);
    estimatedProceeds+=qty*fixed;
    selected.push({...item,qty});
  }
  if(!selected.length) throw new Response("Select at least one item",{status:400});
  if(event.proceeds_type==="PERCENTAGE") estimatedProceeds=Math.round(estimatedTotal*(Number(event.proceeds_value||0)/10000));

  const discountCode=selectEventDiscountCode({totalQuantity:totalQty,eventDiscountCode:event.event_discount_code,bulkDiscountCode:event.bulk_discount_code,bulkThresholdQty:event.bulk_threshold_qty});
  const orderIntentId=id("eoi");
  const checkoutUrl=buildShopifyCheckoutUrl({
    storeDomain:env.SHOPIFY_STOREFRONT_DOMAIN||"lunavineapparel.com",
    lines:selected.map(x=>({variantId:String(x.shopify_variant_id),quantity:x.qty})),
    orderIntentId,eventId:event.id,groupId:group?.id||null,discountCode,
  });
  await env.DB.prepare(`
    INSERT INTO event_order_intents(id,event_id,event_group_id,recipient_label,status,discount_code,estimated_total_cents,estimated_proceeds_cents,checkout_url,late_order_token_id)
    VALUES(?,?,?,?,?,?,?,?,?,?)
  `).bind(orderIntentId,event.id,group?.id||null,input.recipientLabel?.trim().slice(0,80)||null,"CHECKOUT_SENT",discountCode,estimatedTotal,estimatedProceeds,checkoutUrl,late?.id||null).run();
  for(const item of selected){
    const fixed=Number(item.contribution_cents||0) || (event.proceeds_type==="FIXED_PER_ITEM"?Number(event.proceeds_value||0):0);
    await env.DB.prepare(`INSERT INTO event_order_lines(id,order_intent_id,catalog_item_id,shopify_variant_id,item_title,variant_label,quantity,unit_price_cents,line_total_cents,contribution_cents) VALUES(?,?,?,?,?,?,?,?,?,?)`)
      .bind(id("eol"),orderIntentId,item.id,String(item.shopify_variant_id),item.title,item.variant_label||"",item.qty,Number(item.unit_price_cents||0),item.qty*Number(item.unit_price_cents||0),item.qty*fixed).run();
  }
  if(late) await env.DB.prepare(`UPDATE event_late_order_tokens SET used_count=used_count+1 WHERE id=?`).bind(late.id).run();
  await audit(env,{actorEmail:"public-event-portal",action:"EVENT_CHECKOUT_CREATED",objectType:"EVENT_ORDER_INTENT",objectId:orderIntentId,newValue:{eventId:event.id,groupId:group?.id||null,totalQty,estimatedTotal,discountCode,lateOrder:Boolean(late)}});
  return {checkoutUrl,orderIntentId};
}

export async function eventReport(env: Env, eventId: string): Promise<{summary:any;groups:any[];items:any[];orders:any[]}> {
  const summary=await env.DB.prepare(`
    SELECT COUNT(*) AS intents,
      SUM(CASE WHEN status IN ('PAID','PARTIALLY_REFUNDED','REFUNDED') THEN 1 ELSE 0 END) AS paid_orders,
      COALESCE(SUM(CASE WHEN status IN ('PAID','PARTIALLY_REFUNDED','REFUNDED') THEN MAX(0,COALESCE(paid_total_cents,0)-COALESCE(refunded_total_cents,0)) ELSE 0 END),0) AS paid_revenue_cents,
      COALESCE(SUM(CASE WHEN status IN ('PAID','PARTIALLY_REFUNDED','REFUNDED') THEN MAX(0,COALESCE(paid_proceeds_cents,0)-COALESCE(refunded_proceeds_cents,0)) ELSE 0 END),0) AS paid_proceeds_cents,
      COALESCE(SUM(COALESCE(refunded_total_cents,0)),0) AS refunded_total_cents
    FROM event_order_intents WHERE event_id=?
  `).bind(eventId).first<any>();
  const groups=await env.DB.prepare(`
    SELECT g.id,g.name,g.coordinator_name,
      COUNT(o.id) AS intents,
      SUM(CASE WHEN o.status IN ('PAID','PARTIALLY_REFUNDED','REFUNDED') THEN 1 ELSE 0 END) AS paid_orders,
      COALESCE(SUM(CASE WHEN o.status IN ('PAID','PARTIALLY_REFUNDED','REFUNDED') THEN MAX(0,COALESCE(o.paid_total_cents,0)-COALESCE(o.refunded_total_cents,0)) ELSE 0 END),0) AS revenue_cents
    FROM event_groups g LEFT JOIN event_order_intents o ON o.event_group_id=g.id
    WHERE g.event_id=? GROUP BY g.id,g.name,g.coordinator_name ORDER BY g.sort_order,g.name
  `).bind(eventId).all<any>();
  const items=await env.DB.prepare(`
    SELECT l.item_title,l.variant_label,SUM(MAX(0,l.quantity-l.refunded_quantity)) AS quantity
    FROM event_order_lines l JOIN event_order_intents o ON o.id=l.order_intent_id
    WHERE o.event_id=? AND o.status IN ('PAID','PARTIALLY_REFUNDED','REFUNDED')
    GROUP BY l.item_title,l.variant_label ORDER BY l.item_title,l.variant_label
  `).bind(eventId).all<any>();
  const orders=await env.DB.prepare(`
    SELECT o.id,o.status,o.shopify_order_number,o.buyer_name,o.buyer_email,o.recipient_label,o.paid_total_cents,o.refunded_total_cents,o.paid_proceeds_cents,o.refunded_proceeds_cents,o.created_at,o.paid_at,g.name AS group_name
    FROM event_order_intents o LEFT JOIN event_groups g ON g.id=o.event_group_id
    WHERE o.event_id=? ORDER BY o.created_at DESC LIMIT 500
  `).bind(eventId).all<any>();
  return {summary:summary||{},groups:groups.results,items:items.results,orders:orders.results};
}

export async function csvEventOrders(env: Env,eventId:string):Promise<string>{
  const report=await eventReport(env,eventId);
  const esc=(v:unknown)=>`"${String(v??"").replaceAll('"','""')}"`;
  const rows=[["Order Intent","Status","Shopify Order","Group/Class","Recipient","Buyer","Buyer Email","Gross Paid","Refunded","Net Revenue","Net Fundraiser Proceeds","Created","Paid"].map(esc).join(",")];
  for(const o of report.orders){
    const gross=Number(o.paid_total_cents||0), refunded=Number(o.refunded_total_cents||0), grossProceeds=Number(o.paid_proceeds_cents||0), refundedProceeds=Number(o.refunded_proceeds_cents||0);
    rows.push([o.id,o.status,o.shopify_order_number,o.group_name,o.recipient_label,o.buyer_name,o.buyer_email,(gross/100).toFixed(2),(refunded/100).toFixed(2),(Math.max(0,gross-refunded)/100).toFixed(2),(Math.max(0,grossProceeds-refundedProceeds)/100).toFixed(2),o.created_at,o.paid_at].map(esc).join(","));
  }
  return rows.join("\n");
}


export async function purgeExpiredEventPii(env:Env,actorEmail:string):Promise<{purged:number}> {
  const rows=await env.DB.prepare(`SELECT id FROM event_order_intents WHERE privacy_retention_until IS NOT NULL AND privacy_retention_until<=datetime('now') AND (buyer_name IS NOT NULL OR buyer_email IS NOT NULL OR buyer_phone IS NOT NULL OR recipient_label IS NOT NULL)`).all<{id:string}>();
  if(rows.results.length){
    await env.DB.prepare(`UPDATE event_order_intents SET buyer_name=NULL,buyer_email=NULL,buyer_phone=NULL,recipient_label=NULL,updated_at=datetime('now') WHERE privacy_retention_until IS NOT NULL AND privacy_retention_until<=datetime('now')`).run();
    await audit(env,{actorEmail,action:"EVENT_PII_RETENTION_PURGE",objectType:"EVENT_ORDER_INTENT",objectId:"bulk",newValue:{purged:rows.results.length}});
  }
  return {purged:rows.results.length};
}

async function verifyShopifyHmac(secret:string,raw:string,provided:string|null):Promise<boolean>{
  if(!provided) return false;
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const sig=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(raw));
  const expected=btoa(String.fromCharCode(...new Uint8Array(sig)));
  if(expected.length!==provided.length) return false;
  let diff=0; for(let i=0;i<expected.length;i++) diff|=expected.charCodeAt(i)^provided.charCodeAt(i); return diff===0;
}

export async function processShopifyPaidWebhook(env:Env,request:Request):Promise<{processed:boolean;orderIntentId?:string;reviewRequired?:boolean}> {
  if(!env.SHOPIFY_WEBHOOK_SECRET) throw new Response("Webhook secret not configured",{status:503});
  const raw=await request.text();
  if(!(await verifyShopifyHmac(env.SHOPIFY_WEBHOOK_SECRET,raw,request.headers.get("x-shopify-hmac-sha256")))) throw new Response("Invalid Shopify webhook signature",{status:401});
  const webhookId=request.headers.get("x-shopify-webhook-id")||request.headers.get("x-shopify-event-id")||await sha256Hex(raw);
  const existing=await env.DB.prepare(`SELECT 1 AS ok FROM event_webhook_receipts WHERE shopify_webhook_id=?`).bind(webhookId).first<any>();
  if(existing) return {processed:false};
  const payload=JSON.parse(raw) as any;
  const attrs=Array.isArray(payload.note_attributes)?payload.note_attributes:[];
  const getAttr=(name:string)=>attrs.find((x:any)=>x?.name===name)?.value;
  const orderIntentId=String(getAttr("event_order_intent_id")||"");
  const payloadHash=await sha256Hex(raw);
  const shopifyOrderId=String(payload.id||"");
  const topic=request.headers.get("x-shopify-topic")||"orders/paid";
  if(!orderIntentId){
    await env.DB.prepare(`INSERT INTO event_webhook_receipts(id,shopify_webhook_id,topic,shopify_order_id,order_intent_id,payload_hash) VALUES(?,?,?,?,?,?)`)
      .bind(id("ewr"),webhookId,topic,shopifyOrderId,null,payloadHash).run();
    return {processed:true};
  }
  const intent=await env.DB.prepare(`SELECT o.id,o.event_id,o.event_group_id,o.status,o.shopify_order_id,e.proceeds_type,e.proceeds_value,e.pii_retention_days,o.estimated_proceeds_cents FROM event_order_intents o JOIN event_programs e ON e.id=o.event_id WHERE o.id=?`).bind(orderIntentId).first<any>();
  if(!intent){
    await env.DB.prepare(`INSERT INTO event_webhook_receipts(id,shopify_webhook_id,topic,shopify_order_id,order_intent_id,payload_hash) VALUES(?,?,?,?,?,?)`)
      .bind(id("ewr"),webhookId,topic,shopifyOrderId,null,payloadHash).run();
    await audit(env,{actorEmail:"shopify-webhook",action:"EVENT_PAYMENT_REVIEW_REQUIRED",objectType:"EVENT_ORDER_INTENT",objectId:orderIntentId,newValue:{reason:"UNKNOWN_ORDER_INTENT",shopifyOrderId}});
    return {processed:true,orderIntentId,reviewRequired:true};
  }
  if(intent.shopify_order_id && String(intent.shopify_order_id)===shopifyOrderId && ["PAID","PARTIALLY_REFUNDED","REFUNDED"].includes(String(intent.status))){
    await env.DB.prepare(`INSERT INTO event_webhook_receipts(id,shopify_webhook_id,topic,shopify_order_id,order_intent_id,payload_hash) VALUES(?,?,?,?,?,?)`)
      .bind(id("ewr"),webhookId,topic,shopifyOrderId,orderIntentId,payloadHash).run();
    return {processed:false,orderIntentId};
  }
  const attrEventId=String(getAttr("event_id")||"");
  const attrGroupId=String(getAttr("event_group_id")||"");
  let mismatchReason="";
  if(attrEventId && attrEventId!==String(intent.event_id)) mismatchReason="EVENT_ID_MISMATCH";
  else if(attrGroupId && attrGroupId!==String(intent.event_group_id||"")) mismatchReason="GROUP_ID_MISMATCH";
  const expectedRows=await env.DB.prepare(`SELECT shopify_variant_id,quantity FROM event_order_lines WHERE order_intent_id=?`).bind(orderIntentId).all<any>();
  const expected=new Map<string,number>();
  for(const x of expectedRows.results) expected.set(String(x.shopify_variant_id),(expected.get(String(x.shopify_variant_id))||0)+Number(x.quantity||0));
  const actual=new Map<string,number>();
  for(const x of (Array.isArray(payload.line_items)?payload.line_items:[])){
    const variant=String(x?.variant_id||x?.variant?.id||""); const qty=Math.max(0,Math.floor(Number(x?.quantity||0)));
    if(variant&&qty) actual.set(variant,(actual.get(variant)||0)+qty);
  }
  if(!mismatchReason && (expected.size!==actual.size || [...expected].some(([k,v])=>actual.get(k)!==v))) mismatchReason="LINE_ITEM_MISMATCH";
  if(mismatchReason){
    await env.DB.prepare(`INSERT INTO event_webhook_receipts(id,shopify_webhook_id,topic,shopify_order_id,order_intent_id,payload_hash) VALUES(?,?,?,?,?,?)`)
      .bind(id("ewr"),webhookId,topic,shopifyOrderId,orderIntentId,payloadHash).run();
    await audit(env,{actorEmail:"shopify-webhook",action:"EVENT_PAYMENT_REVIEW_REQUIRED",objectType:"EVENT_ORDER_INTENT",objectId:orderIntentId,newValue:{reason:mismatchReason,shopifyOrderId}});
    return {processed:true,orderIntentId,reviewRequired:true};
  }
  const paidAmount=Math.max(0,Math.round(Number(payload.current_total_price||payload.total_price||0)*100));
  const productSubtotal=Math.max(0,Math.round(Number(payload.current_subtotal_price||payload.subtotal_price||payload.current_total_price||payload.total_price||0)*100));
  const paidProceeds=intent.proceeds_type==="PERCENTAGE"?Math.round(productSubtotal*(Number(intent.proceeds_value||0)/10000)):Number(intent.estimated_proceeds_cents||0);
  const buyerName=[payload.customer?.first_name,payload.customer?.last_name].filter(Boolean).join(" ")||payload.billing_address?.name||null;
  const buyerEmail=payload.email||payload.contact_email||payload.customer?.email||null;
  const buyerPhone=payload.phone||payload.customer?.phone||null;
  await env.DB.prepare(`
    UPDATE event_order_intents SET status='PAID',paid_total_cents=?,paid_proceeds_cents=?,shopify_order_id=?,shopify_order_number=?,buyer_name=?,buyer_email=?,buyer_phone=?,privacy_retention_until=datetime('now', ?),paid_at=datetime('now'),updated_at=datetime('now') WHERE id=?
  `).bind(paidAmount,paidProceeds,shopifyOrderId,String(payload.name||payload.order_number||""),buyerName,buyerEmail,buyerPhone,`+${Math.max(30,Math.min(730,Number(intent.pii_retention_days||180)))} days`,orderIntentId).run();
  await env.DB.prepare(`INSERT INTO event_webhook_receipts(id,shopify_webhook_id,topic,shopify_order_id,order_intent_id,payload_hash) VALUES(?,?,?,?,?,?)`)
    .bind(id("ewr"),webhookId,topic,shopifyOrderId,orderIntentId,payloadHash).run();
  await audit(env,{actorEmail:"shopify-webhook",action:"EVENT_ORDER_PAID",objectType:"EVENT_ORDER_INTENT",objectId:orderIntentId,newValue:{shopifyOrderId,paidAmount,productSubtotal,paidProceeds}});
  return {processed:true,orderIntentId};
}

async function beginVerifiedShopifyWebhook(env:Env,request:Request,defaultTopic:string):Promise<{raw:string;payload:any;webhookId:string;topic:string;payloadHash:string;duplicate:boolean}> {
  if(!env.SHOPIFY_WEBHOOK_SECRET) throw new Response("Webhook secret not configured",{status:503});
  const raw=await request.text();
  if(!(await verifyShopifyHmac(env.SHOPIFY_WEBHOOK_SECRET,raw,request.headers.get("x-shopify-hmac-sha256")))) throw new Response("Invalid Shopify webhook signature",{status:401});
  const webhookId=request.headers.get("x-shopify-webhook-id")||request.headers.get("x-shopify-event-id")||await sha256Hex(raw);
  const existing=await env.DB.prepare(`SELECT 1 AS ok FROM event_webhook_receipts WHERE shopify_webhook_id=?`).bind(webhookId).first<any>();
  return {raw,payload:JSON.parse(raw),webhookId,topic:request.headers.get("x-shopify-topic")||defaultTopic,payloadHash:await sha256Hex(raw),duplicate:Boolean(existing)};
}

export async function processShopifyRefundWebhook(env:Env,request:Request):Promise<{processed:boolean;orderIntentId?:string}> {
  const w=await beginVerifiedShopifyWebhook(env,request,"refunds/create");
  if(w.duplicate) return {processed:false};
  const shopifyOrderId=String(w.payload.order_id||w.payload.order?.id||"");
  if(!shopifyOrderId){
    await env.DB.prepare(`INSERT INTO event_webhook_receipts(id,shopify_webhook_id,topic,shopify_order_id,order_intent_id,payload_hash) VALUES(?,?,?,?,?,?)`).bind(id("ewr"),w.webhookId,w.topic,"",null,w.payloadHash).run();
    return {processed:true};
  }
  const intent=await env.DB.prepare(`SELECT o.*,e.proceeds_type,e.proceeds_value FROM event_order_intents o JOIN event_programs e ON e.id=o.event_id WHERE o.shopify_order_id=?`).bind(shopifyOrderId).first<any>();
  if(!intent){
    await env.DB.prepare(`INSERT INTO event_webhook_receipts(id,shopify_webhook_id,topic,shopify_order_id,order_intent_id,payload_hash) VALUES(?,?,?,?,?,?)`).bind(id("ewr"),w.webhookId,w.topic,shopifyOrderId,null,w.payloadHash).run();
    return {processed:true};
  }
  const transactions=Array.isArray(w.payload.transactions)?w.payload.transactions:[];
  let refundCents=Math.round(transactions.filter((t:any)=>!t.status||String(t.status).toLowerCase()==="success").reduce((sum:number,t:any)=>sum+Math.max(0,Number(t.amount||0)),0)*100);
  if(!refundCents) refundCents=Math.round(Math.max(0,Number(w.payload.total_refunded_set?.shop_money?.amount||w.payload.amount||0))*100);
  const gross=Math.max(0,Number(intent.paid_total_cents||0));
  const currentRefund=Math.max(0,Number(intent.refunded_total_cents||0));
  const nextRefund=Math.min(gross,currentRefund+refundCents);
  const refundLines=Array.isArray(w.payload.refund_line_items)?w.payload.refund_line_items:[];
  for(const rl of refundLines){
    const variantId=String(rl?.line_item?.variant_id||rl?.line_item?.variant?.id||"");
    let remaining=Math.max(0,Math.floor(Number(rl?.quantity||0)));
    if(!variantId||!remaining) continue;
    const lines=await env.DB.prepare(`SELECT id,quantity,refunded_quantity FROM event_order_lines WHERE order_intent_id=? AND shopify_variant_id=? ORDER BY id`).bind(intent.id,variantId).all<any>();
    for(const line of lines.results){
      if(remaining<=0) break;
      const available=Math.max(0,Number(line.quantity||0)-Number(line.refunded_quantity||0));
      const use=Math.min(available,remaining);
      if(use>0){await env.DB.prepare(`UPDATE event_order_lines SET refunded_quantity=refunded_quantity+? WHERE id=?`).bind(use,line.id).run(); remaining-=use;}
    }
  }
  let refundedProceeds=0;
  if(String(intent.proceeds_type)==="PERCENTAGE") refundedProceeds=Math.round(nextRefund*(Number(intent.proceeds_value||0)/10000));
  else {
    const row=await env.DB.prepare(`SELECT COALESCE(SUM(refunded_quantity * CASE WHEN quantity>0 THEN contribution_cents/quantity ELSE 0 END),0) AS c FROM event_order_lines WHERE order_intent_id=?`).bind(intent.id).first<any>();
    refundedProceeds=Math.min(Number(intent.paid_proceeds_cents||0),Math.round(Number(row?.c||0)));
    if(!refundLines.length && gross>0) refundedProceeds=Math.round(Number(intent.paid_proceeds_cents||0)*(nextRefund/gross));
  }
  const status=nextRefund<=0?"PAID":nextRefund>=gross?"REFUNDED":"PARTIALLY_REFUNDED";
  await env.DB.prepare(`UPDATE event_order_intents SET refunded_total_cents=?,refunded_proceeds_cents=?,status=?,updated_at=datetime('now') WHERE id=?`).bind(nextRefund,refundedProceeds,status,intent.id).run();
  await env.DB.prepare(`INSERT INTO event_webhook_receipts(id,shopify_webhook_id,topic,shopify_order_id,order_intent_id,payload_hash) VALUES(?,?,?,?,?,?)`).bind(id("ewr"),w.webhookId,w.topic,shopifyOrderId,intent.id,w.payloadHash).run();
  await audit(env,{actorEmail:"shopify-webhook",action:"EVENT_ORDER_REFUND_RECONCILED",objectType:"EVENT_ORDER_INTENT",objectId:intent.id,newValue:{shopifyOrderId,refundCents,totalRefundedCents:nextRefund,status}});
  return {processed:true,orderIntentId:intent.id};
}

export async function processShopifyCancelledWebhook(env:Env,request:Request):Promise<{processed:boolean;orderIntentId?:string}> {
  const w=await beginVerifiedShopifyWebhook(env,request,"orders/cancelled");
  if(w.duplicate) return {processed:false};
  const shopifyOrderId=String(w.payload.id||w.payload.order_id||"");
  const intent=shopifyOrderId?await env.DB.prepare(`SELECT id,status FROM event_order_intents WHERE shopify_order_id=?`).bind(shopifyOrderId).first<any>():null;
  if(intent && !["REFUNDED","PARTIALLY_REFUNDED"].includes(String(intent.status))){
    const paid=await env.DB.prepare(`SELECT COALESCE(paid_total_cents,0) AS paid_total_cents FROM event_order_intents WHERE id=?`).bind(intent.id).first<any>();
    if(Number(paid?.paid_total_cents||0)<=0) await env.DB.prepare(`UPDATE event_order_intents SET status='CANCELLED',updated_at=datetime('now') WHERE id=?`).bind(intent.id).run();
    await audit(env,{actorEmail:"shopify-webhook",action:"EVENT_ORDER_CANCELLED",objectType:"EVENT_ORDER_INTENT",objectId:intent.id,newValue:{shopifyOrderId,paidOrder:Number(paid?.paid_total_cents||0)>0}});
  }
  await env.DB.prepare(`INSERT INTO event_webhook_receipts(id,shopify_webhook_id,topic,shopify_order_id,order_intent_id,payload_hash) VALUES(?,?,?,?,?,?)`).bind(id("ewr"),w.webhookId,w.topic,shopifyOrderId,intent?.id||null,w.payloadHash).run();
  return {processed:true,orderIntentId:intent?.id};
}
