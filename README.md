# pi-orchestrator

plan big, execute small

sol plans and delegates token-heavy work to cheaper isolated terra or luna workers.

## architecture

```mermaid
flowchart LR
    user["user task"] --> sol["sol orchestrator<br/>plan · delegate · synthesize"]
    sol -->|"fan out"| w1["worker 1<br/>terra or luna"]
    sol -->|"fan out"| w2["worker 2<br/>terra or luna"]
    sol -->|"fan out"| w3["worker 3<br/>terra or luna"]
    w1 -->|"distilled report"| sol
    w2 -->|"distilled report"| sol
    w3 -->|"distilled report"| sol
    w1 -. "tool loop" .-> w1
    w2 -. "tool loop" .-> w2
    w3 -. "tool loop" .-> w3
    sol --> answer["verified synthesis"]
```

sol has no filesystem or shell tools. workers run in separate context windows, share the workspace, and own repository reading, implementation, commands, and tests.

independent tasks run in parallel. dependent or overlapping write tasks run through sequential follow-up delegations.

## requirements

node.js 20+

an openai codex oauth account with access to the configured models

## install

```bash
npm install -g @ozgureyilmaz/pi-orchestrator
```

## usage

```bash
pi-orchestrator
pi-orchestrator "audit and improve the authentication flow"
```

show the active models inside the tui:

```text
/orchestrator
```

use luna workers:

```bash
PI_ORCHESTRATOR_WORKER_MODEL=openai-codex/gpt-5.6-luna pi-orchestrator
```

## configuration

```bash
PI_ORCHESTRATOR_MODEL=openai-codex/gpt-5.6-sol
PI_ORCHESTRATOR_THINKING=high
PI_ORCHESTRATOR_WORKER_MODEL=openai-codex/gpt-5.6-terra
PI_ORCHESTRATOR_WORKER_THINKING=medium
PI_ORCHESTRATOR_MAX_CONCURRENCY=4
```

any pi-supported model can fill either role.

## safety

parallel write workers must own disjoint files or components. use sequential delegations when scopes overlap.

`read_only` is instruction-enforced. workers retain shell access for repository search, so use your normal sandbox or container when hard isolation is required.

## development

```bash
npm install
npm test
npm link
```

## license

mit
