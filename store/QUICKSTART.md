# Store: 5-minute quickstart

You need Node 22+ and a Pluggie stack with Catalog, Media, Payments and Notify running. For Media, the stack's S3 storage must be up (the local compose stack runs SeaweedFS as `storage`).

```bash
cd demos/store
cp .env.example .env
# edit .env: PLUGGIE_TOKEN (personal management token), PLUGGIE_APP_ID
npm ci
npm run seed
```

The local compose stack has no Commerce service. Until it runs, set `SKIP_COMMERCE=1` in `.env`: the seed skips the cart and pays the seeded prices (49.00 USD).

Expected output:

```
1. features on
  media
  catalog
  payments
  notify
2. media
  uploaded <id>
3. catalog
  demo-mug published
  demo-tee published
  demo-cap published
  stock and prices set
4. commerce
  SKIP_COMMERCE set: no cart; paying the seeded prices
  total 49.00 USD
5. payments (test mode: the fake processor, no card, no Stripe key)
  payment <id>: succeeded
6. notify (in-app, no provider needed)
  inbox: Payment received - Order demo-order is paid: 49.00 USD.
seed token revoked
done
```

(With Commerce running, step 4 prints `cart <id>: 2 lines`.)

A refusal stops the run and names the step and status, for example `features.on catalog refused (403): ...` means the token lacks a permission, and `features.on` can also be refused while the environment lacks something the feature needs (add the service in the admin first). Re-running is safe.

Check it: `curl -H "authorization: Bearer $ENV_TOKEN" $PLUGGIE_URL/api/v1/_svc/catalog/products` with an environment token you create yourself.

Test the pure parts: `npm test`.
