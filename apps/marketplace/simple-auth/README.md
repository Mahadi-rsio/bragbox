# Bragbox Simple Auth

Install the official Marketplace release in Studio. In Puck, place **Simple Auth Sign-in** on the app's shared layout, set the heading, description, and button text, then publish the app. Open the app in a signed-out browser to see the live sign-in page. Invite members from the app's **Members** tab.

The block makes the published app members-only and configures its sign-in page. Published apps without an auth block or an explicit members-only setting are public, including older releases. The block preview never asks for credentials. The live form uses Studio's same-origin sign-in endpoint and established membership checks. App sessions are scoped to that app and independent of the Studio session. People can reuse their existing Bragbox credentials, with each app enforcing its own membership. Disabling or uninstalling the release restores the standard app sign-in screen while the published auth block continues to require membership.

Build a submission with `node apps/marketplace/simple-auth/build.mjs bragbox`. The signed release must be installed on a compatible Studio for its values to apply to the live sign-in page.
