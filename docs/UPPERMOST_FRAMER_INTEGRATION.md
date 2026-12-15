# CheckoutDrawer identity handoff

## Staging EMAIL recovery extension (15 December 2026)

**EXTERNAL FRAMER CHANGE — NOT PUBLISHED BY THIS REPOSITORY.** The approved staging customer origin is `https://shining-patterns-900607--uppermost-staging-q827fsqyv.framer.app`; the API origin is `https://staging.uppermost.store`. `/cart` and `/checkout` do not exist on the customer site. Recovery uses `/ghee?uppermost_resume=<capability>` and the existing drawer.

The executable adapter is [`integrations/framer-staging-email.ts`](integrations/framer-staging-email.ts). Wire `replaceLines` to the existing cart line setter, `openDrawer` to its existing open action, and `showMessage` to the existing inline status. Run installation on the page's early mount, before tracking the full location. Run the returned `revalidate` immediately before quote/prepare and Razorpay launch; a rejection must stop that recovery flow. Existing authoritative quotes, checkout body, Idempotency-Key and verify behavior remain unchanged. A saved/expired quote is never restored. Capture the `cart_session_token` from the existing successful completed-signup response using `rememberStagingSignup`, and call `recordStagingEmailCart` after explicit cart changes only. Capture failure must not block an unrelated normal checkout. Do not generate customer identity from analytics visitor IDs or supply an email/customer ID to the cart API.

Publication acceptance requires a new consented signup, cart save on this exact origin, a new recovery email, safe resolution in another browser, restored SKU/quantity/per-line purchase mode, fresh quoted totals, and duplicate/purchased/pending rejection. Recheck source state before payment. No token may enter analytics or screenshots/reports. Until this integration is actually published and verified, `communication_email_policy.recovery_ready` must remain false and cart/checkout/payment recovery are blocked with `RECOVERY_FRAMER_NOT_READY`.

The actual Framer cart/drawer component source is externally managed and is not present in this repository. The adapter is backend-ready integration work, not proof of a published drawer.

**EXTERNAL MANUAL CHANGE — NOT APPLIED BY THIS REPOSITORY**

Add this helper alongside the existing CheckoutDrawer request utilities:

```typescript
function getUppermostAnalyticsIdentity() {
  try {
    const analytics = (window as any).uppermostAnalytics;
    if (analytics && typeof analytics.getIdentity === "function") {
      return analytics.getIdentity();
    }
  } catch {}
  try {
    return {
      visitorId: localStorage.getItem("uppermost_visitor_id") || null,
      sessionId: localStorage.getItem("uppermost_session_id") || null
    };
  } catch {
    return { visitorId: null, sessionId: null };
  }
}
```

Immediately before the existing `fetch(CHECKOUT_PREPARE_URL, …)`:

```typescript
const { visitorId, sessionId } = getUppermostAnalyticsIdentity();
```

Preserve its URL, method, existing headers and body. Add these two spreads inside its existing `headers` object:

```typescript
...(visitorId ? { "X-Uppermost-Visitor-Id": visitorId } : {}),
...(sessionId ? { "X-Uppermost-Session-Id": sessionId } : {})
```

Do not change `JSON.stringify(existingCheckoutBody)`, quote handling or the existing `Idempotency-Key`. The repository now allows both headers in commerce CORS. Deploy that CORS change before publishing CheckoutDrawer. Missing or malformed IDs are ignored; blocked localStorage and late GTM loading cannot prevent checkout. Server identity linking happens only after the existing customer resolver and is best effort. It does not authenticate a customer, alter a quote, or change the checkout body hash.

## External verification

In Framer Preview, inspect the OPTIONS response and a prepare request with both headers. Compare its JSON body to the current implementation byte for byte. Retry the same idempotency key/body after changing only analytics headers; the commerce result must replay unchanged. Test missing GTM, blocked localStorage and malformed IDs with a valid quote. Confirm totals and Razorpay setup remain unchanged, and inspect the server-only identity link using an operator session. Test the anonymous tracker ID before and after the 30-minute inactivity interval. These external publication checks were not performed during repository implementation.
