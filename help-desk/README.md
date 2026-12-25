# Help Desk

Two panels over one small data model (spec 88, Panels): a staff desk for support agents and a signed-in area for customers. One `pluggie.yaml` holds the data, the roles and both panels.

| Piece | In `pluggie.yaml` |
|---|---|
| Data | Content collections `customers`, `orders` and `notes` |
| Roles | Panel roles `agent`, `supervisor` and `customer` |
| `csr` panel | Staff, at `/csr`, for agents and supervisors. Sidebar: Inbox, Tickets, Customers, Orders. Brand Northwind Support |
| `me` panel | Users, at `/me`, for customers. Sidebar: My orders, My conversations, My tickets. Brand Northwind |

Agents can read and edit orders and write notes; supervisors also edit customers, delete and export.

## Live now, and waiting

| Page | State |
|---|---|
| `core.content.customers`, `core.content.orders`, `core.content.notes` (Customers and Orders groups of `csr`) | live |
| `chat.inbox` (Inbox), `chat.mine` (My conversations) | waiting for Chat |
| `support.tickets` (Tickets), `support.myTickets` (My tickets) | waiting for Support (#718) |
| `commerce.myOrders` (My orders) | waiting: the core content pages are staff pages, and a users panel takes only pages that show the person's own data |

The config engine does not check that a page exists; the panel ops do, and refuse the apply. So the waiting pages are commented in `pluggie.yaml`, each next to the group it belongs to. When a service lands, uncomment its lines (and the role keys beside them) and apply again. Until then the `me` panel has an empty sidebar.

## Apply it

See [QUICKSTART.md](QUICKSTART.md).
