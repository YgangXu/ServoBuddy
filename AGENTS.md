# AGENTS.md — ServoBuddy Engineering Rules

## 1. Authority and scope

- The sole authoritative product and software-design baseline is `docs/ServoBuddy_PRD_SDD_Master.md`.
- Do not create parallel PRD, SDD, DDD, ADR, or TDD documents. Update the corresponding section in the master document only when an approved design change is required.
- The master document is V1.11-Review / Conditional Pass. Follow §15.3 Gate 1 for formal development, Gate 2 for module acceptance, and Gate 3 for final release.
- Start formal MVP-0 implementation only after recorded Gate 1 approval of the product scope, architecture and core contracts, supported by the required prototype and engineering evidence. Before approval, work is limited to contract prototypes, test fixtures, infrastructure scaffolding, and explicitly authorized preparation.
- Before merging a module or advancing its dependents, execute and pass its applicable Gate 2 tests. Schedule cross-module integration tests when their dependencies are available.
- Gate 3 retains all original MVP-0 acceptance requirements and requires a recorded release review. Gate 1 approval does not confer module acceptance, ADR acceptance, or release approval.
- Preserve confirmed decisions D01-D05. Do not change them without explicit user approval.
- McuBuddy is a reference for selectively borrowing useful capability ideas only. Do not copy its code structure, dependency graph, or coupling.

## 2. Architecture constraints

- Follow the master document's modular-monolith architecture with independent workers where needed and pluggable adapters.
- Keep domain, application, API/presentation, and infrastructure responsibilities separated.
- Domain modules own their data and write operations. Cross-module access must use published application contracts, DTOs, or domain events; never write another module's tables directly.
- Simulator, future hardware sources, and Dataset replay must converge on the same DataSource / Stream / Dataset / Monitor contracts.
- High-rate acquisition, recording, analysis, and UI rendering must remain isolated. Never make acquisition wait synchronously for UI, AI, or ordinary API requests.
- AI tools must call authorized application use cases through the Tool Registry. Never let an agent access repositories, probe SDKs, process memory, or device registers directly.
- MVP-0 must not expose physical hardware write/control operations. Keep L3 physical control disabled.

## 3. Implementation workflow

For each task:

1. Read the relevant master-document sections and linked requirement/test IDs.
2. Inspect existing code and dependencies before designing changes.
3. State the intended scope, affected boundaries, contract changes, and tests.
4. Implement the smallest coherent vertical slice.
5. Add/update unit, contract, integration, and applicable E2E tests.
6. Run the relevant test suite and report exact commands and results.
7. Update task status only when evidence exists; record blockers rather than guessing.
8. Keep changes focused and reviewable. Avoid speculative abstractions and unnecessary dependencies.

## 4. Contract and decision discipline

- Machine-readable schemas and OpenAPI definitions are implementation/validation assets; they must match the master document and must not become competing design authorities.
- Any contract change must update the corresponding master-document text, implementation schema, and tests together, after approval.
- Treat CONFIRMED / ACCEPTED, PROPOSED, VALIDATE, BLOCKED, DEFERRED, REJECTED, and SUPERSEDED exactly as defined in the master document.
- Never infer acceptance from code existing or a test being written. A test must be executed and pass.
- Do not fabricate benchmark results, hardware measurements, performance claims, or external-provider behavior.

## 5. Code quality

- Prefer explicit types, narrow interfaces, cohesive modules, deterministic behavior, and readable names.
- Avoid circular dependencies, global mutable state, hidden cross-module imports, and duplicated domain logic.
- Validate external input at boundaries. Use structured errors and preserve correlation/causation identifiers where defined.
- Use bounded queues and explicit backpressure for streaming/high-rate paths.
- Make long-running work cancellable and recoverable where the contract requires it.
- Keep secrets, tokens, private keys, and device identifiers out of source control and logs.

## 6. Security

- Default to least privilege and deny-by-default.
- Do not add physical write, flash erase/download, motor-start, or device-control tools unless a separate explicit safety approval exists.
- Treat imported HTML/SVG and external model output as untrusted.
- Enforce path containment for file operations and resource-level authorization for API operations.
- Do not send raw waveform data to external AI providers by default.

## 7. Git discipline

- Use focused commits with descriptive messages.
- Do not force-push or rewrite shared history without explicit authorization.
- Do not commit generated binaries, local databases, secrets, credentials, or large datasets.
- Include tests with implementation changes.
- Keep the default branch buildable; use feature branches for substantial work.

## 8. Completion report

Every completed task report must include:
- What changed.
- Files changed.
- Requirement and Test IDs covered.
- Commands executed and pass/fail results.
- Known limitations and unresolved questions.
- Commit SHA or pull-request link.

A task is not complete merely because code was generated.
