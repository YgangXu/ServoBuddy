# ServoBuddy

ServoBuddy is a local-first, AI-assisted servo-control engineering platform.

## Product baseline

The sole authoritative product and software-design document is intended to live at:

`docs/ServoBuddy_PRD_SDD_Master.md`

It must be copied verbatim from the latest user-approved source document. Do not create parallel PRD, SDD, DDD, ADR, or TDD documents.

**Current baseline status:** V1.9-Review / Conditional Pass. Contract prototypes and test fixtures are allowed; MVP-0 formal business implementation is not yet authorized. See the master document's release gates before starting implementation.

## Repository layout

- `AGENTS.md` — mandatory engineering instructions for AI coding agents.
- `docs/` — the single authoritative master design document and supporting non-duplicative repository notes.
- `contracts/` — machine-checkable contract prototypes. These are not MVP-0 business implementation.
- `src/` — application source code.
- `tests/` — automated tests and contract fixtures.

## Working rules

1. Read `AGENTS.md` before making changes.
2. Treat the master PRD + SDD as the sole product/design authority.
3. Implement in small, end-to-end vertical slices; do not build isolated modules without integration.
4. Never claim a requirement is complete without executable test evidence.
5. Do not silently promote PROPOSED / VALIDATE items to accepted decisions.
