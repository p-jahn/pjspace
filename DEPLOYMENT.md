# Deployment

## Website

Requires [Bun](https://bun.sh/). Authenticate Wrangler with `bun x wrangler login`
or supply `CLOUDFLARE_API_TOKEN` in the environment with permission to deploy the
Worker and its custom domains. Never commit credentials.

```sh
bun install --frozen-lockfile
bun x wrangler deploy
```

Wrangler deploys the website and domain mappings from the repository configuration.
It does not deploy redirect rules.

## Redirects

Apply the saved redirect configuration through the **Cloudflare Rulesets API**,
using an HTTP client such as `curl` or Cloudflare's official MCP connector.
Only do this when the redirect configuration changes or when setting up a new zone.

For direct API requests, use `https://api.cloudflare.com/client/v4` with
`Authorization: Bearer <API_TOKEN>` and `Content-Type: application/json`.
The token needs **Dynamic URL Redirects Write** for the target zone; Wrangler's
OAuth login does not authenticate these requests.

1. Read the zone's entry-point ruleset with
   `GET /zones/{zone_id}/rulesets/phases/{phase}/entrypoint`, using the zone and
   phase from the configuration.
2. If no entry-point ruleset exists (404), create it with
   `POST /zones/{zone_id}/rulesets`, sending the complete saved redirect definition.
3. Otherwise, match each configured rule to an existing rule by `ref`. Update it
   with `PATCH /zones/{zone_id}/rulesets/{ruleset_id}/rules/{rule_id}`, or add it
   with `POST /zones/{zone_id}/rulesets/{ruleset_id}/rules`. Send the individual
   configured rule as the request body. Leave unrelated rules untouched.

Avoid replacing the entire ruleset: that can delete unrelated redirects.
Website and redirect changes are separate operations, not an atomic deployment.

See Cloudflare's [Rulesets API documentation](https://developers.cloudflare.com/ruleset-engine/rulesets-api/).
