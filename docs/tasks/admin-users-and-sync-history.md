---
title: "Administration: users and ERP synchronization (F01, #28)"
date: 2026-12-08
owners: [Eduardo Feliciano]
tags: [f01, us-001, rn-08, rn-14, admin, users, erp-sync]
related_specs: [openspec/changes/admin-users-and-sync-history/]
related_adrs: [ADR-0005, ADR-0017]
---

# Administration: users and ERP synchronization (F01, #28)

## Objective

The administrator registers users with a role and, for a seller, the ERP seller
code; changes a user's email; deactivates and reactivates accounts; and follows
every ERP synchronization run from the portal, as in the prototype screens
"Usuários" and "Sincronização com o ERP" (PRD §4.2). Sprint 3, due 2026-12-11.

On 2026-12-08 the PM added the editable email and the `active` field: the
published test accounts (`@distrilux.test`) must become the real people's
accounts, keeping the same seller code, before the 2026-12-10 homologation.

## Scope

### Included

- `GET`, `POST`, and `PATCH /users`, for the administrator only.
- `GET /sync/runs` with the latest synchronization runs.
- The screens `/admin/usuarios` and `/admin/sincronizacao` in the administrator
  menu (web pull request).
- Added 2026-12-08 (PM): `PATCH /users/:id` also changes the email, so a test
  account becomes the real seller's account with the same `sellerCode` and a
  new password.
- Added 2026-12-08 (PM): an `active` field to deactivate an account (test
  account or a seller who left the company) and reactivate it later, with the
  "Desativada" badge and the button on the users screen.

### Out of scope / Non-goals

- Self-registration and password recovery.
- Running the history load from the screen (it stays a command).
- Deleting a user: the account is deactivated instead, and its history
  (orders, contacts, documents) stays linked to it.

## Rules and contract

| Item       | Definition                                                                                                                                                                                                                                                                                                     |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields     | User: `name`, `email` (unique), `role`, `sellerCode` (required for a seller and must exist in `Customer.sellerCode`), `active` (default true), initial password of at least 8 characters, stored only as a hash.                                                                                               |
| Uniqueness | `email`, trimmed and lowercased as at sign-in, on create and on update.                                                                                                                                                                                                                                        |
| Listing    | Users by name, active first, with a status filter (active, deactivated, all). Synchronization runs from newest to oldest, 50 per page, with type, entity, start, end, result, items read, items rejected, and error.                                                                                           |
| Update     | `PATCH` changes name, email, role, `sellerCode`, and `active`; the password only through its own field. The new email is stored lowercased and trimmed. Changing the email or deactivating ends the account's open sessions. The administrator cannot remove their own role or deactivate their own account.   |
| Deletion   | Not applicable: deactivate instead of deleting. A deactivated account cannot sign in to the portal or the app; sign-in answers with the same "wrong email or password" message, without revealing that the account exists. It stays listed with the "Desativada" badge and can be reactivated through `PATCH`. |
| Errors     | 400 for invalid fields; 403 for anyone but the administrator; 409 for a repeated email (create and `PATCH`); 422 for a `sellerCode` that does not exist, or for an administrator removing their own role or deactivating their own account.                                                                    |

## Acceptance criteria

- [ ] Given the administrator, when they register a seller with an existing `sellerCode`, then the seller signs in and sees only their own portfolio.
- [ ] Given an email already in use, when the administrator registers it, then they see that the email already exists.
- [ ] Given a `sellerCode` that does not exist, then the registration is refused with the reason.
- [ ] Given the synchronization screen, when the administrator opens it, then they see each run with its time, result, and error.
- [ ] Given a manager, when she opens `/admin/usuarios`, then she sees "Você não tem acesso a esta página" and the API answers 403.
- [ ] Given a seller test account, when the administrator changes its email to the real seller's and sets a new password, then she signs in with the new email, sees the same portfolio, and the old email no longer signs in.
- [ ] Given an email used by another account, when the administrator tries to change the email to it, then they see that the email already exists and nothing changes.
- [ ] Given a deactivated account, when the person tries to sign in, then they see "E-mail ou senha incorretos", and a session opened before the deactivation stops working on its next request.
- [ ] Given a deactivated account, when the administrator reactivates it, then the person signs in again with the same password and sees the same portfolio.
- [ ] Given the administrator, when they try to deactivate their own account, then the portal refuses with the reason.

## Technical constraints

- Password hash with the same function as the seed (ADR-0005).
- Reuse `SyncRun`; no migration if its fields suffice.
- Design system from #1.
- One new migration for `User.active` (default true); existing accounts stay active.
- Check `active` at sign-in (portal and app) and when reading the session, in a single place of the authentication module (ADR-0005).

## Context and references

- PRD §4.2 (Administrator); prototype screens "Usuários" and "Sincronização com o ERP".
- Meeting of 2026-12-02: the client believes both screens are in the signed scope and asked the team to confirm; the PM confirmed they are in Sprint 3. They are not in PRD §10.1.
- 2026-12-08: the published test accounts (`@distrilux.test`) must pass to the real people without a second account with the same `sellerCode`; the PM added the editable email and `active` to this task before its merge (branch `feat/adminUsersSync`). It must be deployed before the 2026-12-10 homologation.
- Depends on: ERP synchronization, scheduling, and last-sync status (Sprint 1); portal structure, customer search, and customer record (Sprint 2).
- Unblocks: replacing the test accounts with DistriLux's real accounts before homologation.

## Pending decisions

None. Confirming the two screens with the team that signed the project stays with the PM.
