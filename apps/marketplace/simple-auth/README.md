# Bragbox Simple Auth

Install the official Marketplace release in Studio. In Puck, place **Simple Auth Sign-in** on the app's shared layout, set the heading, description, and button text, then publish the app. Open the app in a signed-out browser to see the live sign-in page. Invite members from the app's **Members** tab.

The block configures the app's existing Bragbox sign-in screen. The block preview never asks for credentials. The live form uses Studio's same-origin sign-in endpoint and established membership checks. Invitations, administrator access, and session handling use the existing Bragbox flows. A disabled or uninstalled release restores the standard sign-in screen.

Build a submission with `node apps/marketplace/simple-auth/build.mjs bragbox`. The signed release must be installed on a compatible Studio for its values to apply to the live sign-in page.
