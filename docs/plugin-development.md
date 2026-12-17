# Publish a Marketplace extension

## Publish a standalone Marketplace block

The Marketplace Worker in `apps/marketplace` uses a separate D1 database as its release catalog and the existing plugin R2 bucket for uploaded artifacts. Studio stores the installed manifest, activation status, and bundle chunks in its own D1. Each block on a saved screen references an exact release.

1. Copy `apps/marketplace/wrangler.example.jsonc` to a deployment config and fill in the Marketplace D1 ID and existing plugin bucket name. Apply `apps/marketplace/schema.sql` to that D1 database before deploying the Marketplace Worker.
2. Set the Marketplace Worker secrets `PUBLISHER_TOKEN_HASHES` (JSON mapping publisher namespace to SHA-256 hex of a random bearer token), `REVIEWER_TOKEN_HASH` (SHA-256 hex of a separate reviewer token), and `MARKETPLACE_SIGNING_KEY` (base64 PKCS#8 DER Ed25519 private key). Give each developer only the bearer token for their namespace. Apply Bragbox's D1 migrations and set `MARKETPLACE_URL` and `MARKETPLACE_PUBLIC_KEY` (base64 SPKI DER for the matching public key) in the Studio Worker deployment.
3. Build a self-contained HTML artifact with inline JavaScript and CSS. The frame receives `{ type: 'bragbox:render', block, values }` from its parent and replies with `{ type: 'bragbox:resize', height }`. Use regular React text rendering for editable values. The artifact may use embedded data images. Request-based integrations and remote images are outside the current block runtime.
4. Use `node apps/marketplace/example/build.mjs your-namespace` for an example submission. POST `dist/marketplace-example/submission.json` to `/api/submissions` with the publisher bearer token. The submission pairs a manifest with the base64 HTML artifact, up to 512 KiB.
5. The reviewer lists submissions at `GET /api/review/pending` and downloads the candidate from `GET /api/review/<publisher>/<package>/<version>/bundle`. After reviewing the contents, POST `{"sha256":"<reviewed artifact digest>"}` to `/api/review/<publisher>/<package>/<version>/approve`. These endpoints use the reviewer bearer token.
6. In Studio, open **Plugin Store → Marketplace blocks** and install an approved release. In Puck, open **Marketplace blocks** to insert it. Existing instances remain pinned to their release when another version is installed.

### Publish the Bragbox block packs

Run `node apps/marketplace/design-pack/build.mjs your-namespace` or `node apps/marketplace/essential-blocks/build.mjs your-namespace`. Submit the generated `submission.json` from the matching folder in `dist/` through the same review flow. The installed pack supplies the renderers for both new blocks and saved screens that reference the original five block IDs. Install and enable it to display either kind of block.

### Publish an externally hosted integration

An integration submission contains only a manifest with `format: 2`, the publisher, package, version, name, description, an HTTPS `endpoint`, and `actions`. Each action has `input` and `output` maps whose values are `string`, `number`, or `boolean`. The reviewer checks the endpoint and uses the `reviewDigest` returned by the pending endpoint as the approval request's `sha256`.

After installing an integration, use **Copy signing secret** and configure the developer's endpoint with that shared secret. For each POST, verify `X-Bragbox-Signature` as a hex HMAC-SHA256 over the UTF-8 timestamp, a dot, and the unmodified request body, using the copied secret as a UTF-8 key. Reject stale timestamps and handle retries safely. The JSON body contains `release`, `action`, and `input`. Return a JSON object matching the action's output fields.

Add the step in the app's action configuration. The `inputs` map names the form fields or app state keys to send. Only managers can execute these actions.

```json
{
  "kind": "marketplace",
  "release": "example/notifications/1.0.0",
  "operation": "send",
  "inputs": { "message": "summary" }
}
```

### Configure the Marketplace Launch Waitlist

The [Launch Waitlist example](../apps/marketplace/waitlist) is an external integration Worker with its own D1 table. In Studio, install **Launch Waitlist** and use **Copy signing secret**. In Cloudflare, set that value as `BRAGBOX_SIGNING_SECRET` on the `bragbox-launch-waitlist` Worker. Use the `join` action with an email field to add a subscriber and `count` to return the total. The new release exposes manager actions.


## Publish a Docker backend plugin

Run `node apps/marketplace/contact-form/build.mjs your-namespace` to build the Contact Form reference. It produces `dist/marketplace-contact-form/submission.json` with the signed-manifest inputs and two base64 artifacts. Format 3 declares SDK version 1, an HTML Puck block, an ESM backend, and the public form schema. The combined artifact limit is 512 KiB. The backend exports `onSubmit(values)` and returns the validated fields to store. In Docker Studio, it runs in the Node.js process under the same permissions as Studio.

Submit with the publisher bearer token. The reviewer downloads both artifacts from the review endpoints, checks their digests, and approves with the returned `reviewDigest` as `sha256` and `"approveBackend": true`. Studio administrators separately approve executable code during installation. Select Studio SQLite or an already-connected PostgreSQL database for submissions. The selected location is retained across versions and reinstallations.

Add Contact Form in Puck, then publish. Use **Open public form** on the published block to share the anonymous form URL. The rest of the app still uses app authentication. The installed plugin's **Open inbox** button shows submissions for the site. Disabling the release closes submissions, while uninstalling preserves records. Restart Studio with `BRAGBOX_DISABLE_BACKEND_PLUGINS=1` to recover from a misbehaving module.

To run the reference workload against a 512 MiB Docker container, build the runtime image as `bragbox-standalone-check` and run `node deploy/docker/smoke.mjs` with Chromium installed for Playwright. The smoke test uses a local signed catalog and an isolated test volume. It measures peak cgroup memory and verifies persistence after restart. On a development host without delegated memory cgroups, set `BRAGBOX_ALLOW_UNENFORCED_MEMORY=1` to run the functional test and report Studio process RSS. That mode does not certify the 512 MiB limit.

## Connect blocks in Blueprint

A format 1 block can declare an optional `blueprint` object with `inputs` and `events`. Inputs map pin names to `string`, `number`, or `boolean`. Events map event names to an object of payload field names and types. Use lowercase pin names, with hyphens for multiword names.

The existing `bragbox:render` message includes an `inputs` object when the instance is wired. A missing value can be omitted, including when an integration fails and its previous result is cleared. Read the message only when it comes from the parent window. To emit an event, send `{ type: 'bragbox:event', name: 'submitted', payload: { sku: 'SKU-100' } }` to the parent. Supply exactly the fields declared for that event. Use a button handler to emit form-like events from a Blueprint block, whose iframe has native form submissions disabled. A signed format 2 integration exposes its existing input and output fields as pins.

### Try the inventory Blueprint

1. Deploy `apps/marketplace/blueprint-demo/worker.ts` to Cloudflare Workers with Node.js compatibility enabled. Set `BRAGBOX_RELEASE` to `your-namespace/inventory-demo/1.0.0`.
2. Run `node apps/marketplace/blueprint-demo/build.mjs your-namespace https://your-worker.example.com/webhook`. Submit both JSON files in `dist/marketplace-blueprint-demo/` through the Marketplace review flow. Install both releases in Studio and set the integration's copied signing secret as `BRAGBOX_SIGNING_SECRET` on the Worker.
3. Create a Blank app. Add **SKU Lookup** and **Inventory Result** to its home screen. Under **Logic → Blueprint**, add those block instances and **Demo Inventory · lookup**. Drag from an output pin to an input pin, or select each pin in order.
4. Connect `submitted` to `run`, `submitted.sku` to `input.sku`, `output.name` to `name`, `output.stock` to `stock`, and `error` to `error`. Publish and open the app as its manager. `SKU-100` returns 12 items in stock, and `SKU-200` returns zero. An unknown SKU exercises the error path.
