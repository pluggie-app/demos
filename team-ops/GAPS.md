# Gaps this demo found

What building Team Ops showed Pluggie cannot do yet, and what the demo does instead.

| Gap | What the demo does |
|---|---|
| `config apply` accepts only the `content` section (`E_CONFIG_UNKNOWN_SECTION`). Services, functions and jobs in `pluggie.yaml` are not applied by it. | `npm run apply` sends `content` through plan and apply, and every other section through the operation that owns it: `deploy_function`, the Notify, Scheduling and Subscriptions routes, and Jobs. It tries create first and falls back to update. |
| `PUT .../functions/{name}` answers 404 on the live API. | Functions are deployed through the MCP tool `deploy_function`. |
| No end-user identity for a project's own staff. `access_tokens_mint` refuses environment tokens (`E_SCOPE`) and user JWTs need an external issuer. | The UI names a person with a cookie and the `team-ops-api` function looks them up in `staff` and checks a permission table. It is a demo of roles, not of sign-in. |
| An environment token cannot read the delivery API. The seed therefore cannot create entries directly. | The seed deploys a short-lived function that loads the data, runs it once and deletes it. |
| Email needs the environment's own provider key. | The email templates are declared and the in-app inbox is proven; email is not sent until a provider key is set. |
| `assets` is a reserved collection name, and field names must be snake_case (`E_VALIDATION`), and a `pattern` needs `max`. | The collection is `equipment`; fields are snake_case. |
| Subscription subjects and scheduling contacts reject `:` and need a `userId`, `email` or `phone`. | Subjects look like `staff-ben`; contacts carry `userId`. |
| Functions cannot filter on the delivery API in a form we could verify. | Functions list a collection and filter in code. Fine at this size; it will not scale to large tables. |
| File attachments: the UI lists them but does not upload. | Upload goes through Media with a signed URL; wiring it into the Worker is left out. |
| There is no Go SDK, and no published TypeScript package: the typed client is a kit copied in with `pluggie init`. | The web Worker carries a copy of the kit's client. The seed and proof scripts are TypeScript over plain `fetch`. |
| The CLI and the starter kit have no operation for deploying a function or declaring a job from a file. | `npm run apply` does it with MCP tools and service routes. |
