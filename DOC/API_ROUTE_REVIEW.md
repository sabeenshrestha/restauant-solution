# Restaurant Solution API route review

23 December 2026 · [Request and paging conventions](API_REFERENCE.md)

All application routes below use the shared admission policy. Public clients use /api/v1. Venue handlers require a signed-in session, current workspace scope and operation-specific access. Staff writes require a matching origin. A read or a state projection does not require a new operation key. Revision checks reject stale changes while operation keys and provider IDs prevent duplicate effects.

| Path | Methods | Retry or read contract |
| --- | --- | --- |
| `/api/internal/feedback-email` | GET | Scheduled worker with exclusive job claims and provider keys |
| `/api/internal/feedback-queue-health` | GET | Scheduler access only |
| `/api/v1/feedback/[feedbackToken]/cases` | POST | Feedback idempotency key |
| `/api/v1/staff/profile/photo` | GET | Private photo |
| `/api/v1/staff/profile` | PATCH | Profile version |
| `/api/v1/tables/[tableToken]/cart-review` | POST | Read-only price check |
| `/api/v1/tables/[tableToken]/checkout` | POST | Private bill key, device grant and generation |
| `/api/v1/tables/[tableToken]/menu` | GET | Published menu or service status |
| `/api/v1/tables/[tableToken]/requests` | POST | Table help idempotency key |
| `/api/v1/tables/[tableToken]` | GET | Active table QR |
| `/api/v1/venues/[venueId]/assisted-order` | POST | Staff-scoped bill key |
| `/api/v1/venues/[venueId]/audit` | GET | Category, search, time and cursor |
| `/api/v1/venues/[venueId]/feedback/[reference]/contact` | POST | Case revision and audited access |
| `/api/v1/venues/[venueId]/feedback/[reference]/notification-retries` | POST | Idempotency key |
| `/api/v1/venues/[venueId]/feedback/[reference]/preview-notifications` | POST | Exclusive queued job claim |
| `/api/v1/venues/[venueId]/feedback/[reference]/preview-send` | POST | Alias of preview-notifications |
| `/api/v1/venues/[venueId]/feedback/[reference]` | PATCH | Case revision |
| `/api/v1/venues/[venueId]/feedback` | GET | Reference, state, attention and cursor |
| `/api/v1/venues/[venueId]/feedback-qr` | POST | QR revision |
| `/api/v1/venues/[venueId]/members/[staffId]/review` | GET | Invitation version |
| `/api/v1/venues/[venueId]/members/[staffId]` | PATCH | Membership revision |
| `/api/v1/venues/[venueId]/members` | GET, POST | Paged roster or invitation key |
| `/api/v1/venues/[venueId]/menu/items/[itemId]/availability` | PATCH | Catalogue revision |
| `/api/v1/venues/[venueId]/menu` | GET, PUT | Menu revision |
| `/api/v1/venues/[venueId]/ordering` | GET, PUT | Ordering revision |
| `/api/v1/venues/[venueId]/orders/[orderId]/cancellations` | POST | Idempotency key |
| `/api/v1/venues/[venueId]/orders/[orderId]/table` | PUT | Transfer version |
| `/api/v1/venues/[venueId]/orders` | GET | Reference or paged table and time window |
| `/api/v1/venues/[venueId]/provision` | POST | Alias of venue-provisions |
| `/api/v1/venues/[venueId]/refund-decisions/[decisionId]` | POST | Refund key and decision version |
| `/api/v1/venues/[venueId]/refund-decisions` | GET | Decision state, selection and cursor |
| `/api/v1/venues/[venueId]/requests/[requestId]` | PATCH | Claim or completion state transition |
| `/api/v1/venues/[venueId]/requests` | GET | Active board with optional paging |
| `/api/v1/venues/[venueId]/service/actions` | POST | Action ID and ticket version |
| `/api/v1/venues/[venueId]/service/cancellation` | GET | Order reference |
| `/api/v1/venues/[venueId]/service/conflicts/[conflictId]/resolution` | POST | Conflict review token |
| `/api/v1/venues/[venueId]/service/conflicts` | GET | State, selection and cursor |
| `/api/v1/venues/[venueId]/service/expediter` | GET | Order reference |
| `/api/v1/venues/[venueId]/service/queue` | GET | Role-scoped ticket cursor |
| `/api/v1/venues/[venueId]/service/replay` | POST | Alias of replay-batches |
| `/api/v1/venues/[venueId]/service/replay-batches` | POST | Per-action IDs or read-only resolution check |
| `/api/v1/venues/[venueId]/service/shift` | POST, GET | Shift version |
| `/api/v1/venues/[venueId]/service/transfer` | GET | Order reference |
| `/api/v1/venues/[venueId]/settings` | GET, PUT | Settings version |
| `/api/v1/venues/[venueId]/stations/[stationId]/heartbeat` | POST | Station presence refresh |
| `/api/v1/venues/[venueId]/tables/[tableId]/assignment` | PUT | Assignment version |
| `/api/v1/venues/[venueId]/tables/[tableId]/qr` | GET, POST, PATCH | QR version |
| `/api/v1/venues/[venueId]/tables/assignments` | GET | Bounded current table snapshot |
| `/api/v1/venues/[venueId]/venue-provisions` | POST | Idempotency key |
| `/api/v1/webhooks/stripe` | POST | Signed Sandbox event and canonical payment session |

The separate Stripe relay keeps its registered POST /api/stripe URL. It bounds the body, verifies the Stripe signature, accepts only paid Sandbox events, and forwards to the fixed versioned webhook with a service identity. The application enforces the webhook quota. The relay does not share the application proxy. The two internal GET endpoints retain the scheduler protocol and bearer authentication. Staff session refresh and the sign-in callback are separate browser authentication routes.
