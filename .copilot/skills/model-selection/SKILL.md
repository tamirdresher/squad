---
name: "model-selection"
description: "Per-agent model selection with 4-layer hierarchy and fallback chains"
domain: "orchestration"
confidence: "high"
source: "extracted"
---

## Context

Before spawning an agent, the coordinator determines which model to use. This skill codifies the 4-layer hierarchy, role-to-model mappings, task complexity adjustments, and fallback chains. Applies to all agent spawns in Team Mode.

## Patterns

### 4-Layer Hierarchy

Check these layers in order — first match wins:

**Layer 1 — User Override:** Did the user specify a model? ("use opus", "save costs", "use gpt-5.3-codex for this"). If yes, use that model. Session-wide directives ("always use haiku") persist until contradicted.

**Layer 2 — Charter Preference:** Does the agent's charter have a `## Model` section with `Preferred` set to a specific model (not `auto`)? If yes, use that model.

**Layer 3 — Task-Aware Auto-Selection:** Use the governing principle: **cost first, unless code is being written.** Match the agent's task to determine output type, then select accordingly:

| Task Output | Model | Tier | Rule |
|-------------|-------|------|------|
| Writing code (implementation, refactoring, test code, bug fixes) | `gpt-5.6-terra` | Standard | Quality and accuracy matter for code. Use standard tier. |
| Writing prompts or agent designs (structured text that functions like code) | `gpt-5.6-terra` | Standard | Prompts are executable — treat like code. |
| NOT writing code (docs, planning, triage, logs, changelogs, mechanical ops) | `gpt-5.6-luna` | Fast | Cost first. Luna handles non-code tasks by default. |
| Visual/design work requiring image analysis | `gpt-5.6-sol` | Premium | Vision capability required. Overrides cost rule. |

**Role-to-model mapping** (applying cost-first principle):

| Role | Default Model | Why | Override When |
|------|--------------|-----|---------------|
| Core Dev / Backend / Frontend | `gpt-5.6-terra` | Writes code — quality first | Heavy code gen → `gpt-5.3-codex` |
| Tester / QA | `gpt-5.6-terra` | Writes test code — quality first | Simple test scaffolding → `claude-haiku-4.5` |
| Lead / Architect | auto (per-task) | Mixed: code review needs quality, planning needs cost | Architecture proposals → premium; triage/planning → luna |
| Prompt Engineer | auto (per-task) | Mixed: prompt design is like code, research is not | Prompt architecture → `gpt-5.6-terra`; research/analysis → haiku |
| Copilot SDK Expert | `gpt-5.6-terra` | Technical analysis that often touches code | Pure research → `claude-haiku-4.5` |
| Designer / Visual | `gpt-5.6-sol` | Vision-capable model required | — (never downgrade — vision is non-negotiable) |
| DevRel / Writer | `gpt-5.6-luna` | Docs and writing — not code | — |
| Scribe / Logger | `gpt-5.6-luna` | Mechanical file ops — cheapest possible | — (never bump Scribe) |
| Git / Release | `gpt-5.6-luna` | Mechanical ops — changelogs, tags, version bumps | — (never bump mechanical ops) |

**Task complexity adjustments** (apply at most ONE — no cascading):
- **Bump UP to premium:** architecture proposals, reviewer gates, security audits, multi-agent coordination (output feeds 3+ agents)
- **Bump DOWN to fast/cheap:** typo fixes, renames, boilerplate, scaffolding, changelogs, version bumps
- **Switch to code specialist (`gpt-5.3-codex`):** large multi-file refactors, complex implementation from spec, heavy code generation (500+ lines)
- **Switch to analytical diversity (`gemini-3.1-pro`):** code reviews where a second perspective helps, security reviews, architecture reviews after a rejection

**Layer 4 — Default:** If nothing else matched, use `gpt-5.6-luna`. Cost wins when in doubt, unless code is being produced.

### Fallback Chains

If an ordinary model is unavailable (plan restriction, org policy, rate limit, deprecation, or any other reason), silently retry with the next model in the chain. Do NOT tell the user about ordinary fallback attempts. After at most 3 retries, omit the model only if a host-selected model is authorized.

**Preview orchestration exception:** A Copilot `task` call requesting `hydrafusion` or `hydrafusion-max` can fail or appear to dispatch a different underlying model despite success. The schema, override, success status and an omitted `model` do not confirm the effective tier. Use only a user- or policy-authorized, disclosed non-Fusion alternative, or stop. Native task-tier selection needs a Copilot CLI/runtime change. App child sessions differ: Fusion High can be requested with `kickoff: { model: 'auto', auto_tier: 'hydrafusion' }`, but the host can silently fall back and does not currently confirm the tier. Stop before spawning if confirmation is strictly required; the App Max identifier is unverified and must not be guessed or mapped to High. Do not move work to child sessions to bypass dispatch, depth or isolation rules.

```
Premium:  gpt-5.6-sol → claude-opus-5 → claude-opus-4.8 → claude-opus-4.7 → claude-opus-4.6 → claude-sonnet-4.6 → (omit model param)
Standard: gpt-5.6-terra → claude-sonnet-5 → claude-sonnet-4.6 → gpt-5.5 → gpt-5.4 → gpt-5.3-codex → claude-sonnet-4.5 → gemini-3.1-pro → (omit model param)
Fast:     gpt-5.6-luna → claude-haiku-4.5 → gpt-5.4-mini → gpt-5-mini → (omit model param)
```

`(omit model param)` = call the `task` tool WITHOUT the `model` parameter. Omitting `model` is host-dependent and does not confirm the selected model, tier, inheritance, or cost ceiling; the host may inherit a choice or select a default.

**Fallback rules:**
- If the user specified a provider ("use Claude"), fall back within that provider only before an authorized host-dependent omission
- Never fall back UP in tier — a fast/cheap task should not land on a premium model
- Log ordinary fallbacks for debugging without surfacing retries unless asked; preview alternatives must always be disclosed

### Passing the Model to Spawns

For an ordinary supported model, pass the resolved model as the `model` parameter on the `task` tool call. Preview orchestration choices follow the exception above:

```
agent_type: "general-purpose"
model: "{resolved_model}"
mode: "background"
description: "{emoji} {Name}: {brief task summary}"
prompt: |
  ...
```

If the ordinary fallback chain is exhausted, omit `model` only when an unspecified host-selected model is authorized; otherwise stop. Never omit the model when a Fusion-profile fallback has no permitted candidate.

### Spawn Output Format

When spawning, include the requested model in your acknowledgment; label an unconfirmed preview request as unconfirmed:

```
🔧 Agent Alpha (claude-sonnet-5) — refactoring auth module
🎨 Agent Beta (gpt-5.6-sol · vision) — designing color system
📋 Scribe (gpt-5.6-luna · fast) — logging session
⚡ Agent Gamma (gpt-5.6-sol · bumped for architecture) — reviewing proposal
📝 Agent Delta (gpt-5.6-luna · fast) — updating docs
```

Include tier annotation only when the model was bumped or a specialist was chosen. Default-tier spawns just show the model name.

### Valid Models

**Premium:** `gpt-5.6-sol`, `claude-opus-5`, `claude-opus-4.8`, `claude-opus-4.7`, `claude-opus-4.6`
**Standard:** `gpt-5.6-terra`, `claude-sonnet-5`, `claude-sonnet-4.6`, `claude-sonnet-4.5`, `gpt-5.5`, `gpt-5.4`, `gpt-5.3-codex`, `gemini-3.1-pro`
**Fast/Cheap:** `gpt-5.6-luna`, `claude-haiku-4.5`, `gpt-5.4-mini`, `gpt-5-mini`

## Examples

**Example 1: Backend dev writing API endpoints**
- Role: Backend Dev
- Task: "implement REST endpoints for user management"
- Layer 3 decision: writing code → `gpt-5.6-terra` (standard tier)
- Spawn: `🔧 Agent Alpha (gpt-5.6-terra) — implementing user API endpoints`

**Example 2: User override**
- User says: "use haiku for everything this session"
- Layer 1 overrides all other layers
- All spawns use `claude-haiku-4.5` regardless of role or task

**Example 3: Complex refactor**
- Role: Backend Dev
- Task: "refactor 15 auth-related files to use new token system"
- Layer 3 base: `gpt-5.6-terra`
- Task complexity: heavy multi-file refactor → switch to `gpt-5.3-codex`
- Spawn: `🔧 Agent Alpha (gpt-5.3-codex · code specialist) — refactoring auth to new token system`

**Example 4: Scribe logging**
- Role: Scribe
- Task: "log session to decisions.md"
- Layer 3: NOT writing code → `gpt-5.6-luna`
- Role mapping: Scribe always luna, never bump
- Spawn: `📋 Scribe (gpt-5.6-luna · fast) — logging session`

## Anti-Patterns

- ❌ Falling back UP in tier (fast task landing on premium model)
- ❌ Telling the user about ordinary fallback attempts ("Opus failed, trying Sonnet"); preview alternatives must be disclosed
- ❌ Bumping Scribe or mechanical ops agents to higher tiers
- ❌ Using premium models for documentation or planning tasks
- ❌ Applying multiple complexity adjustments (cascading bumps)
- ❌ Forgetting to include model in spawn acknowledgment
- ❌ Downgrading vision-required tasks from the premium visual model
