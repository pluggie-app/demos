# Help Desk: quickstart

You need a Pluggie project with an environment and the `pluggie` CLI logged in (`pluggie login`). Use a test project.

```bash
cd demos/help-desk
pluggie config plan  -f pluggie.yaml   # collections, three roles, two panels
pluggie config apply -f pluggie.yaml   # creates them; switches Panels on
pluggie config plan  -f pluggie.yaml   # a second run reports nothing to do
```

Both panels are created as drafts. Take them live, then open them:

```bash
pluggie do panels.publish appId=<uuid> env=dev panel=csr
pluggie do panels.publish appId=<uuid> env=dev panel=me
pluggie do panels.pages.url appId=<uuid> env=dev panel=csr page=core.content.orders
```

Give a person a role: invite staff with `panels.members.invite` (roles `agent` or `supervisor`), and give a customer `customer` with `panels.userRoles.set`.

Test: `pnpm vitest run packages/core/src/config/help-desk.test.ts`.
