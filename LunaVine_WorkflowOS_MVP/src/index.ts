import type { Env, MinimalExecutionContext } from "./types";
import { requireActor, requirePermission, gateReviewPermission } from "./services/auth";
import { createProductReleaseCase, setGateResult, calculateCaseRelease } from "./services/workflows";
import { storeEvidence } from "./services/evidence";
import { createPsychographicSegment, createMarketingHypothesis, setMarketingReview, createMarketingExperiment, startMarketingExperiment, completeMarketingExperiment, approveMarketingLearning } from "./services/marketingPsychology";
import { createOrUpdateUser, assignRole, revokeRole, setUserStatus } from "./services/accessAdmin";
import { dashboard, casesPage, newCasePage, caseDetail, genericTable, marketingPsychologyPage, newPsychographicSegmentPage, newMarketingHypothesisPage, marketingHypothesisDetail, marketingExperimentDetail, financeCenterPage } from "./ui/pages";
import { accessAdminPage } from "./ui/adminPages";
import { helpCenterPage, helpArticlePage } from "./ui/helpPages";
import { createEventOrganization, createEventProgram, setEventStatus, updateEventSchedule, addEventGroup, addEventCatalogItem, assignTemporaryEventAdmin, revokeTemporaryEventAdmin, issueLateOrderToken, requireEventAccess, createPublicOrderIntent, findPublicEventByCode, processShopifyPaidWebhook, processShopifyRefundWebhook, processShopifyCancelledWebhook, csvEventOrders, purgeExpiredEventPii } from "./services/events";
import { eventControlCenterPage, newEventPage, eventDetailPage, lateOrderLinkPage, publicEventLandingPage, publicEventPage } from "./ui/eventPages";
export { ProductReleaseWorkflow } from "./workflows/productRelease";

function redirect(location: string): Response { return new Response(null, { status: 303, headers: { Location: location } }); }
function json(value: unknown, status=200): Response { return Response.json(value,{status}); }
function html(value:string):Response { return new Response(value,{headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff","referrer-policy":"strict-origin-when-cross-origin","permissions-policy":"camera=(), microphone=(), geolocation=()","content-security-policy":"default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; form-action 'self' https://lunavineapparel.com; frame-ancestors 'none'; base-uri 'self'"}}); }
async function formOrJson(request: Request): Promise<Record<string,string>> {
  const type=request.headers.get("content-type")||"";
  if(type.includes("application/json")) return (await request.json()) as Record<string,string>;
  const f=await request.formData(); const out:Record<string,string>={}; for(const [k,v] of f.entries()) if(typeof v==="string") out[k]=v; return out;
}

export default {
  async fetch(request: Request, env: Env, ctx: MinimalExecutionContext): Promise<Response> {
    try {
      const url = new URL(request.url);
      const p = url.pathname;
      if(request.method==="POST"&&p==="/api/webhooks/shopify/orders-paid"){const result=await processShopifyPaidWebhook(env,request);return json(result);}
      if(request.method==="POST"&&p==="/api/webhooks/shopify/refunds-create"){const result=await processShopifyRefundWebhook(env,request);return json(result);}
      if(request.method==="POST"&&p==="/api/webhooks/shopify/orders-cancelled"){const result=await processShopifyCancelledWebhook(env,request);return json(result);}
      const eventHost = url.hostname.toLowerCase().startsWith("events.");

      if (eventHost) {
        if (request.method === "GET" && p === "/") return html(publicEventLandingPage());
        if (request.method === "GET" && p === "/find") {
          const code=url.searchParams.get("code")||""; const found=await findPublicEventByCode(env,code);
          return found?redirect(`/e/${encodeURIComponent(found.slug)}`):new Response("Event code not found",{status:404});
        }
        const publicEvent=p.match(/^\/e\/([^/]+)$/);
        if(request.method==="GET"&&publicEvent) return html(await publicEventPage(env,decodeURIComponent(publicEvent[1]),url.searchParams.get("late")||undefined));
        const publicOrder=p.match(/^\/e\/([^/]+)\/order$/);
        if(request.method==="POST"&&publicOrder){
          const form=await request.formData(); if(String(form.get("privacyAck")||"")!=="yes") return new Response("Privacy acknowledgment required",{status:400}); const quantities:Record<string,number>={};
          for(const [k,v] of form.entries()) if(k.startsWith("qty_")&&typeof v==="string") quantities[k.slice(4)]=Number(v||0);
          const created=await createPublicOrderIntent(env,{slug:decodeURIComponent(publicOrder[1]),groupId:String(form.get("groupId")||"")||undefined,recipientLabel:String(form.get("recipientLabel")||"")||undefined,lateToken:String(form.get("lateToken")||"")||undefined,quantities});
          return redirect(created.checkoutUrl);
        }
        return new Response("Not found",{status:404});
      }

      if (env.PUBLIC_EVENTS_ONLY === "true") return new Response("Not found",{status:404});
      const actor = await requireActor(env, ctx);

      if (request.method === "GET" && p === "/") { requirePermission(actor,"dashboard.read"); return html(await dashboard(env, actor.email)); }
      if (request.method === "GET" && p === "/cases") { requirePermission(actor,"workflow.read"); return html(await casesPage(env, actor.email)); }
      if (request.method === "GET" && p === "/cases/new") { requirePermission(actor,"workflow.create"); return html(newCasePage(actor.email)); }
      if (request.method === "GET" && p.startsWith("/cases/")) { requirePermission(actor,"workflow.read"); const caseId=decodeURIComponent(p.split("/")[2]||""); return html(await caseDetail(env,actor.email,caseId)); }
      if (request.method === "GET" && p === "/designs") { requirePermission(actor,"design.read"); return html(await genericTable(env,actor.email,"Designs","SELECT id,name,collection,status,artwork_version_id,updated_at FROM designs ORDER BY updated_at DESC",["id","name","collection","status","artwork_version_id","updated_at"])); }
      if (request.method === "GET" && p === "/products") { requirePermission(actor,"product.read"); return html(await genericTable(env,actor.email,"Products","SELECT id,name,parent_sku,supplier,status,updated_at FROM products ORDER BY updated_at DESC",["id","name","parent_sku","supplier","status","updated_at"])); }
      if (request.method === "GET" && p === "/finance") { requirePermission(actor,"dashboard.read"); return html(financeCenterPage(actor.email)); }
      if (request.method === "GET" && p === "/events") { return html(await eventControlCenterPage(env,actor)); }
      if (request.method === "GET" && p === "/events/new") { if(!(actor.isSuperUser||actor.roles.includes("OWNER_EXECUTIVE"))) throw new Response("Super Admin required",{status:403}); return html(newEventPage(actor.email)); }
      const eventCsv=p.match(/^\/events\/([^/]+)\/orders\.csv$/);
      if(request.method==="GET"&&eventCsv){const eventId=decodeURIComponent(eventCsv[1]);await requireEventAccess(env,actor,eventId);const csv=await csvEventOrders(env,eventId);return new Response(csv,{headers:{"content-type":"text/csv; charset=utf-8","content-disposition":`attachment; filename="${eventId}-orders.csv"`}});}
      const eventDetailMatch=p.match(/^\/events\/([^/]+)$/);
      if(request.method==="GET"&&eventDetailMatch){const eventId=decodeURIComponent(eventDetailMatch[1]);await requireEventAccess(env,actor,eventId);return html(await eventDetailPage(env,actor,eventId));}
      if (request.method === "GET" && p === "/evidence") { requirePermission(actor,"evidence.read"); return html(await genericTable(env,actor.email,"Evidence Vault","SELECT id,evidence_type,file_name,owner_email,status,created_at FROM evidence ORDER BY created_at DESC",["id","evidence_type","file_name","owner_email","status","created_at"])); }
      if (request.method === "GET" && p === "/audit") { requirePermission(actor,"audit.read"); return html(await genericTable(env,actor.email,"Audit Ledger","SELECT created_at,actor_email,action,object_type,object_id FROM audit_events ORDER BY created_at DESC LIMIT 200",["created_at","actor_email","action","object_type","object_id"])); }

      if (request.method === "GET" && p === "/help") { requirePermission(actor,"help.read"); return html(await helpCenterPage(env,actor)); }
      const helpMatch=p.match(/^\/help\/([^/]+)$/);
      if(request.method==="GET"&&helpMatch){requirePermission(actor,"help.read");return html(await helpArticlePage(env,actor,decodeURIComponent(helpMatch[1])));}

      if (request.method === "GET" && p === "/admin/access") { requirePermission(actor,"admin.users.read"); requirePermission(actor,"admin.roles.read"); return html(await accessAdminPage(env,actor)); }

      if (request.method === "GET" && p === "/marketing-psychology") { requirePermission(actor,"marketing.read"); return html(await marketingPsychologyPage(env,actor.email)); }
      if (request.method === "GET" && p === "/marketing-psychology/segments/new") { requirePermission(actor,"marketing.manage"); return html(newPsychographicSegmentPage(actor.email)); }
      if (request.method === "GET" && p === "/marketing-psychology/hypotheses/new") { requirePermission(actor,"marketing.manage"); return html(await newMarketingHypothesisPage(env,actor.email)); }
      const expDetail=p.match(/^\/marketing-psychology\/experiments\/([^/]+)$/);
      if(request.method==="GET"&&expDetail){requirePermission(actor,"marketing.read");return html(await marketingExperimentDetail(env,actor.email,decodeURIComponent(expDetail[1])));}
      if (request.method === "GET" && p.startsWith("/marketing-psychology/")) { requirePermission(actor,"marketing.read"); const id=decodeURIComponent(p.split("/")[2]||""); return html(await marketingHypothesisDetail(env,actor.email,id)); }

      if(request.method==="POST"&&p==="/api/events/privacy/purge"){if(!(actor.isSuperUser||actor.roles.includes("OWNER_EXECUTIVE"))) throw new Response("Super Admin required",{status:403});const result=await purgeExpiredEventPii(env,actor.email);return request.headers.get("accept")?.includes("text/html")?redirect("/events"):json(result);}
      if (request.method === "POST" && p === "/api/events") {
        if(!(actor.isSuperUser||actor.roles.includes("OWNER_EXECUTIVE"))) throw new Response("Super Admin required",{status:403});
        const body=await formOrJson(request); if(!body.organizationName||!body.title) return json({error:"organizationName and title required"},400);
        const org=await createEventOrganization(env,{name:body.organizationName,organizationType:body.organizationType,contactName:body.contactName,contactEmail:body.contactEmail,actorEmail:actor.email});
        const proceedsType=body.proceedsType||"NONE"; const rawProceeds=Number(body.proceedsValue||0);
        const proceedsValue=proceedsType==="PERCENTAGE"?Math.round(rawProceeds*100):Math.round(rawProceeds*100);
        const created=await createEventProgram(env,{organizationId:org.id,title:body.title,eventType:body.eventType,subtitle:body.subtitle,description:body.description,eventDate:body.eventDate,orderOpenAt:body.orderOpenAt,orderCloseAt:body.orderCloseAt,fulfillmentDate:body.fulfillmentDate,pickupInstructions:body.pickupInstructions,fundraiserGoalCents:Math.round(Number(body.fundraiserGoal||0)*100),beneficiaryName:body.beneficiaryName,proceedsType,proceedsValue,eventDiscountCode:body.eventDiscountCode,bulkDiscountCode:body.bulkDiscountCode,bulkThresholdQty:Number(body.bulkThresholdQty||0),postEventDiscountCode:body.postEventDiscountCode,postEventCouponExpiresAt:body.postEventCouponExpiresAt,piiRetentionDays:Number(body.piiRetentionDays||180),actorEmail:actor.email});
        return redirect(`/events/${created.id}`);
      }
      const eventStatus=p.match(/^\/api\/events\/([^/]+)\/status$/);
      if(request.method==="POST"&&eventStatus){if(!(actor.isSuperUser||actor.roles.includes("OWNER_EXECUTIVE"))) throw new Response("Super Admin required",{status:403});const body=await formOrJson(request);if(!body.reason) return json({error:"reason required"},400);await setEventStatus(env,{eventId:decodeURIComponent(eventStatus[1]),status:body.status||"DRAFT",reason:body.reason,actorEmail:actor.email});return redirect(`/events/${decodeURIComponent(eventStatus[1])}`);}
      const eventSchedule=p.match(/^\/api\/events\/([^/]+)\/schedule$/);
      if(request.method==="POST"&&eventSchedule){const eventId=decodeURIComponent(eventSchedule[1]);await requireEventAccess(env,actor,eventId,["EVENT_ADMIN"]);const body=await formOrJson(request);await updateEventSchedule(env,{eventId,orderOpenAt:body.orderOpenAt,orderCloseAt:body.orderCloseAt,eventDate:body.eventDate,fulfillmentDate:body.fulfillmentDate,pickupInstructions:body.pickupInstructions,actorEmail:actor.email});return redirect(`/events/${eventId}`);}
      const eventGroups=p.match(/^\/api\/events\/([^/]+)\/groups$/);
      if(request.method==="POST"&&eventGroups){const eventId=decodeURIComponent(eventGroups[1]);await requireEventAccess(env,actor,eventId,["EVENT_ADMIN"]);const body=await formOrJson(request);if(!body.name) return json({error:"name required"},400);await addEventGroup(env,{eventId,name:body.name,groupType:body.groupType,coordinatorName:body.coordinatorName,coordinatorEmail:body.coordinatorEmail,actorEmail:actor.email});return redirect(`/events/${eventId}`);}
      const eventItems=p.match(/^\/api\/events\/([^/]+)\/items$/);
      if(request.method==="POST"&&eventItems){const eventId=decodeURIComponent(eventItems[1]);await requireEventAccess(env,actor,eventId,["EVENT_ADMIN"]);const body=await formOrJson(request);if(!body.title||!body.shopifyVariantId) return json({error:"title and shopifyVariantId required"},400);await addEventCatalogItem(env,{eventId,title:body.title,variantLabel:body.variantLabel,shopifyVariantId:body.shopifyVariantId,itemType:body.itemType,description:body.description,imageUrl:body.imageUrl,unitPriceCents:Math.round(Number(body.unitPrice||0)*100),contributionCents:Math.round(Number(body.contribution||0)*100),maxQty:Number(body.maxQty||20),bulkMinQty:Number(body.bulkMinQty||0),bulkDisplayPriceCents:body.bulkPrice?Math.round(Number(body.bulkPrice)*100):undefined,actorEmail:actor.email});return redirect(`/events/${eventId}`);}
      const eventAdmins=p.match(/^\/api\/events\/([^/]+)\/admins$/);
      if(request.method==="POST"&&eventAdmins){if(!(actor.isSuperUser||actor.roles.includes("OWNER_EXECUTIVE"))) throw new Response("Super Admin required",{status:403});const eventId=decodeURIComponent(eventAdmins[1]);const body=await formOrJson(request);if(!body.email||!body.validTo||!body.reason) return json({error:"email, validTo and reason required"},400);await assignTemporaryEventAdmin(env,{eventId,email:body.email,displayName:body.displayName,roleCode:(body.roleCode||"EVENT_ADMIN") as any,validTo:body.validTo,reason:body.reason,actorEmail:actor.email});return redirect(`/events/${eventId}`);}
      const eventAdminRevoke=p.match(/^\/api\/events\/([^/]+)\/admins\/([^/]+)\/revoke$/);
      if(request.method==="POST"&&eventAdminRevoke){if(!(actor.isSuperUser||actor.roles.includes("OWNER_EXECUTIVE"))) throw new Response("Super Admin required",{status:403});const body=await formOrJson(request);if(!body.reason) return json({error:"reason required"},400);const eventId=decodeURIComponent(eventAdminRevoke[1]);await revokeTemporaryEventAdmin(env,{eventId,assignmentId:decodeURIComponent(eventAdminRevoke[2]),reason:body.reason,actorEmail:actor.email});return redirect(`/events/${eventId}`);}
      const lateOrder=p.match(/^\/api\/events\/([^/]+)\/late-order-token$/);
      if(request.method==="POST"&&lateOrder){const eventId=decodeURIComponent(lateOrder[1]);await requireEventAccess(env,actor,eventId,["EVENT_ADMIN"]);const body=await formOrJson(request);const created=await issueLateOrderToken(env,{eventId,expiresAt:body.expiresAt,maxUses:Number(body.maxUses||1),actorEmail:actor.email});const event=await env.DB.prepare(`SELECT title,slug FROM event_programs WHERE id=?`).bind(eventId).first<any>();const link=`https://events.lunavineapparel.com/e/${encodeURIComponent(event.slug)}?late=${encodeURIComponent(created.token)}`;return html(lateOrderLinkPage(actor.email,event.title,link));}

      if (request.method === "POST" && p === "/api/admin/users") {
        requirePermission(actor,"admin.users.manage"); const body=await formOrJson(request); if(!body.email) return json({error:"email required"},400);
        await createOrUpdateUser(env,{email:body.email,displayName:body.displayName,status:body.status,actorEmail:actor.email}); return redirect("/admin/access");
      }
      const userStatus=p.match(/^\/api\/admin\/users\/([^/]+)\/status$/);
      if(request.method==="POST"&&userStatus){requirePermission(actor,"admin.users.manage");const body=await formOrJson(request);if(!body.reason) return json({error:"reason required"},400);await setUserStatus(env,{userId:decodeURIComponent(userStatus[1]),status:body.status||"ACTIVE",reason:body.reason,actorEmail:actor.email});return redirect("/admin/access");}
      const userRole=p.match(/^\/api\/admin\/users\/([^/]+)\/roles$/);
      if(request.method==="POST"&&userRole){requirePermission(actor,"admin.roles.manage");const body=await formOrJson(request);if(!body.roleCode||!body.reason) return json({error:"roleCode and reason required"},400);await assignRole(env,{userId:decodeURIComponent(userRole[1]),roleCode:body.roleCode,reason:body.reason,actorEmail:actor.email,validTo:body.validTo||undefined});return redirect("/admin/access");}
      const revoke=p.match(/^\/api\/admin\/users\/([^/]+)\/roles\/([^/]+)\/revoke$/);
      if(request.method==="POST"&&revoke){requirePermission(actor,"admin.roles.manage");const body=await formOrJson(request);if(!body.reason) return json({error:"reason required"},400);await revokeRole(env,{userId:decodeURIComponent(revoke[1]),roleCode:decodeURIComponent(revoke[2]),reason:body.reason,actorEmail:actor.email});return redirect("/admin/access");}

      if (request.method === "POST" && p === "/api/marketing/segments") {
        requirePermission(actor,"marketing.manage"); const body=await formOrJson(request); if(!body.name) return json({error:"name required"},400);
        await createPsychographicSegment(env,{name:body.name,description:body.description,lifecycleStage:body.lifecycleStage,values:body.values,desires:body.desires,frustrations:body.frustrations,triggers:body.triggers,objections:body.objections,preferredTone:body.preferredTone,avoid:body.avoid,actorEmail:actor.email}); return redirect("/marketing-psychology");
      }
      if (request.method === "POST" && p === "/api/marketing/hypotheses") {
        requirePermission(actor,"marketing.manage"); const body=await formOrJson(request);
        if(!body.title||!body.problemStatement||!body.proposedIntervention||!body.primaryMetric) return json({error:"title, problemStatement, proposedIntervention and primaryMetric required"},400);
        const created=await createMarketingHypothesis(env,{title:body.title,problemStatement:body.problemStatement,proposedIntervention:body.proposedIntervention,primaryMetric:body.primaryMetric,segmentId:body.segmentId||undefined,productId:body.productId||undefined,caseId:body.caseId||undefined,models:body.models,guardrails:body.guardrails,riskLevel:body.riskLevel,legalRequired:body.legalRequired==="true",claimsRequired:body.claimsRequired==="true",culturalRequired:body.culturalRequired==="true",actorEmail:actor.email});
        return redirect(`/marketing-psychology/${created.id}`);
      }
      const mktReview=p.match(/^\/api\/marketing\/hypotheses\/([^/]+)\/reviews$/);
      if(request.method==="POST"&&mktReview){requirePermission(actor,"marketing.review");const body=await formOrJson(request);await setMarketingReview(env,{hypothesisId:decodeURIComponent(mktReview[1]),dimension:body.dimension as any,result:body.result as any,reviewerRole:body.reviewerRole||"Council Reviewer",rationale:body.rationale||"",score:body.score?Number(body.score):undefined,riskFlags:body.riskFlags,actorEmail:actor.email});return redirect(`/marketing-psychology/${decodeURIComponent(mktReview[1])}`);}
      const mktExp=p.match(/^\/api\/marketing\/hypotheses\/([^/]+)\/experiments$/);
      if(request.method==="POST"&&mktExp){requirePermission(actor,"marketing.experiment");const body=await formOrJson(request);await createMarketingExperiment(env,{hypothesisId:decodeURIComponent(mktExp[1]),channel:body.channel,audienceDescription:body.audienceDescription,control:body.control,variant:body.variant,primaryMetric:body.primaryMetric,guardrails:body.guardrails,actorEmail:actor.email});return redirect(`/marketing-psychology/${decodeURIComponent(mktExp[1])}`);}
      const mktStart=p.match(/^\/api\/marketing\/experiments\/([^/]+)\/start$/);
      if(request.method==="POST"&&mktStart){requirePermission(actor,"marketing.experiment");await startMarketingExperiment(env,{experimentId:decodeURIComponent(mktStart[1]),actorEmail:actor.email});return redirect(`/marketing-psychology/experiments/${decodeURIComponent(mktStart[1])}`);}
      const mktComplete=p.match(/^\/api\/marketing\/experiments\/([^/]+)\/complete$/);
      if(request.method==="POST"&&mktComplete){requirePermission(actor,"marketing.experiment");const body=await formOrJson(request);await completeMarketingExperiment(env,{experimentId:decodeURIComponent(mktComplete[1]),sampleSize:body.sampleSize?Number(body.sampleSize):undefined,resultsSummary:body.resultsSummary,decision:body.decision as any,learning:body.learning,confidence:body.confidence,evidenceQuality:body.evidenceQuality,applicability:body.applicability,actorEmail:actor.email});return redirect(`/marketing-psychology/experiments/${decodeURIComponent(mktComplete[1])}`);}
      const learningApprove=p.match(/^\/api\/marketing\/learnings\/([^/]+)\/approve$/);
      if(request.method==="POST"&&learningApprove){requirePermission(actor,"marketing.learning.approve");await approveMarketingLearning(env,{learningId:decodeURIComponent(learningApprove[1]),actorEmail:actor.email});return redirect(request.headers.get("referer")||"/marketing-psychology");}

      if (request.method === "POST" && p === "/api/cases") {
        requirePermission(actor,"workflow.create"); const body=await formOrJson(request); if(!body.title) return json({error:"title required"},400);
        const created=await createProductReleaseCase(env,{title:body.title,actorEmail:actor.email,riskLevel:body.riskLevel});
        const instance=await env.PRODUCT_RELEASE_WORKFLOW.create({id:`release-${created.id}`,params:{caseId:created.id,actorEmail:actor.email}});
        return request.headers.get("accept")?.includes("text/html") ? redirect(`/cases/${created.id}`) : json({...created,workflowInstanceId:instance.id},201);
      }

      const gateMatch=p.match(/^\/api\/cases\/([^/]+)\/gates\/([^/]+)$/);
      if(request.method==="POST"&&gateMatch){const gateCode=decodeURIComponent(gateMatch[2]);requirePermission(actor,gateReviewPermission(gateCode));const body=await formOrJson(request);await setGateResult(env,{caseId:decodeURIComponent(gateMatch[1]),gateCode,result:body.result,notes:body.notes,actorEmail:actor.email});return redirect(`/cases/${decodeURIComponent(gateMatch[1])}`);}

      const evalMatch=p.match(/^\/api\/cases\/([^/]+)\/evaluate$/);
      if(request.method==="POST"&&evalMatch){requirePermission(actor,"gate.evaluate");const caseId=decodeURIComponent(evalMatch[1]);const result=await calculateCaseRelease(env,caseId,actor.email);return request.headers.get("accept")?.includes("text/html")?redirect(`/cases/${caseId}`):json(result);}

      const evMatch=p.match(/^\/api\/cases\/([^/]+)\/evidence$/);
      if(request.method==="POST"&&evMatch){requirePermission(actor,"evidence.upload");const caseId=decodeURIComponent(evMatch[1]);const form=await request.formData();const file=form.get("file");if(!(file instanceof File)) return json({error:"file required"},400);await storeEvidence(env,{file,caseId,evidenceType:String(form.get("evidenceType")||"OTHER"),source:String(form.get("source")||"UPLOAD"),actorEmail:actor.email});return redirect(`/cases/${caseId}`);}

      if (request.method === "GET" && p === "/api/health") return json({ ok: true, app: env.APP_NAME, environment: env.ENVIRONMENT, actor: actor.email, roles: actor.roles });
      return new Response("Not found", { status: 404 });
    } catch (error) {
      if (error instanceof Response) return error;
      console.error(error);
      return Response.json({ error: "Internal error", detail: error instanceof Error ? error.message : String(error) }, { status: 500 });
    }
  },
};
