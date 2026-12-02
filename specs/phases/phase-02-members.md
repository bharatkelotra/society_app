# Phase 2 – Members & Master Relationships

**Goal:** Admin can manage members and assign each to a master member with traceable history.

## Scope

### Data
Tables: `members`, `member_relationships` (with exclusion constraint and CHECKs), user ↔ member linking.

### Backend (`members`, `users` modules)
- `GET/POST /members`, `GET/PUT /members/:id`, `activate`, `deactivate`, `PUT /members/:id/master`, `GET /masters`.
- Search by name/code/mobile; filter by status and master; pagination.
- Auto-generated unique `member_code` (e.g. `M0001`) unless supplied.
- Rule enforcement: member ≠ own master; master must be active; no overlapping relationship ranges; **no delete endpoint**; deactivate blocked only if rules require (e.g. outstanding loan → allowed but warns `[ASSUMPTION]`).
- Master reassignment closes the previous relationship (`effective_to`) and opens a new one in a transaction; syncs `members.master_member_id`.
- User management for members: create login for a member, assign roles, `can_record_payments` flag.
- Scope policies: Master sees assigned members only; General sees self.
- Audit entries for create/update/status/master changes.

### Mobile
- Members list (search, filter, infinite scroll), Add/Edit member form, Member Details (profile, master, status; history sections stubbed), Master Members screen, user/role assignment in Settings (Admin).

## Tasks
1. Prisma models + migrations.
2. Members service/controller + validation (shared Zod).
3. Relationship history logic + tests (overlap, self-master, reassignment).
4. Scope policy for masters/general members.
5. Mobile screens and forms.
6. Seed realistic demo data script.
7. **Stand up the deployment on the shared Lightsail server** (D-026–D-029): check free RAM/disk, add swap if needed, create `/opt/society_app` compose project (api, postgres, HTTPS entry, backup), resource caps, off-box backup, deploy pipeline. Verify the trading terminal is untouched. (Replaces the original AWS staging stack.)

## Acceptance criteria
- Admin adds, updates, deactivates members; assigns/reassigns masters.
- Self-master rejected; relationship history preserves previous master with dates.
- Master sees only assigned members; General sees only self (verified by tests).
- Members cannot be deleted; deactivated members stay visible in history.
- Audit log contains the above actions.

## Tests
Relationship overlap/edge dates; authorization matrix for members endpoints; search/pagination; mobile form validation.

## Risks
- A member may need to be both master and borrower – model supports it; ensure UI doesn't conflate roles.
