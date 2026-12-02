import test from "node:test";
import assert from "node:assert/strict";
import { buildShopifyCheckoutUrl, normalizeEventSlug, selectEventDiscountCode } from "../src/services/events";

test("event slug is stable and URL-safe", () => {
  assert.equal(normalizeEventSlug("  Lincoln School — Field Day 2027! "), "lincoln-school-field-day-2027");
});

test("bulk discount wins only at configured threshold", () => {
  assert.equal(selectEventDiscountCode({totalQuantity:9,eventDiscountCode:"EVENT10",bulkDiscountCode:"BULK20",bulkThresholdQty:10}), "EVENT10");
  assert.equal(selectEventDiscountCode({totalQuantity:10,eventDiscountCode:"EVENT10",bulkDiscountCode:"BULK20",bulkThresholdQty:10}), "BULK20");
});

test("Shopify checkout URL carries only opaque event attribution", () => {
  const url=buildShopifyCheckoutUrl({
    storeDomain:"lunavineapparel.com",
    lines:[{variantId:"12345",quantity:2},{variantId:"67890",quantity:1}],
    orderIntentId:"eoi_opaque",
    eventId:"evt_opaque",
    groupId:"grp_opaque",
    discountCode:"EVENT10",
  });
  assert.match(url,/lunavineapparel\.com\/cart\/12345:2,67890:1/);
  assert.match(url,/discount=EVENT10/);
  assert.match(url,/event_order_intent_id/);
  assert.doesNotMatch(url,/@/);
  assert.doesNotMatch(url,/student/i);
});
