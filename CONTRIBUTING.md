# Contributing

Thanks for building for grocery stores.

## A new plugin
1. `npx countera plugin init plugins/<id> --id <id>` and fill in `plugin.json`.
2. Pick the smallest type that works: a **block** (Liquid, no script), a sandboxed **pixel** (worker, no page access),
   or an **embed** (a vendor script with Subresource Integrity).
3. Declare every origin you talk to and the consent category. Nothing runs before the shopper agrees.
4. `npx countera plugin check plugins/<id>` must pass.

## A theme change or new theme
1. Start from a built-in theme: `npx countera theme init themes/<name> --from fresh-market`.
2. Place every page area (`npx countera theme check` tells you which are missing); phone first (390 px).
3. Keep islands small (each under 4 kB) and no remote scripts in templates.

## The pull request
- One plugin or theme per pull request; say what it does and how you tested it (`theme dev` screenshots help).
- Checks run on every pull request (theme/plugin check, dependency and secret scan). A Countera reviewer reads the code
  against the standards and either merges it or explains what to change.
- Merged changes ship with the next store release.

By contributing you agree your contribution is licensed under this repository's license.
